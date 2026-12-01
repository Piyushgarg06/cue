const { BrowserWindow, WebContentsView, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const {
  PILL_WIDTH,
  PILL_HEIGHT,
  PROMPT_HEIGHT,
  COLLAPSED_HEIGHT,
  PILL_RADIUS,
  PANEL_RADIUS,
  PANEL_WIDTH,
  PANEL_HEIGHT
} = require('./constants');
const { PROVIDERS, isHostAllowed } = require('./provider');

function createOverlayWindow() {
  const provider = PROVIDERS.gemini;

  const win = new BrowserWindow({
    width: PILL_WIDTH,
    height: PILL_HEIGHT,
    useContentSize: true,
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: false,
    skipTaskbar: true,
    focusable: true,
    show: false,
    backgroundColor: '#00000000',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      backgroundThrottling: false
    }
  });

  win.setMenu(null);
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setContentProtection(true);
  win.setIgnoreMouseEvents(false);

  if (win.contentView && typeof win.contentView.setBackgroundColor === 'function') {
    win.contentView.setBackgroundColor('#00000000');
  }

  // Single Provider View (WebContentsView)
  const providerView = new WebContentsView({
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      backgroundThrottling: false,
      partition: provider.partition,
      devTools: process.env.NODE_ENV === 'development'
    }
  });

  providerView.setBackgroundColor('#131314');
  if (typeof providerView.setBorderRadius === 'function') {
    providerView.setBorderRadius(PILL_RADIUS);
  }

  win.contentView.addChildView(providerView);
  providerView.setBounds({ x: 0, y: 0, width: PILL_WIDTH, height: PILL_HEIGHT });

  const web = providerView.webContents;

  let currentCssKey = null;
  let collapsedCssKey = null;
  let isFallbackMode = false;

  // Read gemini.css
  let restylingCss = '';
  try {
    if (fs.existsSync(provider.cssFile)) {
      restylingCss = fs.readFileSync(provider.cssFile, 'utf8');
    }
  } catch {
    // Fall back to empty CSS
  }

  // Read gemini-collapsed.css
  const collapsedCssPath = path.join(__dirname, '..', 'providers', 'gemini-collapsed.css');
  let collapsedCss = '';
  try {
    if (fs.existsSync(collapsedCssPath)) {
      collapsedCss = fs.readFileSync(collapsedCssPath, 'utf8');
    }
  } catch {
    // Fall back to empty CSS
  }

  async function setCollapsedCssState(isCollapsed) {
    if (web.isDestroyed() || isFallbackMode) return;
    try {
      if (isCollapsed) {
        if (!collapsedCssKey && collapsedCss) {
          collapsedCssKey = await web.insertCSS(collapsedCss);
        }
      } else {
        if (collapsedCssKey) {
          await web.removeInsertedCSS(collapsedCssKey);
          collapsedCssKey = null;
        }
      }
    } catch {
      // Ignored
    }
  }

  // Read-only health check: returns true if prompt area element is present
  async function checkPromptHealth() {
    if (web.isDestroyed()) return false;
    try {
      const result = await web.executeJavaScript(`
        (() => {
          const sel = 'input-area, bard-input-area, [contenteditable="true"], textarea, [class*="input-area"]';
          return Boolean(document.querySelector(sel));
        })()
      `, true);
      return Boolean(result);
    } catch {
      return false;
    }
  }

  // Apply or remove restyling CSS safely
  async function applyRestyling() {
    if (web.isDestroyed()) return;

    const isHealthy = await checkPromptHealth();

    if (isHealthy) {
      if (isFallbackMode) {
        isFallbackMode = false;
      }
      try {
        if (currentCssKey) {
          await web.removeInsertedCSS(currentCssKey);
          currentCssKey = null;
        }
        if (restylingCss) {
          currentCssKey = await web.insertCSS(restylingCss);
        }
        const currentBounds = win.getBounds();
        await setCollapsedCssState(currentBounds.height <= COLLAPSED_HEIGHT);
      } catch {
        // Ignored
      }
    } else {
      // Prompt area absent (sign-in page, layout change, or error): switch to full-page mode
      isFallbackMode = true;
      if (currentCssKey) {
        try {
          await web.removeInsertedCSS(currentCssKey);
        } catch {
          // Ignored
        }
        currentCssKey = null;
      }
      if (collapsedCssKey) {
        try {
          await web.removeInsertedCSS(collapsedCssKey);
        } catch {
          // Ignored
        }
        collapsedCssKey = null;
      }
    }
  }

  web.on('dom-ready', () => {
    try {
      web.setZoomFactor(0.67);
    } catch {
      // Ignored
    }
    applyRestyling();
  });

  web.on('did-finish-load', () => {
    try {
      web.setZoomFactor(0.67);
    } catch {
      // Ignored
    }
    applyRestyling();
  });

  web.on('did-navigate-in-page', () => {
    try {
      web.setZoomFactor(0.67);
    } catch {
      // Ignored
    }
    applyRestyling();
  });

  // Navigation security: strictly enforce allowlist
  web.on('will-navigate', (event, navUrl) => {
    if (!isHostAllowed(navUrl, provider)) {
      event.preventDefault();
      shell.openExternal(navUrl);
    }
  });

  web.on('will-redirect', (event, navUrl) => {
    if (!isHostAllowed(navUrl, provider)) {
      event.preventDefault();
      shell.openExternal(navUrl);
    }
  });

  // Target=_blank and external links: open external in default browser, internal in same view
  web.setWindowOpenHandler(({ url }) => {
    if (isHostAllowed(url, provider)) {
      web.loadURL(url);
    } else {
      try {
        const parsed = new URL(url);
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
          shell.openExternal(url);
        }
      } catch {
        // Deny invalid scheme
      }
    }
    return { action: 'deny' };
  });

  // Allow microphone and camera access for voice dictation & attachments
  web.session.setPermissionRequestHandler((_webContents, permission, callback) => {
    if (permission === 'media') {
      callback(true);
      return;
    }
    callback(false);
  });
  web.session.setPermissionCheckHandler((_webContents, permission) => {
    return permission === 'media';
  });

  // Cancel downloads
  web.session.on('will-download', (_event, item) => {
    item.cancel();
  });

  // Resilience: handle renderer crashes
  web.on('render-process-gone', (_event, details) => {
    if (details.reason !== 'clean-exit') {
      setTimeout(() => {
        if (!web.isDestroyed()) {
          web.loadURL(provider.url);
        }
      }, 500);
    }
  });

  web.on('unresponsive', () => {
    if (!web.isDestroyed()) {
      web.reload();
    }
  });

  // Preload provider in background immediately
  web.loadURL(provider.url);

  let lastViewWidth = PILL_WIDTH;
  let lastViewHeight = PILL_HEIGHT;
  let lastAppliedRadius = PILL_RADIUS;
  let lastCollapsedState = null;

  function updateViewBounds(width, height, explicitCollapsed) {
    const w = Math.round(width);
    const h = Math.round(height);
    if (w !== lastViewWidth || h !== lastViewHeight) {
      providerView.setBounds({ x: 0, y: 0, width: w, height: h });
      lastViewWidth = w;
      lastViewHeight = h;
      if (!web.isDestroyed()) {
        try {
          web.setZoomFactor(0.67);
        } catch {
          // Ignored
        }
      }
    }
    const isCollapsed = typeof explicitCollapsed === 'boolean' ? explicitCollapsed : (h <= COLLAPSED_HEIGHT);
    const targetRadius = isCollapsed ? PILL_RADIUS : PANEL_RADIUS;
    if (targetRadius !== lastAppliedRadius && typeof providerView.setBorderRadius === 'function') {
      providerView.setBorderRadius(targetRadius);
      lastAppliedRadius = targetRadius;
    }
    if (lastCollapsedState !== isCollapsed) {
      lastCollapsedState = isCollapsed;
      setCollapsedCssState(isCollapsed);
    }
  }

  return {
    win,
    providerView,
    getIsFallbackMode: () => isFallbackMode,
    updateViewBounds,
    applyRestyling,
    checkPromptHealth,
    setCollapsedCssState
  };
}

module.exports = {
  createOverlayWindow
};
