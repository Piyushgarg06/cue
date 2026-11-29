const { screen } = require('electron');
const { computePosition } = require('./position');
const { isCtrlDown } = require('./ctrl-detector');
const {
  PILL_WIDTH,
  PILL_HEIGHT,
  PROMPT_HEIGHT,
  PANEL_WIDTH,
  PANEL_HEIGHT,
  CURSOR_OFFSET,
  GROW_DURATION_MS,
  SHRINK_DURATION_MS,
  EXPAND_DURATION_MS,
  COLLAPSE_DURATION_MS
} = require('./constants');

const POLL_INTERVAL_MS = 12; // High-precision frame timing for smooth 60/120Hz transitions

let timer = null;
let windowManager = null;
let currentMode = 'hidden'; // 'hidden' | 'following' | 'engaged' | 'answering'

let activeAnimation = null;
let lastBounds = { x: 0, y: 0, width: PILL_WIDTH, height: PILL_HEIGHT };

function setWindowManager(wm) {
  windowManager = wm;
}

function getMode() {
  return currentMode;
}

function setMode(mode) {
  currentMode = mode;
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

  const cursor = screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(cursor);
  const fullPos = computePosition({
    cursor,
    size: { width: PILL_WIDTH, height: PILL_HEIGHT },
    workArea: display.workArea,
    offset: CURSOR_OFFSET
  });

  const isFlippedLeft = fullPos.x < cursor.x;

  activeAnimation = {
    type: 'appear',
    startTime: Date.now(),
    duration: GROW_DURATION_MS,
    startW: PILL_HEIGHT,
    targetW: PILL_WIDTH,
    isFlippedLeft,
    fullPos,
    onComplete
  };

  win.show();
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
    targetW: PILL_HEIGHT,
    isFlippedLeft,
    onComplete
  };

  startTimer();
}

function startExpandAnimation(onComplete) {
  const win = windowManager?.win;
  if (!win || win.isDestroyed()) return;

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
    targetH: PROMPT_HEIGHT,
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

      const cursor = screen.getCursorScreenPoint();
      const display = screen.getDisplayNearestPoint(cursor);
      const fullPos = computePosition({
        cursor,
        size: { width: PILL_WIDTH, height: PILL_HEIGHT },
        workArea: display.workArea,
        offset: CURSOR_OFFSET
      });

      const x = fullPos.x > cursor.x ? fullPos.x : (fullPos.x + PILL_WIDTH - w);

      win.setBounds({ x, y: fullPos.y, width: w, height: PILL_HEIGHT });
      windowManager.updateViewBounds(w, PILL_HEIGHT);
      lastBounds = { x, y: fullPos.y, width: w, height: PILL_HEIGHT };

      if (t >= 1) {
        activeAnimation = null;
        win.setBounds({ x: fullPos.x, y: fullPos.y, width: PILL_WIDTH, height: PILL_HEIGHT });
        windowManager.updateViewBounds(PILL_WIDTH, PILL_HEIGHT);
        lastBounds = { x: fullPos.x, y: fullPos.y, width: PILL_WIDTH, height: PILL_HEIGHT };
        if (onComplete) onComplete();
      }
      return;
    }

    if (type === 'disappear') {
      const progress = easeInCubic(t);
      const w = Math.round(activeAnimation.startW - (activeAnimation.startW - activeAnimation.targetW) * progress);

      const cursor = screen.getCursorScreenPoint();
      const display = screen.getDisplayNearestPoint(cursor);
      const fullPos = computePosition({
        cursor,
        size: { width: PILL_WIDTH, height: PILL_HEIGHT },
        workArea: display.workArea,
        offset: CURSOR_OFFSET
      });

      const x = fullPos.x > cursor.x ? fullPos.x : (fullPos.x + PILL_WIDTH - w);

      win.setBounds({ x, y: fullPos.y, width: w, height: PILL_HEIGHT });
      windowManager.updateViewBounds(w, PILL_HEIGHT);

      if (t >= 1) {
        activeAnimation = null;
        win.hide();
        stopTimer();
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
        stopTimer();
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
          height: PROMPT_HEIGHT
        });
        windowManager.updateViewBounds(PILL_WIDTH, PROMPT_HEIGHT);
        lastBounds = { x, y, width: PILL_WIDTH, height: PROMPT_HEIGHT };
        if (onComplete) onComplete();
      }
      return;
    }
  }

  // 2. Cursor tracking and Ctrl discharge detection
  if (currentMode === 'following') {
    // Discharge from cursor as soon as Ctrl is held or clicked
    if (isCtrlDown()) {
      currentMode = 'engaged';
      if (win && !win.isDestroyed()) {
        win.setIgnoreMouseEvents(false);
        win.focus();
        if (windowManager?.providerView?.webContents && !windowManager.providerView.webContents.isDestroyed()) {
          windowManager.providerView.webContents.focus();
        }
      }
      return;
    }

    const cursor = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(cursor);
    const pos = computePosition({
      cursor,
      size: { width: PILL_WIDTH, height: PILL_HEIGHT },
      workArea: display.workArea,
      offset: CURSOR_OFFSET
    });

    if (pos.x !== lastBounds.x || pos.y !== lastBounds.y) {
      lastBounds.x = pos.x;
      lastBounds.y = pos.y;
      const currentH = win.getBounds().height;
      win.setBounds({ x: pos.x, y: pos.y, width: PILL_WIDTH, height: currentH });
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
    currentMode = 'hidden';
    stopTimer();
    if (win && !win.isDestroyed()) {
      win.hide();
      windowManager.updateViewBounds(PILL_WIDTH, PROMPT_HEIGHT);
    }
    return;
  }

  if (targetState === 'following') {
    currentMode = 'following';
    if (win && !win.isDestroyed()) {
      const b = win.getBounds();
      win.setBounds({ x: b.x, y: b.y, width: PILL_WIDTH, height: PROMPT_HEIGHT });
      windowManager.updateViewBounds(PILL_WIDTH, PROMPT_HEIGHT);
      win.setIgnoreMouseEvents(true);
    }
    startTimer();
    return;
  }

  if (targetState === 'answering') {
    currentMode = 'answering';
    stopTimer();
    if (win && !win.isDestroyed()) {
      const b = win.getBounds();
      win.setBounds({ x: b.x, y: b.y, width: PANEL_WIDTH, height: PANEL_HEIGHT });
      windowManager.updateViewBounds(PANEL_WIDTH, PANEL_HEIGHT);
      win.setIgnoreMouseEvents(false);
      win.focus();
    }
    return;
  }
}

function setupDisplayListeners() {
  const onDisplayChange = () => {
    if (currentMode === 'following' && windowManager?.win && !windowManager.win.isDestroyed()) {
      const cursor = screen.getCursorScreenPoint();
      const display = screen.getDisplayNearestPoint(cursor);
      const pos = computePosition({
        cursor,
        size: { width: PILL_WIDTH, height: PILL_HEIGHT },
        workArea: display.workArea,
        offset: CURSOR_OFFSET
      });
      lastBounds.x = pos.x;
      lastBounds.y = pos.y;
      windowManager.win.setBounds({ x: pos.x, y: pos.y, width: PILL_WIDTH, height: PILL_HEIGHT });
    }
  };

  screen.on('display-added', onDisplayChange);
  screen.on('display-removed', onDisplayChange);
  screen.on('display-metrics-changed', onDisplayChange);
}

module.exports = {
  setWindowManager,
  getMode,
  setMode,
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
