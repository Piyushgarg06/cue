const { screen } = require('electron');
const { computePosition, computeHeightLimit, getPreExtensionPosition, computeFitHeight } = require('./position');
const { isCtrlDown } = require('./ctrl-detector');
const { shouldDisengage } = require('./cursor-exit');
const { transition, makeState } = require('./state');
const {
  PILL_WIDTH,
  PILL_HEIGHT,
  PROMPT_HEIGHT,
  COLLAPSED_HEIGHT,
  PANEL_WIDTH,
  PANEL_HEIGHT,
  MAX_PANEL_HEIGHT,
  MIN_PANEL_HEIGHT,
  DEFAULT_FALLBACK_HEIGHT,
  MAX_SCREEN_HEIGHT_RATIO,
  QUERY_PEEK,
  BOTTOM_PADDING,
  LIMIT_MARGIN,
  ZOOM_FACTOR,
  HEIGHT_POLL_FAST_MS,
  HEIGHT_POLL_SLOW_MS,
  HEIGHT_POLL_FAST_WINDOW_MS,
  HEIGHT_POLL_TIMEOUT_MS,
  CURSOR_OFFSET,
  GROW_DURATION_MS,
  SHRINK_DURATION_MS,
  EXPAND_DURATION_MS,
  COLLAPSE_DURATION_MS,
  RETRACT_DURATION_MS,
  GLIDE_DURATION_MS,
  TOTAL_HIDE_MAX_EXPANDED_MS,
  TOTAL_HIDE_MAX_COLLAPSED_MS,
  CTRL_HOLD_THRESHOLD_MS
} = require('./constants');

const POLL_INTERVAL_MS = 12; // Nominal fallback when displayFrequency unavailable
const CTRL_CHECK_INTERVAL_MS = 24; // Reduced FFI check rate while keeping exact 250ms hold threshold

// Request 1ms Windows multimedia timer resolution only while active (released on hide/quit)
let winmmTimeBeginPeriod = null;
let winmmTimeEndPeriod = null;
let highResTimerActive = false;
try {
  if (process.platform === 'win32') {
    const koffi = require('koffi');
    const winmm = koffi.load('winmm.dll');
    winmmTimeBeginPeriod = winmm.func('uint32 __stdcall timeBeginPeriod(uint32 uPeriod)');
    winmmTimeEndPeriod = winmm.func('uint32 __stdcall timeEndPeriod(uint32 uPeriod)');
  }
} catch {
  winmmTimeBeginPeriod = null;
  winmmTimeEndPeriod = null;
}

function beginHighResTimer() {
  if (!highResTimerActive && winmmTimeBeginPeriod) {
    try {
      winmmTimeBeginPeriod(1);
      highResTimerActive = true;
    } catch {
      highResTimerActive = false;
    }
  }
}

function endHighResTimer() {
  if (highResTimerActive && winmmTimeEndPeriod) {
    try {
      winmmTimeEndPeriod(1);
    } catch {
      // Ignored
    }
    highResTimerActive = false;
  }
}

let timer = null;
let timerRunning = false;
let nextFrameDeadlineMs = 0;
let cachedFrameIntervalMs = 1000 / 60;
let lastCtrlCheckTimeMs = 0;
let cachedCtrlDown = false;
let windowManager = null;
let debugHarness = null;
let currentState = makeState('hidden', false);

function setDebugHarness(h) {
  debugHarness = h;
}

let activeAnimation = null;
let lastBounds = { x: 0, y: 0, width: PILL_WIDTH, height: COLLAPSED_HEIGHT };
const boundsScratch = { x: 0, y: 0, width: PILL_WIDTH, height: COLLAPSED_HEIGHT };
const sizeScratch = { width: PILL_WIDTH, height: COLLAPSED_HEIGHT };

let ctrlHoldTime = 0;
let engageTime = 0;
let lastTypingTime = 0;
let anchorCursor = null;

// Fit-to-result dynamic height tracking (single sequential adaptive poller)
let fitTargetHeight = COLLAPSED_HEIGHT;
let heightPollTimer = null;
let heightPollerActive = false;
let isHeightPollInFlight = false;
let heightPollToken = 0;
let lastHeightChangeTime = 0;
let lastPollDurationMs = 0;
let heightPollBackoffMs = HEIGHT_POLL_FAST_MS;
let heightPollTimestamps = [];

function setWindowManager(wm) {
  windowManager = wm;
}

function getState() {
  return currentState;
}

function getMode() {
  return currentState.mode;
}

function isExpanded() {
  return currentState.expanded;
}

function getFitHeight() {
  return fitTargetHeight;
}

function resetFitHeight() {
  fitTargetHeight = COLLAPSED_HEIGHT;
  stopHeightPoller();
}

function setMode(mode) {
  if (typeof mode === 'string') {
    currentState = makeState(mode, currentState.expanded);
  } else if (mode && typeof mode.mode === 'string') {
    currentState = makeState(mode.mode, Boolean(mode.expanded));
  }
}

