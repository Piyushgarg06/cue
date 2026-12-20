const { app, globalShortcut, dialog, Tray, Menu, nativeImage, screen } = require('electron');
const fs = require('fs');
const path = require('path');

app.setName('Cue');
// Prevent Chromium/Windows from throttling timers and rendering on a small,
// transparent, click-through overlay window (performance only; security unchanged).
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
const debugBisect = process.env.CUE_DEBUG === '1'
  ? require('../tools/cue-harness').getBisectFlags()
  : null;
const userDataDir = debugBisect && debugBisect.freshProfile
  ? path.join(process.env.LOCALAPPDATA || app.getPath('appData'), 'CueDebugFresh')
  : path.join(app.getPath('appData'), 'Cue');
try {
  if (!fs.existsSync(userDataDir)) {
    fs.mkdirSync(userDataDir, { recursive: true });
  }
} catch {
  // Handled by Electron fallback
}
app.setPath('userData', userDataDir);

// Acquire single-instance lock BEFORE anything initializes windows, partitions, or caches
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  const { createOverlayWindow } = require('./window');
  const { computePosition } = require('./position');
  const {
    PILL_WIDTH,
    COLLAPSED_HEIGHT,
    PANEL_WIDTH,
    PANEL_HEIGHT
  } = require('./constants');
  const {
    setWindowManager,
    setDebugHarness,
    getState,
    getMode,
    isExpanded,
    resetFitHeight,
    setMode,
    recordTyping,
    recordEngage,
    engage,
    disengageToFollowing,
    startAppearAnimation,
    startCloseAnimation,
    reverseCloseAnimation,
    startFitExtension,
    startCollapseAnimation,
    resumeHeightPoller,
    stopTimer,
    stopHeightPoller,
    cancelAnimations,
    cancelAnimationAndSnap,
    setupDisplayListeners
  } = require('./follower');
  const { PROVIDERS } = require('./provider');
  const { isWinAltDown } = require('./ctrl-detector');

  let windowManager = null;
  let tray = null;
  let isAltNRegistered = false;
  let winAltPollTimer = null;
  let wasWinAltDown = false;
  let devHarness = null;

  function registerAltN() {
    if (isAltNRegistered) return;
    try {
      const success = globalShortcut.register('Alt+N', () => {
        handleAltN();
      });
      isAltNRegistered = success;
    } catch {
      isAltNRegistered = false;
    }
  }

  function unregisterAltN() {
    if (!isAltNRegistered) return;
    try {
      globalShortcut.unregister('Alt+N');
      isAltNRegistered = false;
    } catch {
      // Ignored
    }
  }

  function handleAltN() {
    if (!windowManager) return;
    const win = windowManager.win;
    if (!win || win.isDestroyed() || !win.isVisible()) return;

    // Alt+N during a close animation is strictly ignored
    if (getMode() === 'closing') return;

    const navigateAndFocus = () => {
      const provider = PROVIDERS.gemini;
      devHarness?.collector?.recordStateTransition('new_chat');
      windowManager.providerView.webContents.loadURL(provider.newChatUrl);
      resetFitHeight();
      engage();
      recordEngage();
      windowManager.setCollapsedCssState(true);
    };

    if (isExpanded()) {
      startCollapseAnimation(() => {
        navigateAndFocus();
      });
    } else {
      navigateAndFocus();
    }
  }

  function toggleOverlay() {
    if (!windowManager) return;

    try {
      const win = windowManager.win;
      const isVisible = win.isVisible();
      const currentMode = getMode();

      // Alt+C during close reverses it from current size and position
      if (currentMode === 'closing') {
        reverseCloseAnimation();
        registerAltN();
        return;
      }

      if (isVisible) {
        unregisterAltN();
        startCloseAnimation();
        return;
      }

      const isFallback = windowManager.getIsFallbackMode();
      if (isFallback) {
        // Fallback mode: show full 440 x 560 panel so user can sign in or view status
        setMode('engaged');
        const cursor = screen.getCursorScreenPoint();
        const display = screen.getDisplayNearestPoint(cursor);
        const pos = computePosition({
          cursor,
          size: { width: PANEL_WIDTH, height: PANEL_HEIGHT },
          workArea: display.workArea,
          offset: 16
        });
        win.setBounds({ x: pos.x, y: pos.y, width: PANEL_WIDTH, height: PANEL_HEIGHT });
        windowManager.updateViewBounds(PANEL_WIDTH, PANEL_HEIGHT);
        win.setIgnoreMouseEvents(false);
        win.show();
        win.focus();
        registerAltN();
        return;
      }

      // Normal mode: start appear animation (restores collapsed or fit expanded state)
      startAppearAnimation(() => {
        registerAltN();
      });
      registerAltN();
    } catch {
      // Ignored
    }
  }

  function handleInputEvent(event, input) {
    if (input.type !== 'keyDown') return;

    // Record typing timestamp for cursor-exit typing guard (1500 ms)
    recordTyping();

    // 1. Esc: disengage from engaged to following (keeps current height / expanded state)
    if (input.key === 'Escape') {
      const mode = getMode();
      if (mode === 'engaged') {
        event.preventDefault();
        disengageToFollowing();
        return;
      }
      // Esc in following, closing, or hidden does nothing
      return;
    }

      // Enter without Shift while engaged: submit or follow-up submit detection
      if (input.key === 'Enter' && !input.shift) {
        const mode = getMode();
        if (mode === 'engaged') {
          devHarness?.collector?.recordSubmitKey();
          // Do NOT preventDefault! Let Gemini natively process the submit
        recordEngage();
        if (!isExpanded()) {
          startFitExtension(() => {
            if (windowManager?.win && !windowManager.win.isDestroyed()) {
              windowManager.win.setIgnoreMouseEvents(false);
              windowManager.win.focus();
              if (windowManager?.providerView?.webContents && !windowManager.providerView.webContents.isDestroyed()) {
                windowManager.providerView.webContents.focus();
              }
            }
          });
        } else {
          // Follow-up submit in same chat: switch back to fast polling and ensure fit_extend is active below limit
          startFitExtension();
        }
      }
    }
  }

  app.on('second-instance', () => {
    toggleOverlay();
  });

  function showSignInWindow() {
    if (!windowManager) return;
    const win = windowManager.win;
    if (!win || win.isDestroyed()) return;
    setMode('engaged');
    const display = screen.getPrimaryDisplay();
    const wa = display.workArea;
    const w = PANEL_WIDTH;
    const h = Math.min(560, wa.height - 40);
    const x = Math.round(wa.x + (wa.width - w) / 2);
    const y = Math.round(wa.y + (wa.height - h) / 2);
    win.setBounds({ x, y, width: w, height: h });
    windowManager.updateViewBounds(w, h);
    win.setIgnoreMouseEvents(false);
    win.setFocusable(true);
    win.show();
    win.focus();
    registerAltN();
  }

  app.whenReady().then(() => {
    windowManager = createOverlayWindow({ onSignInRequired: showSignInWindow });
    setWindowManager(windowManager);
    if (process.env.CUE_DEBUG === '1') {
      const { createCueDevHarness } = require('../tools/cue-harness');
      devHarness = createCueDevHarness({
        app,
        webContents: windowManager.providerView.webContents,
        session: windowManager.providerView.webContents.session
      });
      setDebugHarness(devHarness);
    }
    setupDisplayListeners();

    // Attach input event listener on provider view
    windowManager.providerView.webContents.on('before-input-event', (event, input) => {
      handleInputEvent(event, input);
    });

    // Resume height polling on in-page or full navigation while visible & expanded
    let smokeScheduled = false;
    windowManager.providerView.webContents.on('did-finish-load', () => {
      resumeHeightPoller();
      if (devHarness && !smokeScheduled) {
        smokeScheduled = true;
        devHarness.logStartup();
        if (devHarness.flags.smokeExitMs > 0) {
          setTimeout(() => {
            app.quit();
          }, devHarness.flags.smokeExitMs);
        }
      }
    });
    windowManager.providerView.webContents.on('did-navigate-in-page', () => {
      resumeHeightPoller();
    });

    // Tray Setup
    try {
      const icon = nativeImage.createFromBuffer(
        Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAWklEQVR42mNk+M9QzwABjAwM/xkYGBgYGRj+M5AHGBkY/jMyMDIw/GfABRgZGBiREv//ZwQL/mcgGzD8Z2Bg+M+ASzMYmYjVjAcwMjD8ZwQZgMsWdDMYsAC0mgUASgghVf3O31YAAAAASUVORK5CYII=',
          'base64'
        )
      );
      tray = new Tray(icon);
      const contextMenu = Menu.buildFromTemplate([
        {
          label: 'Show / Hide (Win+Alt)',
          click: () => toggleOverlay()
        },
        {
          label: 'New Chat (Alt+N)',
          click: () => handleAltN()
        },
        { type: 'separator' },
        {
          label: 'Quit Cue',
          click: () => app.quit()
        }
      ]);
      tray.setToolTip('Cue');
      tray.setContextMenu(contextMenu);
      tray.on('click', () => toggleOverlay());
    } catch {
      // Tray setup failure non-fatal
    }

    // Global Shortcut: Windows + Alt (edge-triggered via GetAsyncKeyState because
    // Electron's globalShortcut.register rejects modifier-only accelerators).
    winAltPollTimer = setInterval(() => {
      const down = isWinAltDown();
      if (down && !wasWinAltDown) {
        toggleOverlay();
      }
      wasWinAltDown = down;
    }, 40);
  });

  app.on('will-quit', () => {
    if (winAltPollTimer) {
      clearInterval(winAltPollTimer);
      winAltPollTimer = null;
    }
    stopTimer();
    stopHeightPoller();
    unregisterAltN();
    globalShortcut.unregisterAll();
  });

  app.on('window-all-closed', (e) => {
    // Keep app running in tray
    e.preventDefault();
  });
}
