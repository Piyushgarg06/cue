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

const POLL_INTERVAL_MS = 12; // 83 fps for smooth frame budget (16.7ms or better)

let timer = null;
let windowManager = null;
let currentState = makeState('hidden', false);

let activeAnimation = null;
let lastBounds = { x: 0, y: 0, width: PILL_WIDTH, height: COLLAPSED_HEIGHT };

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
    win.setIgnoreMouseEvents(true);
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
        const convs = scroller.querySelectorAll('.conversation-container, [class*="conversation-container"], user-query, model-response');
        if (!convs.length) return 0;
        const scrollerTop = scroller.getBoundingClientRect().top - scroller.scrollTop;
        let maxBottom = 0;
        for (let i = 0; i < convs.length; i++) {
          const b = convs[i].getBoundingClientRect().bottom - scrollerTop;
          if (b > maxBottom) maxBottom = b;
        }
        return maxBottom > 0 ? Math.ceil(maxBottom) : 0;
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
    margin: LIMIT_MARGIN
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

  const contentCssHeight = await getResultsScrollHeight(web);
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
      zoomFactor: ZOOM_FACTOR,
      limit: currentLimit,
      currentFitHeight: fitTargetHeight,
      growOnly: true
    });

    if (nextH > fitTargetHeight) {
      fitTargetHeight = nextH;
      lastHeightChangeTime = Date.now();
      if (activeAnimation && activeAnimation.type === 'fit_extend') {
        activeAnimation.targetH = fitTargetHeight;
        activeAnimation.limit = currentLimit;
      }
    }
  }

  if (fitTargetHeight >= currentLimit) {
    stopHeightPoller();
    return;
  }

  // Adaptive delay: fast (120 ms) for 2s after change/submit/restore/nav, slow (500 ms) otherwise
  const sinceChange = Date.now() - lastHeightChangeTime;
  const nextDelay = sinceChange < HEIGHT_POLL_FAST_WINDOW_MS ? HEIGHT_POLL_FAST_MS : HEIGHT_POLL_SLOW_MS;
  scheduleNextHeightPoll(nextDelay, token);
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
  stopHeightPoller();
  heightPollerActive = true;
  heightPollToken++;
  lastHeightChangeTime = Date.now();
  const token = heightPollToken;
  // Immediate first check on next turn, then adaptive scheduling
  scheduleNextHeightPoll(0, token);
}