function setExpanded(expanded) {
  currentState = makeState(currentState.mode, Boolean(expanded));
}

function recordTyping() {
  lastTypingTime = Date.now();
}

function recordEngage() {
  engageTime = Date.now();
  try {
    anchorCursor = screen.getCursorScreenPoint();
  } catch {
    anchorCursor = null;
  }
}

function engage() {
  if (currentState.mode === 'closing') return;
  currentState = transition(currentState, 'CTRL_HOLD');
  debugHarness?.collector?.recordStateTransition('engage');
  ctrlHoldTime = 0;
  recordEngage();

  const win = windowManager?.win;
  if (win && !win.isDestroyed()) {
    win.setIgnoreMouseEvents(false);
    win.setFocusable(true);
    win.show();
    win.focus();
    if (windowManager?.providerView?.webContents && !windowManager.providerView.webContents.isDestroyed()) {
      windowManager.providerView.webContents.focus();
    }
  }
  if (currentState.expanded) {
    resumeHeightPoller();
  }
}

function disengageToFollowing() {
  if (currentState.mode === 'closing') return;
  if (activeAnimation && activeAnimation.type === 'fit_extend') {
    activeAnimation = null;
  }
  currentState = transition(currentState, 'CURSOR_EXIT');
  ctrlHoldTime = 0;

  const win = windowManager?.win;
  if (win && !win.isDestroyed()) {
    const dbgFlags = debugHarness?.flags;
    win.setIgnoreMouseEvents(Boolean(!dbgFlags?.normalWin));
    const cursor = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(cursor);
    const height = currentState.expanded ? fitTargetHeight : COLLAPSED_HEIGHT;
    const pos = computePosition({
      cursor,
      size: { width: PILL_WIDTH, height },
      workArea: display.workArea,
      offset: CURSOR_OFFSET
    });
    lastBounds = { x: pos.x, y: pos.y, width: PILL_WIDTH, height };
    win.setBounds(lastBounds);
    windowManager.updateViewBounds(PILL_WIDTH, height, !currentState.expanded);
  }
}

// Cubic ease out
function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3.2);
}

// Cubic ease in
function easeInCubic(t) {
  return Math.pow(t, 2.8);
}

// Ease in-out cubic
function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/**
 * Numeric height check: returns inner conversation content height in CSS px.
 * Returns only a single number, no text, URLs, or DOM attributes.
 * Includes a timeout guard so hung renderer calls never block future polls.
 */
async function getResultsScrollHeight(webContents) {
  if (!webContents || webContents.isDestroyed()) return null;
  let timeoutId = null;
  try {
    const queryPromise = webContents.executeJavaScript(`
      (() => {
        const scroller = document.querySelector('chat-window infinite-scroller.chat-history, main infinite-scroller.chat-history, chat-window .chat-history');
        if (!scroller) return 0;
        const convs = scroller.querySelectorAll('.conversation-container, user-query, model-response');
        if (!convs.length) return 0;
        const scrollerTop = scroller.getBoundingClientRect().top - scroller.scrollTop;
        const last = convs[convs.length - 1];
        const b = last.getBoundingClientRect().bottom - scrollerTop;
        return b > 0 ? Math.ceil(b) : 0;
      })()
    `, true);
    const timeoutPromise = new Promise((_, reject) => {
      timeoutId = setTimeout(() => reject(new Error('HEIGHT_POLL_TIMEOUT')), HEIGHT_POLL_TIMEOUT_MS);
    });
    const result = await Promise.race([queryPromise, timeoutPromise]);
    clearTimeout(timeoutId);
    return typeof result === 'number' && Number.isFinite(result) ? result : null;
  } catch {
    if (timeoutId) clearTimeout(timeoutId);
    return null;
  }
}

function getCurrentHeightLimit() {
  const win = windowManager?.win;
  if (!win || win.isDestroyed()) return MAX_PANEL_HEIGHT;
  const anchorY = (activeAnimation && activeAnimation.type === 'fit_extend') ? activeAnimation.startY : win.getBounds().y;
  const anchorX = (activeAnimation && activeAnimation.type === 'fit_extend') ? activeAnimation.startX : win.getBounds().x;
  const display = screen.getDisplayNearestPoint({ x: anchorX, y: anchorY });
  return computeHeightLimit({
    windowTop: anchorY,
    workArea: display.workArea,
    maxPanelHeight: MAX_PANEL_HEIGHT,
    margin: LIMIT_MARGIN,
    maxScreenRatio: MAX_SCREEN_HEIGHT_RATIO
  });
}

