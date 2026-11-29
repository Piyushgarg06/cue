const { app, globalShortcut, dialog, Tray, Menu, nativeImage, screen } = require('electron');
const path = require('path');

app.setName('Cue');
app.setPath('userData', path.join(app.getPath('appData'), 'Cue'));
const { createOverlayWindow } = require('./window');
const { computePosition } = require('./position');
const {
  PILL_WIDTH,
  PILL_HEIGHT,
  PANEL_WIDTH,
  PANEL_HEIGHT
} = require('./constants');
const {
  setWindowManager,
  getMode,
  setMode,
  startAppearAnimation,
  startDisappearAnimation,
  startExpandAnimation,
  startCollapseAnimation,
  cancelAnimations,
  cancelAnimationAndSnap,
  setupDisplayListeners
} = require('./follower');
const { transition } = require('./state');
const { PROVIDERS } = require('./provider');

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  let windowManager = null;
  let tray = null;
  function toggleOverlay() {
    if (!windowManager) return;

    try {
      const win = windowManager.win;
      const isVisible = win.isVisible();

      if (isVisible) {
        cancelAnimationAndSnap('hidden');
        return;
      }

      const isFallback = windowManager.getIsFallbackMode();
      if (isFallback) {
        // Fallback mode: show full 440 x 560 panel so user can sign in or view status
        setMode('answering');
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
        return;
      }

      // Normal mode: start appear animation for the prompt-only pill
      setMode('following');
      startAppearAnimation();
    } catch {
      // Ignored
    }
  }

  function handleInputEvent(event, input) {
    if (input.type !== 'keyDown') return;

    // 1. Esc: disengage or collapse (or cancel in-flight animations)
    if (input.key === 'Escape') {
      const mode = getMode();
      if (mode === 'answering') {
        event.preventDefault();
        const next = transition('answering', 'ESC');
        setMode(next);
        startCollapseAnimation(() => {
          windowManager.win.setIgnoreMouseEvents(true);
        });
        return;
      }
      if (mode === 'engaged') {
        event.preventDefault();
        const next = transition('engaged', 'ESC');
        setMode(next);
        windowManager.win.setIgnoreMouseEvents(true);
        return;
      }
      // If escaping during in-flight extend or follow
      cancelAnimationAndSnap('following');
      return;
    }

    // 2. Ctrl+Shift+N: New chat
    if (input.control && input.shift && input.key.toLowerCase() === 'n') {
      event.preventDefault();
      const provider = PROVIDERS.gemini;
      windowManager.providerView.webContents.loadURL(provider.newChatUrl);
      return;
    }

    // 3. Enter without Shift while engaged: submit detection
    if (input.key === 'Enter' && !input.shift) {
      const mode = getMode();
      if (mode === 'engaged') {
        // Do NOT preventDefault! Let Gemini natively process the submit
        const next = transition('engaged', 'SUBMIT');
        setMode(next);
        startExpandAnimation(() => {
          windowManager.win.setIgnoreMouseEvents(false);
        });
      }
    }
  }

  app.on('second-instance', () => {
    toggleOverlay();
  });

  app.whenReady().then(() => {
    windowManager = createOverlayWindow();
    setWindowManager(windowManager);
    setupDisplayListeners();

    // Attach input event listener on provider view
    windowManager.providerView.webContents.on('before-input-event', (event, input) => {
      handleInputEvent(event, input);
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
          label: 'Show / Hide (Alt+C)',
          click: () => toggleOverlay()
        },
        {
          label: 'New Chat (Ctrl+Shift+N)',
          click: () => {
            windowManager.providerView.webContents.loadURL(PROVIDERS.gemini.newChatUrl);
          }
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

    // Global Shortcut: Alt+C
    const registered = globalShortcut.register('Alt+C', () => {
      toggleOverlay();
    });

    if (!registered) {
      dialog.showErrorBox(
        'Shortcut Conflict',
        'Failed to register Alt+C shortcut. Another application may be using it.'
      );
    }
  });

  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
  });

  app.on('window-all-closed', (e) => {
    // Keep app running in tray
    e.preventDefault();
  });
}