function resumeHeightPoller() {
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
    margin: LIMIT_MARGIN
  });

  // Start immediately with bar + QUERY_PEEK so the window starts moving on submit
  fitTargetHeight = Math.min(limit, Math.max(fitTargetHeight, COLLAPSED_HEIGHT + QUERY_PEEK));
  currentState = makeState('engaged', true);
  recordEngage();

  activeAnimation = {
    type: 'fit_extend',
    startX: currentBounds.x,
    startY: currentBounds.y,
    currentH: currentBounds.height,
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

  let targetH = currentState.expanded ? Math.max(COLLAPSED_HEIGHT, fitTargetHeight) : COLLAPSED_HEIGHT;
  const initialPos = computePosition({
    cursor,
    size: { width: PILL_WIDTH, height: targetH },
    workArea: display.workArea,
    offset: CURSOR_OFFSET
  });

  if (currentState.expanded) {
    const limit = computeHeightLimit({
      windowTop: initialPos.y,
      workArea: display.workArea,
      maxPanelHeight: MAX_PANEL_HEIGHT,
      margin: LIMIT_MARGIN
    });
    targetH = Math.min(limit, targetH);
    fitTargetHeight = targetH;
  }

  windowManager?.updateViewBounds(COLLAPSED_HEIGHT, targetH, !currentState.expanded);

  const isFlippedLeft = initialPos.x < cursor.x;

  activeAnimation = {
    type: 'appear',
    startTime: Date.now(),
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

  // Interaction rules: immediate click-through, release focus
  win.setIgnoreMouseEvents(true);
  win.setFocusable(false);
  win.blur();

  stopHeightPoller();
  currentState = transition(currentState, 'ALT_C'); // enters 'closing', preserves expanded

  const currentBounds = win.getBounds();

  if (currentBounds.height > COLLAPSED_HEIGHT) {
    // Expanded: Phase 1 (retract upward to bar height)
    activeAnimation = {
      type: 'close_retract',
      startTime: Date.now(),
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
      startTime: Date.now(),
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

  if (activeAnimation?.type === 'close_glide') {
    // In Phase 2: reverse back toward open cursor capsule
    const currentBounds = win.getBounds();
    const cursor = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(cursor);
    let targetH = currentState.expanded ? Math.max(COLLAPSED_HEIGHT, fitTargetHeight) : COLLAPSED_HEIGHT;
    const fullPos = computePosition({
      cursor,
      size: { width: PILL_WIDTH, height: targetH },
      workArea: display.workArea,
      offset: CURSOR_OFFSET
    });
    if (currentState.expanded) {
      const limit = computeHeightLimit({
        windowTop: fullPos.y,
        workArea: display.workArea,
        maxPanelHeight: MAX_PANEL_HEIGHT,
        margin: LIMIT_MARGIN
      });
      targetH = Math.min(limit, targetH);
    }

    activeAnimation = {
      type: 'appear',
      startTime: Date.now(),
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
      margin: LIMIT_MARGIN
    });
    const targetH = Math.min(limit, Math.max(COLLAPSED_HEIGHT, fitTargetHeight));
    activeAnimation = {
      type: 'fit_extend',
      startX: currentBounds.x,
      startY: currentBounds.y,
      currentH: currentBounds.height,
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
    startTime: Date.now(),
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

function tick() {
  const win = windowManager?.win;
  if (!win || win.isDestroyed()) {
    stopTimer();
    stopHeightPoller();
    return;
  }

  const now = Date.now();

  // 1. Process active animations (single timing source)
  if (activeAnimation) {
    const { type, startTime, duration, onComplete } = activeAnimation;

    if (type === 'appear') {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / duration);
      const progress = easeOutCubic(t);
      const w = Math.round(activeAnimation.startW + (activeAnimation.targetW - activeAnimation.startW) * progress);
      const h = activeAnimation.targetH;

      const cursor = screen.getCursorScreenPoint();
      const display = screen.getDisplayNearestPoint(cursor);
      const fullPos = computePosition({
        cursor,
        size: { width: PILL_WIDTH, height: h },
        workArea: display.workArea,
        offset: CURSOR_OFFSET
      });

      const x = fullPos.x > cursor.x ? fullPos.x : (fullPos.x + PILL_WIDTH - w);

      win.setBounds({ x, y: fullPos.y, width: w, height: h });
      windowManager.updateViewBounds(w, h, !currentState.expanded);
      lastBounds = { x, y: fullPos.y, width: w, height: h };

      if (t >= 1) {
        activeAnimation = null;
        win.setBounds({ x: fullPos.x, y: fullPos.y, width: PILL_WIDTH, height: h });
        windowManager.updateViewBounds(PILL_WIDTH, h, !currentState.expanded);
        lastBounds = { x: fullPos.x, y: fullPos.y, width: PILL_WIDTH, height: h };
        currentState = makeState('following', currentState.expanded);
        win.setIgnoreMouseEvents(true);
        if (currentState.expanded) {
          startHeightPoller();
        }
        if (onComplete) onComplete();
      }
      return;
    }

    if (type === 'fit_extend') {
      const { startX, startY, limit } = activeAnimation;
      let currentH = activeAnimation.currentH;
      const targetH = Math.min(limit, activeAnimation.targetH);

      if (currentH < targetH) {
        // Exponential approach toward target height (about 120ms response time constant)
        const alpha = Math.min(1, Math.max(0.08, 1 - Math.exp(-POLL_INTERVAL_MS / 120)));
        const diff = targetH - currentH;
        const step = Math.max(1, Math.round(diff * alpha));
        currentH = Math.min(targetH, currentH + step);
        activeAnimation.currentH = currentH;

        win.setBounds({ x: startX, y: startY, width: PILL_WIDTH, height: currentH });
        windowManager.updateViewBounds(PILL_WIDTH, currentH, false);
        lastBounds = { x: startX, y: startY, width: PILL_WIDTH, height: currentH };
      } else {
        // Target reached for current measurement
        if (currentH >= targetH) {
          if (activeAnimation.onComplete) {
            const cb = activeAnimation.onComplete;
            activeAnimation.onComplete = null;
            cb();
          }
        }
      }
      // Note: do not null activeAnimation or stop timer while streaming, so subsequent target growth continues
    }

    if (type === 'close_retract') {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / duration);
      const progress = easeInOutCubic(t);
      const { startX, startY, startH, targetH, isAltN } = activeAnimation;
      const h = Math.round(startH - (startH - targetH) * progress);

      win.setBounds({ x: startX, y: startY, width: PILL_WIDTH, height: h });
      windowManager.updateViewBounds(PILL_WIDTH, h);
      lastBounds = { x: startX, y: startY, width: PILL_WIDTH, height: h };

      if (t >= 1) {
        win.setBounds({ x: startX, y: startY, width: PILL_WIDTH, height: targetH });
        windowManager.updateViewBounds(PILL_WIDTH, targetH);
        windowManager?.setCollapsedCssState(true);

        if (isAltN) {
          // Alt+N completes at the end of retract phase
          activeAnimation = null;
          currentState = makeState('engaged', false);
          if (onComplete) onComplete();
          return;
        }

        // Hide transition: proceed to Phase 2 (shrink and glide into cursor center)
        const b = win.getBounds();
        activeAnimation = {
          type: 'close_glide',
          startTime: now,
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
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / duration);
      const progress = easeInCubic(t);
      const { startX, startY, startW, targetW, startH } = activeAnimation;

      // Sample cursor point on every frame so it stays accurate if mouse moves
      const cursor = screen.getCursorScreenPoint();
      const targetCenterX = Math.round(cursor.x - (COLLAPSED_HEIGHT / 2));
      const targetCenterY = Math.round(cursor.y - (COLLAPSED_HEIGHT / 2));

      const w = Math.round(startW - (startW - targetW) * progress);
      const x = Math.round(startX + (targetCenterX - startX) * progress);
      const y = Math.round(startY + (targetCenterY - startY) * progress);

      win.setBounds({ x, y, width: w, height: startH });
      windowManager.updateViewBounds(w, startH);
      activeAnimation.currentW = w;

      if (t >= 1) {
        // Final capsule centered on cursor
        win.setBounds({ x: targetCenterX, y: targetCenterY, width: COLLAPSED_HEIGHT, height: startH });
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

  // 2. Following mode: cursor tracking and hold-Ctrl engagement (>= 250 ms)
  if (currentState.mode === 'following') {
    if (isCtrlDown()) {
      ctrlHoldTime += POLL_INTERVAL_MS;
      if (ctrlHoldTime >= CTRL_HOLD_THRESHOLD_MS) {
        engage();
        return;
      }
    } else {
      ctrlHoldTime = 0;
    }

    const cursor = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(cursor);
    const height = currentState.expanded ? fitTargetHeight : COLLAPSED_HEIGHT;

    const pos = computePosition({
      cursor,
      size: { width: PILL_WIDTH, height },
      workArea: display.workArea,
      offset: CURSOR_OFFSET
    });

    if (pos.x !== lastBounds.x || pos.y !== lastBounds.y || lastBounds.height !== height) {
      const heightChanged = lastBounds.height !== height;
      lastBounds.x = pos.x;
      lastBounds.y = pos.y;
      lastBounds.height = height;
      win.setBounds({ x: pos.x, y: pos.y, width: PILL_WIDTH, height });
      if (heightChanged) {
        windowManager.updateViewBounds(PILL_WIDTH, height, !currentState.expanded);
      }
    }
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
      now,
      engageTime,
      lastTypingTime
    });

    if (shouldExit) {
      disengageToFollowing();
    }
  }
}

function startTimer() {
  if (timer) return;
  timer = setInterval(tick, POLL_INTERVAL_MS);
}

function stopTimer() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}

function isTimerRunning() {
  return timer !== null;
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
    if (currentState.mode === 'following' && windowManager?.win && !windowManager.win.isDestroyed()) {
      const cursor = screen.getCursorScreenPoint();
      const display = screen.getDisplayNearestPoint(cursor);
      const height = currentState.expanded ? fitTargetHeight : COLLAPSED_HEIGHT;
      const pos = computePosition({
        cursor,
        size: { width: PILL_WIDTH, height },
        workArea: display.workArea,
        offset: CURSOR_OFFSET
      });
      lastBounds.x = pos.x;
      lastBounds.y = pos.y;
      lastBounds.height = height;
      windowManager.win.setBounds({ x: pos.x, y: pos.y, width: PILL_WIDTH, height });
    }
  };

  screen.on('display-added', onDisplayChange);
  screen.on('display-removed', onDisplayChange);
  screen.on('display-metrics-changed', onDisplayChange);
}

module.exports = {
  setWindowManager,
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