async function runSingleHeightPoll(token) {
  if (!heightPollerActive || token !== heightPollToken || isHeightPollInFlight) return;

  const win = windowManager?.win;
  const web = windowManager?.providerView?.webContents;
  if (!win || win.isDestroyed() || !web || web.isDestroyed()) {
    stopHeightPoller();
    return;
  }

  if (currentState.mode === 'hidden' || currentState.mode === 'closing' || !currentState.expanded) {
    stopHeightPoller();
    return;
  }

  const limit = getCurrentHeightLimit();
  if (fitTargetHeight >= limit) {
    fitTargetHeight = limit;
    stopHeightPoller();
    return;
  }

  isHeightPollInFlight = true;
  heightPollTimestamps.push(Date.now());
  if (heightPollTimestamps.length > 100) heightPollTimestamps.shift();

  const tPoll0 = performance.now();
  const contentCssHeight = await getResultsScrollHeight(web);
  const pollDurationMs = Math.round((performance.now() - tPoll0) * 100) / 100;
  lastPollDurationMs = pollDurationMs;
  isHeightPollInFlight = false;

  if (!heightPollerActive || token !== heightPollToken) return;
  if (currentState.mode === 'hidden' || currentState.mode === 'closing' || !currentState.expanded) {
    stopHeightPoller();
    return;
  }

  const currentLimit = getCurrentHeightLimit();

  if (contentCssHeight === null) {
    // Fallback on failure/timeout so window is never left half-sized, while still retrying if below limit
    const fallbackTarget = Math.min(currentLimit, Math.max(fitTargetHeight, DEFAULT_FALLBACK_HEIGHT));
    if (fallbackTarget > fitTargetHeight) {
      fitTargetHeight = fallbackTarget;
      lastHeightChangeTime = Date.now();
      if (activeAnimation && activeAnimation.type === 'fit_extend') {
        activeAnimation.targetH = fitTargetHeight;
      }
    }
  } else {
    const nextH = computeFitHeight({
      contentCssHeight,
      collapsedHeight: COLLAPSED_HEIGHT,
      bottomPadding: BOTTOM_PADDING,
      zoomFactor: debugHarness?.flags?.zoom1 ? 1.0 : ZOOM_FACTOR,
      limit: currentLimit,
      currentFitHeight: fitTargetHeight,
      growOnly: true
    });

    if (debugHarness) {
      debugHarness.collector.recordHeightPollSample({
        durationMs: pollDurationMs,
        contentCssHeight,
        nextH,
        limit: currentLimit
      });
    }

    if (nextH > fitTargetHeight) {
      fitTargetHeight = nextH;
      lastHeightChangeTime = Date.now();
      if (debugHarness?.flags?.animOff && !debugHarness?.flags?.resizeOff && currentState.mode === 'engaged') {
        const b = win.getBounds();
        applyBoundsIfChanged(win, b.x, b.y, PILL_WIDTH, fitTargetHeight, false, false);
      } else if (activeAnimation && activeAnimation.type === 'fit_extend') {
        activeAnimation.targetH = fitTargetHeight;
        activeAnimation.limit = currentLimit;
      }
    }
  }

  if (fitTargetHeight >= currentLimit) {
    stopHeightPoller();
    return;
  }

  // Adaptive delay: fast (120 ms) for 2s after change/submit/restore/nav, slow (500 ms) otherwise.
  // If a layout query takes > 30 ms on the renderer main thread, back off (2x, capped at slow rate).
  const sinceChange = Date.now() - lastHeightChangeTime;
  const baseDelay = sinceChange < HEIGHT_POLL_FAST_WINDOW_MS ? HEIGHT_POLL_FAST_MS : HEIGHT_POLL_SLOW_MS;
  if (lastPollDurationMs > 30) {
    heightPollBackoffMs = Math.min(HEIGHT_POLL_SLOW_MS, Math.max(baseDelay, heightPollBackoffMs * 2));
  } else {
    heightPollBackoffMs = baseDelay;
  }
  scheduleNextHeightPoll(heightPollBackoffMs, token);
}

function scheduleNextHeightPoll(delayMs, token) {
  if (!heightPollerActive || token !== heightPollToken) return;
  if (heightPollTimer) {
    clearTimeout(heightPollTimer);
    heightPollTimer = null;
  }
  heightPollTimer = setTimeout(() => {
    heightPollTimer = null;
    runSingleHeightPoll(token);
  }, delayMs);
}

function startHeightPoller() {
  if (debugHarness?.flags?.heightCheckOff) return;
  stopHeightPoller();
  heightPollerActive = true;
  heightPollToken++;
  lastHeightChangeTime = Date.now();
  const token = heightPollToken;
  // Immediate first check on next turn, then adaptive scheduling
  scheduleNextHeightPoll(0, token);
}

function resumeHeightPoller() {
  if (debugHarness?.flags?.heightCheckOff) return;
  if (!currentState.expanded || currentState.mode === 'hidden' || currentState.mode === 'closing') return;
  const limit = getCurrentHeightLimit();
  if (fitTargetHeight >= limit) return;
  lastHeightChangeTime = Date.now();
  if (!heightPollerActive) {
    startHeightPoller();
  } else if (!isHeightPollInFlight) {
    scheduleNextHeightPoll(0, heightPollToken);
  }
}

function stopHeightPoller() {
  heightPollerActive = false;
  heightPollToken++;
  if (heightPollTimer) {
    clearTimeout(heightPollTimer);
    heightPollTimer = null;
  }
}

