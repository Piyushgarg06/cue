const { screen } = require('electron');
const { computePosition } = require('./position');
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
  CURSOR_OFFSET,
  GROW_DURATION_MS,
  SHRINK_DURATION_MS,
  EXPAND_DURATION_MS,
  COLLAPSE_DURATION_MS,
  CTRL_HOLD_THRESHOLD_MS
} = require('./constants');

const POLL_INTERVAL_MS = 12; // High-precision frame timing for smooth transitions

let timer = null;
let windowManager = null;
let currentState = makeState('hidden', false);

let activeAnimation = null;
let lastBounds = { x: 0, y: 0, width: PILL_WIDTH, height: COLLAPSED_HEIGHT };

let ctrlHoldTime = 0;
let engageTime = 0;
let lastTypingTime = 0;
let anchorCursor = null;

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
}

function disengageToFollowing() {
  currentState = transition(currentState, 'CURSOR_EXIT');
  ctrlHoldTime = 0;

  const win = windowManager?.win;
  if (win && !win.isDestroyed()) {
    win.setIgnoreMouseEvents(true);
    const cursor = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(cursor);
    const height = currentState.expanded ? PANEL_HEIGHT : COLLAPSED_HEIGHT;
    const pos = computePosition({
      cursor,
      size: { width: PILL_WIDTH, height },
      workArea: display.workArea,
      offset: CURSOR_OFFSET
    });
    lastBounds = { x: pos.x, y: pos.y, width: PILL_WIDTH, height };
    win.setBounds(lastBounds);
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

function startAppearAnimation(onComplete) {
  const win = windowManager?.win;
  if (!win || win.isDestroyed()) return;

  const targetH = currentState.expanded ? PANEL_HEIGHT : COLLAPSED_HEIGHT;
  windowManager?.setCollapsedCssState(!currentState.expanded);

  const cursor = screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(cursor);
  const fullPos = computePosition({
    cursor,
    size: { width: PILL_WIDTH, height: targetH },
    workArea: display.workArea,
    offset: CURSOR_OFFSET
  });

  const isFlippedLeft = fullPos.x < cursor.x;

  activeAnimation = {
    type: 'appear',
    startTime: Date.now(),
    duration: GROW_DURATION_MS,
    startW: COLLAPSED_HEIGHT,
    targetW: PILL_WIDTH,
    targetH,
    isFlippedLeft,
    fullPos,
    onComplete
  };

  win.showInactive();
  win.setIgnoreMouseEvents(true);
  startTimer();
}

function startDisappearAnimation(onComplete) {
  const win = windowManager?.win;
  if (!win || win.isDestroyed()) {
    if (onComplete) onComplete();
    return;
  }

  const cursor = screen.getCursorScreenPoint();
  const currentBounds = win.getBounds();
  const isFlippedLeft = currentBounds.x < cursor.x;

  activeAnimation = {
    type: 'disappear',
    startTime: Date.now(),
    duration: SHRINK_DURATION_MS,
    startW: currentBounds.width || PILL_WIDTH,
    targetW: COLLAPSED_HEIGHT,
    currentH: currentBounds.height || COLLAPSED_HEIGHT,
    isFlippedLeft,
    onComplete
  };

  startTimer();
}

function startExpandAnimation(onComplete) {
  const win = windowManager?.win;
  if (!win || win.isDestroyed()) return;

  // Reveal conversation CSS before animating downward
  windowManager?.setCollapsedCssState(false);

  const currentBounds = win.getBounds();
  const display = screen.getDisplayNearestPoint({ x: currentBounds.x, y: currentBounds.y });

  // Clamp position to ensure 440 x 560 panel remains fully inside work area
  const clamped = computePosition({
    cursor: { x: currentBounds.x, y: currentBounds.y },
    size: { width: PANEL_WIDTH, height: PANEL_HEIGHT },
    workArea: display.workArea,
    offset: 0
  });

  // If running off bottom or right edge, move window once before animation starts
  if (clamped.x !== currentBounds.x || clamped.y !== currentBounds.y) {
    win.setPosition(clamped.x, clamped.y);
    currentBounds.x = clamped.x;
    currentBounds.y = clamped.y;
  }

  currentState = makeState(currentState.mode, true);
  recordEngage();

  activeAnimation = {
    type: 'expand',
    startTime: Date.now(),
    duration: EXPAND_DURATION_MS,
    startX: currentBounds.x,
    startY: currentBounds.y,
    startH: currentBounds.height,
    targetH: PANEL_HEIGHT,
    onComplete
  };

  startTimer();
}

function startCollapseAnimation(onComplete) {
  const win = windowManager?.win;
  if (!win || win.isDestroyed()) return;

  const currentBounds = win.getBounds();

  activeAnimation = {
    type: 'collapse',
    startTime: Date.now(),
    duration: COLLAPSE_DURATION_MS,
    startX: currentBounds.x,
    startY: currentBounds.y,
    startH: currentBounds.height,
    targetH: COLLAPSED_HEIGHT,
    onComplete
  };

  startTimer();
}

function tick() {
  const win = windowManager?.win;
  if (!win || win.isDestroyed()) {
    stopTimer();
    return;
  }

  const now = Date.now();

  // 1. Process active animations
  if (activeAnimation) {
    const { type, startTime, duration, onComplete } = activeAnimation;
    const elapsed = now - startTime;
    const t = Math.min(1, elapsed / duration);

    if (type === 'appear') {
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
      windowManager.updateViewBounds(w, h);
      lastBounds = { x, y: fullPos.y, width: w, height: h };

      if (t >= 1) {
        activeAnimation = null;
        win.setBounds({ x: fullPos.x, y: fullPos.y, width: PILL_WIDTH, height: h });
        windowManager.updateViewBounds(PILL_WIDTH, h);
        lastBounds = { x: fullPos.x, y: fullPos.y, width: PILL_WIDTH, height: h };
        currentState = makeState('following', currentState.expanded);
        win.setIgnoreMouseEvents(true);
        if (onComplete) onComplete();
      }
      return;
    }

    if (type === 'disappear') {
      const progress = easeInCubic(t);
      const w = Math.round(activeAnimation.startW - (activeAnimation.startW - activeAnimation.targetW) * progress);
      const h = activeAnimation.currentH;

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
      windowManager.updateViewBounds(w, h);

      if (t >= 1) {
        activeAnimation = null;
        win.hide();
        stopTimer();
        currentState = makeState('hidden', currentState.expanded);
        if (onComplete) onComplete();
      }
      return;
    }

    if (type === 'expand') {
      const progress = easeOutCubic(t);
      const h = Math.round(activeAnimation.startH + (activeAnimation.targetH - activeAnimation.startH) * progress);
      const x = activeAnimation.startX;
      const y = activeAnimation.startY;

      win.setBounds({ x, y, width: PANEL_WIDTH, height: h });
      windowManager.updateViewBounds(PANEL_WIDTH, h);
      lastBounds = { x, y, width: PANEL_WIDTH, height: h };

      if (t >= 1) {
        const { onComplete } = activeAnimation;
        activeAnimation = null;
        win.setBounds({
          x,
          y,
          width: PANEL_WIDTH,
          height: PANEL_HEIGHT
        });
        windowManager.updateViewBounds(PANEL_WIDTH, PANEL_HEIGHT);
        lastBounds = { x, y, width: PANEL_WIDTH, height: PANEL_HEIGHT };
        currentState = makeState('engaged', true);
        recordEngage();
        if (onComplete) onComplete();
      }
      return;
    }

    if (type === 'collapse') {
      const progress = easeOutCubic(t);
      const h = Math.round(activeAnimation.startH - (activeAnimation.startH - activeAnimation.targetH) * progress);
      const x = activeAnimation.startX;
      const y = activeAnimation.startY;

      win.setBounds({ x, y, width: PILL_WIDTH, height: h });
      windowManager.updateViewBounds(PILL_WIDTH, h);
      lastBounds = { x, y, width: PILL_WIDTH, height: h };

      if (t >= 1) {
        const { onComplete } = activeAnimation;
        activeAnimation = null;
        win.setBounds({
          x,
          y,
          width: PILL_WIDTH,
          height: COLLAPSED_HEIGHT
        });
        windowManager.updateViewBounds(PILL_WIDTH, COLLAPSED_HEIGHT);
        windowManager?.setCollapsedCssState(true);
        lastBounds = { x, y, width: PILL_WIDTH, height: COLLAPSED_HEIGHT };
        currentState = makeState(currentState.mode, false);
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
    const height = currentState.expanded ? PANEL_HEIGHT : COLLAPSED_HEIGHT;

    const pos = computePosition({
      cursor,
      size: { width: PILL_WIDTH, height },
      workArea: display.workArea,
      offset: CURSOR_OFFSET
    });

    if (pos.x !== lastBounds.x || pos.y !== lastBounds.y || lastBounds.height !== height) {
      lastBounds.x = pos.x;
      lastBounds.y = pos.y;
      lastBounds.height = height;
      win.setBounds({ x: pos.x, y: pos.y, width: PILL_WIDTH, height });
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
    currentState = transition(currentState, 'ALT_C');
    stopTimer();
    if (win && !win.isDestroyed()) {
      win.hide();
      const height = currentState.expanded ? PANEL_HEIGHT : COLLAPSED_HEIGHT;
      windowManager.updateViewBounds(PILL_WIDTH, height);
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
      win.setBounds({ x: b.x, y: b.y, width: PANEL_WIDTH, height: PANEL_HEIGHT });
      windowManager.updateViewBounds(PANEL_WIDTH, PANEL_HEIGHT);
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
      const height = currentState.expanded ? PANEL_HEIGHT : COLLAPSED_HEIGHT;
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
  setMode,
  setExpanded,
  recordTyping,
  recordEngage,
  engage,
  disengageToFollowing,
  startAppearAnimation,
  startDisappearAnimation,
  startExpandAnimation,
  startCollapseAnimation,
  startTimer,
  stopTimer,
  isTimerRunning,
  cancelAnimations,
  cancelAnimationAndSnap,
  setupDisplayListeners,
  tick,
  POLL_INTERVAL_MS
};