function getHeightPollMetrics() {
  return {
    active: heightPollerActive,
    inFlight: isHeightPollInFlight,
    timestamps: [...heightPollTimestamps]
  };
}

/**
 * Starts extending downward to fit result, up to display limit.
 * As soon as query is submitted, starts immediately (extends to at least QUERY_PEEK).
 */
function startFitExtension(onComplete) {
  const win = windowManager?.win;
  if (!win || win.isDestroyed()) return;

  const currentBounds = win.getBounds();
  const display = screen.getDisplayNearestPoint({ x: currentBounds.x, y: currentBounds.y });

  // Reveal conversation CSS explicitly before sizing
  windowManager?.updateViewBounds(PILL_WIDTH, currentBounds.height, false);

  // Pre-extension position check: ensure at least MIN_PANEL_HEIGHT fits below top edge
  const prePos = getPreExtensionPosition({
    bounds: currentBounds,
    workArea: display.workArea,
    minPanelHeight: MIN_PANEL_HEIGHT,
    margin: LIMIT_MARGIN
  });

  if (prePos.shifted) {
    win.setPosition(prePos.x, prePos.y);
    currentBounds.x = prePos.x;
    currentBounds.y = prePos.y;
  }

  const limit = computeHeightLimit({
    windowTop: currentBounds.y,
    workArea: display.workArea,
    maxPanelHeight: MAX_PANEL_HEIGHT,
    margin: LIMIT_MARGIN,
    maxScreenRatio: MAX_SCREEN_HEIGHT_RATIO
  });

  if (debugHarness?.flags?.resizeOff) {
    fitTargetHeight = limit;
    currentState = makeState('engaged', true);
    recordEngage();
    win.setBounds({ x: currentBounds.x, y: currentBounds.y, width: PILL_WIDTH, height: limit });
    windowManager?.updateViewBounds(PILL_WIDTH, limit, false);
    startHeightPoller();
    startTimer();
    if (onComplete) onComplete();
    return;
  }

  if (debugHarness?.flags?.animOff) {
    fitTargetHeight = Math.min(limit, Math.max(fitTargetHeight, COLLAPSED_HEIGHT + QUERY_PEEK));
    currentState = makeState('engaged', true);
    recordEngage();
    win.setBounds({ x: currentBounds.x, y: currentBounds.y, width: PILL_WIDTH, height: fitTargetHeight });
    windowManager?.updateViewBounds(PILL_WIDTH, fitTargetHeight, false);
    startHeightPoller();
    startTimer();
    if (onComplete) onComplete();
    return;
  }

  // Start immediately with bar + QUERY_PEEK so the window starts moving on submit
  fitTargetHeight = Math.min(limit, Math.max(fitTargetHeight, COLLAPSED_HEIGHT + QUERY_PEEK));
  currentState = makeState('engaged', true);
  recordEngage();

  const nowPerf = performance.now();
  activeAnimation = {
    type: 'fit_extend',
    startX: currentBounds.x,
    startY: currentBounds.y,
    currentH: currentBounds.height,
    currentFloatH: currentBounds.height,
    lastTickTime: nowPerf,
    targetH: fitTargetHeight,
    limit,
    onComplete
  };

  startHeightPoller();
  startTimer();
}

/**
 * Starts appearance animation (from cursor capsule to prompt pill or restored fit height).
 */
function startAppearAnimation(onComplete) {
  const win = windowManager?.win;
  if (!win || win.isDestroyed()) return;

  const cursor = screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(cursor);
  updateCachedRefreshRate(display);

  let targetH = currentState.expanded ? Math.max(COLLAPSED_HEIGHT, fitTargetHeight) : COLLAPSED_HEIGHT;
  sizeScratch.width = PILL_WIDTH;
  sizeScratch.height = targetH;
  const initialPos = computePosition({
    cursor,
    size: sizeScratch,
    workArea: display.workArea,
    offset: CURSOR_OFFSET
  });

  if (currentState.expanded) {
    const limit = computeHeightLimit({
      windowTop: initialPos.y,
      workArea: display.workArea,
      maxPanelHeight: MAX_PANEL_HEIGHT,
      margin: LIMIT_MARGIN,
      maxScreenRatio: MAX_SCREEN_HEIGHT_RATIO
    });
    targetH = Math.min(limit, targetH);
    fitTargetHeight = targetH;
  }

  windowManager?.updateViewBounds(COLLAPSED_HEIGHT, targetH, !currentState.expanded);

  const isFlippedLeft = initialPos.x < cursor.x;
  debugHarness?.collector?.recordStateTransition('show');

  if (debugHarness?.flags?.animOff || debugHarness?.flags?.normalWin) {
    win.setBounds({ x: initialPos.x, y: initialPos.y, width: PILL_WIDTH, height: targetH });
    windowManager?.updateViewBounds(PILL_WIDTH, targetH, !currentState.expanded);
    if (debugHarness?.flags?.normalWin) {
      win.setFocusable(true);
      win.setIgnoreMouseEvents(false);
      win.show();
      win.focus();
      currentState = makeState('engaged', currentState.expanded);
    } else {
      win.showInactive();
      win.setIgnoreMouseEvents(true);
      currentState = makeState('following', currentState.expanded);
    }
    if (currentState.expanded) startHeightPoller();
    startTimer();
    if (onComplete) onComplete();
    return;
  }

  activeAnimation = {
    type: 'appear',
    startTime: performance.now(),
    duration: GROW_DURATION_MS,
    startW: COLLAPSED_HEIGHT,
    targetW: PILL_WIDTH,
    targetH,
    isFlippedLeft,
    fullPos: initialPos,
    onComplete
  };

  win.showInactive();
  win.setIgnoreMouseEvents(true);
  startTimer();
}

/**
 * Two-phase close animation:
 * Phase 1: Retract upward from expanded fit height to collapsed bar (240ms, ease-in-out).
 * Phase 2: Shrink to capsule and glide into cursor center (200ms, ease-in).
 */
function startCloseAnimation(onComplete) {
  const win = windowManager?.win;
  if (!win || win.isDestroyed() || !win.isVisible()) {
    if (onComplete) onComplete();
    return;
  }

  const dbgFlags = debugHarness?.flags;
  win.setIgnoreMouseEvents(Boolean(!dbgFlags?.normalWin));
  win.setFocusable(Boolean(dbgFlags?.normalWin));
  if (!dbgFlags?.normalWin) win.blur();

  stopHeightPoller();
  currentState = transition(currentState, 'ALT_C'); // enters 'closing', preserves expanded
  debugHarness?.collector?.recordStateTransition('hide');

  if (dbgFlags?.animOff) {
    win.hide();
    stopTimer();
    currentState = transition(currentState, 'ANIM_DONE');
    if (onComplete) onComplete();
    return;
  }

  const currentBounds = win.getBounds();
  const nowPerf = performance.now();

  if (currentBounds.height > COLLAPSED_HEIGHT) {
    // Expanded: Phase 1 (retract upward to bar height)
    activeAnimation = {
      type: 'close_retract',
      startTime: nowPerf,
      duration: RETRACT_DURATION_MS,
      startX: currentBounds.x,
      startY: currentBounds.y,
      startH: currentBounds.height,
      targetH: COLLAPSED_HEIGHT,
      onComplete
    };
  } else {
    // Collapsed: Skip phase 1, go straight to Phase 2 (shrink and glide into cursor)
    activeAnimation = {
      type: 'close_glide',
      startTime: nowPerf,
      duration: GLIDE_DURATION_MS,
      startX: currentBounds.x,
      startY: currentBounds.y,
      startW: currentBounds.width || PILL_WIDTH,
      targetW: COLLAPSED_HEIGHT,
      startH: COLLAPSED_HEIGHT,
      onComplete
    };
  }

  startTimer();
}

/**
 * Reverses close animation if Alt+C is pressed while closing.
 */
function reverseCloseAnimation() {
  const win = windowManager?.win;
  if (!win || win.isDestroyed()) return;

  const nowPerf = performance.now();

  if (activeAnimation?.type === 'close_glide') {
    // In Phase 2: reverse back toward open cursor capsule
    const currentBounds = win.getBounds();
    const cursor = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(cursor);
    updateCachedRefreshRate(display);
    let targetH = currentState.expanded ? Math.max(COLLAPSED_HEIGHT, fitTargetHeight) : COLLAPSED_HEIGHT;
    sizeScratch.width = PILL_WIDTH;
    sizeScratch.height = targetH;
    const fullPos = computePosition({
      cursor,
      size: sizeScratch,
      workArea: display.workArea,
      offset: CURSOR_OFFSET
    });
    if (currentState.expanded) {
      const limit = computeHeightLimit({
        windowTop: fullPos.y,
        workArea: display.workArea,
        maxPanelHeight: MAX_PANEL_HEIGHT,
        margin: LIMIT_MARGIN,
        maxScreenRatio: MAX_SCREEN_HEIGHT_RATIO
      });
      targetH = Math.min(limit, targetH);
    }

    activeAnimation = {
      type: 'appear',
      startTime: nowPerf,
      duration: Math.round(GROW_DURATION_MS * (currentBounds.width / PILL_WIDTH)),
      startW: currentBounds.width,
      targetW: PILL_WIDTH,
      targetH,
      isFlippedLeft: fullPos.x < cursor.x,
      fullPos,
      onComplete: null
    };
    currentState = transition(currentState, 'ALT_C'); // returns to following
    return;
  }

  if (activeAnimation?.type === 'close_retract') {
    // In Phase 1: reverse back downward to fit height
    const currentBounds = win.getBounds();
    const display = screen.getDisplayNearestPoint({ x: currentBounds.x, y: currentBounds.y });
    const limit = computeHeightLimit({
      windowTop: currentBounds.y,
      workArea: display.workArea,
      maxPanelHeight: MAX_PANEL_HEIGHT,
      margin: LIMIT_MARGIN,
      maxScreenRatio: MAX_SCREEN_HEIGHT_RATIO
    });
    const targetH = Math.min(limit, Math.max(COLLAPSED_HEIGHT, fitTargetHeight));
    activeAnimation = {
      type: 'fit_extend',
      startX: currentBounds.x,
      startY: currentBounds.y,
      currentH: currentBounds.height,
      currentFloatH: currentBounds.height,
      lastTickTime: nowPerf,
      targetH,
      limit,
      onComplete: null
    };
    currentState = transition(currentState, 'ALT_C'); // returns to following
    windowManager?.updateViewBounds(PILL_WIDTH, currentBounds.height, false);
    startHeightPoller();
    return;
  }
}

/**
 * Collapse animation for Alt+N: Phase 1 only (retract to bar), then starts new chat.
 */
function startCollapseAnimation(onComplete) {
  const win = windowManager?.win;
  if (!win || win.isDestroyed()) {
    if (onComplete) onComplete();
    return;
  }

  stopHeightPoller();
  const currentBounds = win.getBounds();

  activeAnimation = {
    type: 'close_retract',
    startTime: performance.now(),
    duration: RETRACT_DURATION_MS,
    startX: currentBounds.x,
    startY: currentBounds.y,
    startH: currentBounds.height,
    targetH: COLLAPSED_HEIGHT,
    isAltN: true,
    onComplete: () => {
      resetFitHeight();
      if (onComplete) onComplete();
    }
  };

  startTimer();
}

function updateCachedRefreshRate(display) {
  const freq = display && Number.isFinite(display.displayFrequency) ? display.displayFrequency : 60;
  const clamped = Math.max(30, Math.min(240, freq));
  cachedFrameIntervalMs = 1000 / clamped;
}

function applyBoundsIfChanged(win, x, y, w, h, explicitCollapsed, forceViewUpdate) {
  const rx = Math.round(x);
  const ry = Math.round(y);
  const rw = Math.round(w);
  const rh = Math.round(h);

  if (
    forceViewUpdate ||
    rx !== lastBounds.x ||
    ry !== lastBounds.y ||
    rw !== lastBounds.width ||
    rh !== lastBounds.height
  ) {
    const sizeChanged = rw !== lastBounds.width || rh !== lastBounds.height;
    boundsScratch.x = rx;
    boundsScratch.y = ry;
    boundsScratch.width = rw;
    boundsScratch.height = rh;
    lastBounds.x = rx;
    lastBounds.y = ry;
    lastBounds.width = rw;
    lastBounds.height = rh;
    win.setBounds(boundsScratch);
    if (sizeChanged || forceViewUpdate) {
      windowManager.updateViewBounds(rw, rh, explicitCollapsed);
    }
  }
}

function tick(nowPerfArg) {
  const win = windowManager?.win;
  if (!win || win.isDestroyed()) {
    stopTimer();
    stopHeightPoller();
    return;
  }

  const nowPerf = typeof nowPerfArg === 'number' ? nowPerfArg : performance.now();
  const nowEpoch = Date.now();

  // 1. Process active animations (single monotonic high-res clock)
  if (activeAnimation) {
    const { type, startTime, duration, onComplete } = activeAnimation;

    if (type === 'appear') {
      const elapsed = nowPerf - startTime;
      const t = Math.min(1, elapsed / duration);
      const progress = easeOutCubic(t);
      const w = Math.round(activeAnimation.startW + (activeAnimation.targetW - activeAnimation.startW) * progress);
      const h = activeAnimation.targetH;

      const cursor = screen.getCursorScreenPoint();
      const display = screen.getDisplayNearestPoint(cursor);
      updateCachedRefreshRate(display);
      sizeScratch.width = PILL_WIDTH;
      sizeScratch.height = h;
      const fullPos = computePosition({
        cursor,
        size: sizeScratch,
        workArea: display.workArea,
        offset: CURSOR_OFFSET
      });

      const x = fullPos.x > cursor.x ? fullPos.x : (fullPos.x + PILL_WIDTH - w);

      applyBoundsIfChanged(win, x, fullPos.y, w, h, !currentState.expanded, false);

      if (t >= 1) {
        activeAnimation = null;
        applyBoundsIfChanged(win, fullPos.x, fullPos.y, PILL_WIDTH, h, !currentState.expanded, true);
        currentState = makeState('following', currentState.expanded);
        win.setIgnoreMouseEvents(Boolean(!debugHarness?.flags?.normalWin));
        if (currentState.expanded) {
          startHeightPoller();
        }
        if (onComplete) onComplete();
      }
      return;
    }

    if (type === 'fit_extend') {
      const { startX, startY, limit } = activeAnimation;
      const targetH = Math.min(limit, activeAnimation.targetH);
      if (debugHarness?.flags?.animOff) {
        activeAnimation.currentH = targetH;
        activeAnimation.currentFloatH = targetH;
        applyBoundsIfChanged(win, startX, startY, PILL_WIDTH, targetH, false, false);
        if (activeAnimation.onComplete) {
          const cb = activeAnimation.onComplete;
          activeAnimation.onComplete = null;
          cb();
        }
      } else {
      const dtMs = Math.max(0, nowPerf - activeAnimation.lastTickTime);
      activeAnimation.lastTickTime = nowPerf;

      if (activeAnimation.currentH < targetH) {
        // Time-based continuous exponential approach (~120 ms time constant)
        const alpha = 1 - Math.exp(-dtMs / 120);
        const diff = targetH - activeAnimation.currentFloatH;
        activeAnimation.currentFloatH += diff * alpha;
        if (Math.abs(targetH - activeAnimation.currentFloatH) <= 0.5) {
          activeAnimation.currentFloatH = targetH;
        }
        const roundedH = Math.min(targetH, Math.round(activeAnimation.currentFloatH));
        if (roundedH > activeAnimation.currentH) {
          activeAnimation.currentH = roundedH;
          applyBoundsIfChanged(win, startX, startY, PILL_WIDTH, roundedH, false, false);
        }
      } else {
        if (activeAnimation.onComplete) {
          const cb = activeAnimation.onComplete;
          activeAnimation.onComplete = null;
          cb();
        }
      }
      }
      // Do not null activeAnimation while streaming so subsequent target growth continues
    }

    if (type === 'close_retract') {
      const elapsed = nowPerf - startTime;
      const t = Math.min(1, elapsed / duration);
      const progress = easeInOutCubic(t);
      const { startX, startY, startH, targetH, isAltN } = activeAnimation;
      const h = Math.round(startH - (startH - targetH) * progress);

      applyBoundsIfChanged(win, startX, startY, PILL_WIDTH, h, undefined, false);

      if (t >= 1) {
        applyBoundsIfChanged(win, startX, startY, PILL_WIDTH, targetH, true, true);

        if (isAltN) {
          activeAnimation = null;
          currentState = makeState('engaged', false);
          if (onComplete) onComplete();
          return;
        }

        const b = win.getBounds();
        activeAnimation = {
          type: 'close_glide',
          startTime: nowPerf,
          duration: GLIDE_DURATION_MS,
          startX: b.x,
          startY: b.y,
          startW: b.width,
          targetW: COLLAPSED_HEIGHT,
          startH: COLLAPSED_HEIGHT,
          onComplete
        };
      }
      return;
    }

    if (type === 'close_glide') {
      const elapsed = nowPerf - startTime;
      const t = Math.min(1, elapsed / duration);
      const progress = easeInCubic(t);
      const { startX, startY, startW, targetW, startH } = activeAnimation;

      const cursor = screen.getCursorScreenPoint();
      const targetCenterX = Math.round(cursor.x - (COLLAPSED_HEIGHT / 2));
      const targetCenterY = Math.round(cursor.y - (COLLAPSED_HEIGHT / 2));

      const w = Math.round(startW - (startW - targetW) * progress);
      const x = Math.round(startX + (targetCenterX - startX) * progress);
      const y = Math.round(startY + (targetCenterY - startY) * progress);

      applyBoundsIfChanged(win, x, y, w, startH, true, false);
      activeAnimation.currentW = w;

      if (t >= 1) {
        applyBoundsIfChanged(win, targetCenterX, targetCenterY, COLLAPSED_HEIGHT, startH, true, false);
        activeAnimation = null;
        win.hide();
        stopTimer();
        stopHeightPoller();
        currentState = transition(currentState, 'ANIM_DONE');
        if (onComplete) onComplete();
      }
      return;
    }
  }

  // 2. Following mode: cursor tracking and reduced-rate Ctrl polling (exact 250ms hold)
  if (currentState.mode === 'following') {
    const ctrlDt = nowPerf - lastCtrlCheckTimeMs;
    if (ctrlDt >= CTRL_CHECK_INTERVAL_MS || lastCtrlCheckTimeMs === 0) {
      const elapsedCtrl = lastCtrlCheckTimeMs === 0 ? CTRL_CHECK_INTERVAL_MS : ctrlDt;
      lastCtrlCheckTimeMs = nowPerf;
      cachedCtrlDown = isCtrlDown();
      if (cachedCtrlDown) {
        ctrlHoldTime += elapsedCtrl;
        if (ctrlHoldTime >= CTRL_HOLD_THRESHOLD_MS) {
          engage();
          return;
        }
      } else {
        ctrlHoldTime = 0;
      }
    }

    const cursor = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(cursor);
    updateCachedRefreshRate(display);
    const height = currentState.expanded ? fitTargetHeight : COLLAPSED_HEIGHT;

    sizeScratch.width = PILL_WIDTH;
    sizeScratch.height = height;
    const pos = computePosition({
      cursor,
      size: sizeScratch,
      workArea: display.workArea,
      offset: CURSOR_OFFSET
    });

    applyBoundsIfChanged(win, pos.x, pos.y, PILL_WIDTH, height, !currentState.expanded, false);
    return;
  }

  // 3. Engaged mode: cursor exit detection
  if (currentState.mode === 'engaged') {
    const cursor = screen.getCursorScreenPoint();
    const currentBounds = win.getBounds();

    const isInsideWindow = (
      cursor.x >= currentBounds.x &&
      cursor.x <= currentBounds.x + currentBounds.width &&
      cursor.y >= currentBounds.y &&
      cursor.y <= currentBounds.y + currentBounds.height
    );

    if (isInsideWindow) {
      anchorCursor = cursor;
    }

    const shouldExit = shouldDisengage({
      mode: 'engaged',
      isCtrlDown: isCtrlDown(),
      cursor,
      windowBounds: currentBounds,
      anchorCursor,
      now: nowEpoch,
      engageTime,
      lastTypingTime
    });

    if (shouldExit) {
      disengageToFollowing();
    }
  }
}

function scheduleNextFrame() {
  if (!timerRunning) return;
  const nowPerf = performance.now();
  nextFrameDeadlineMs += cachedFrameIntervalMs;
  if (nextFrameDeadlineMs <= nowPerf) {
    const behind = nowPerf - nextFrameDeadlineMs;
    nextFrameDeadlineMs += (Math.floor(behind / cachedFrameIntervalMs) + 1) * cachedFrameIntervalMs;
  }
  const delayMs = Math.max(0, Math.round(nextFrameDeadlineMs - nowPerf));
  timer = setTimeout(() => {
    timer = null;
    if (!timerRunning) return;
    tick(performance.now());
    scheduleNextFrame();
  }, delayMs);
}

function startTimer() {
  if (timerRunning) return;
  timerRunning = true;
  beginHighResTimer();
  try {
    const cursor = screen.getCursorScreenPoint();
    updateCachedRefreshRate(screen.getDisplayNearestPoint(cursor));
  } catch {
    cachedFrameIntervalMs = 1000 / 60;
  }
  lastCtrlCheckTimeMs = 0;
  nextFrameDeadlineMs = performance.now();
  scheduleNextFrame();
}

function stopTimer() {
  timerRunning = false;
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  endHighResTimer();
}

function isTimerRunning() {
  return timerRunning;
}

function cancelAnimations() {
  activeAnimation = null;
}

function cancelAnimationAndSnap(targetState) {
  const win = windowManager?.win;
  activeAnimation = null;

  if (targetState === 'hidden') {
    currentState = transition(currentState, 'ANIM_DONE');
    stopTimer();
    stopHeightPoller();
    if (win && !win.isDestroyed()) {
      win.hide();
      const height = currentState.expanded ? fitTargetHeight : COLLAPSED_HEIGHT;
      windowManager.updateViewBounds(PILL_WIDTH, height, !currentState.expanded);
    }
    return;
  }

  if (targetState === 'following') {
    disengageToFollowing();
    startTimer();
    return;
  }

  if (targetState === 'answering' || targetState === 'engaged') {
    currentState = makeState('engaged', true);
    recordEngage();
    if (win && !win.isDestroyed()) {
      const b = win.getBounds();
      const h = fitTargetHeight > COLLAPSED_HEIGHT ? fitTargetHeight : PANEL_HEIGHT;
      win.setBounds({ x: b.x, y: b.y, width: PANEL_WIDTH, height: h });
      windowManager.updateViewBounds(PANEL_WIDTH, h, false);
      win.setIgnoreMouseEvents(false);
      win.focus();
    }
    startTimer();
    return;
  }
}

function setupDisplayListeners() {
  const onDisplayChange = () => {
    const cursor = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(cursor);
    updateCachedRefreshRate(display);
    if (currentState.mode === 'following' && windowManager?.win && !windowManager.win.isDestroyed()) {
      const height = currentState.expanded ? fitTargetHeight : COLLAPSED_HEIGHT;
      sizeScratch.width = PILL_WIDTH;
      sizeScratch.height = height;
      const pos = computePosition({
        cursor,
        size: sizeScratch,
        workArea: display.workArea,
        offset: CURSOR_OFFSET
      });
      applyBoundsIfChanged(windowManager.win, pos.x, pos.y, PILL_WIDTH, height, !currentState.expanded, false);
    }
  };

  screen.on('display-added', onDisplayChange);
  screen.on('display-removed', onDisplayChange);
  screen.on('display-metrics-changed', onDisplayChange);
}

module.exports = {
  setWindowManager,
  setDebugHarness,
  getState,
  getMode,
  isExpanded,
  getFitHeight,
  resetFitHeight,
  setMode,
  setExpanded,
  recordTyping,
  recordEngage,
  engage,
  disengageToFollowing,
  startAppearAnimation,
  startCloseAnimation,
  reverseCloseAnimation,
  startFitExtension,
  startCollapseAnimation,
  startTimer,
  stopTimer,
  isTimerRunning,
  startHeightPoller,
  resumeHeightPoller,
  stopHeightPoller,
  getHeightPollMetrics,
  cancelAnimations,
  cancelAnimationAndSnap,
  setupDisplayListeners,
  tick,
  POLL_INTERVAL_MS
};
