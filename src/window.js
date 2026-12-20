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

function getDebugFlags() {
  if (process.env.CUE_DEBUG !== '1') return {};
  return require('../tools/cue-harness').getBisectFlags();
}

function createOverlayWindow(options = {}) {
  const provider = PROVIDERS.gemini;
  const onSignInRequired = typeof options.onSignInRequired === 'function' ? options.onSignInRequired : null;
  const SIGN_IN_URL = 'https://accounts.google.com/ServiceLogin?continue=' + encodeURIComponent(provider.url);
  const dbg = getDebugFlags();
  const zoomTarget = dbg.zoom1 ? 1.0 : 0.67;

  const win = new BrowserWindow({
    width: PILL_WIDTH,
    height: PILL_HEIGHT,
    useContentSize: true,
    frame: false,
    transparent: dbg.opaqueWin ? false : true,
    hasShadow: false,
    resizable: false,
    skipTaskbar: true,
    focusable: true,
    show: Boolean(dbg.visibleStart),
    backgroundColor: dbg.opaqueWin ? '#131314' : '#00000000',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      backgroundThrottling: false
    }
  });

  win.setMenu(null);
  if (!dbg.normalWin) {
    win.setAlwaysOnTop(true, 'screen-saver');
  }
  win.setContentProtection(true);
  win.setIgnoreMouseEvents(false);

  if (!dbg.opaqueWin && win.contentView && typeof win.contentView.setBackgroundColor === 'function') {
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
  if (!dbg.opaqueWin && typeof providerView.setBorderRadius === 'function') {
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
    if (dbg.cssOff || web.isDestroyed() || isFallbackMode) return;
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

  async function removeAllCss() {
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

  function isOnSignInHost() {
    try {
      const host = new URL(web.getURL()).hostname.toLowerCase();
      return host === 'accounts.google.com' || host.endsWith('.accounts.google.com');
    } catch {
      return false;
    }
  }

  // Boolean cookie-name check only; never reads or logs cookie values or page text.
  async function isSignedIn() {
    try {
      const cookies = await web.session.cookies.get({ domain: '.google.com' });
      const authNames = new Set(['SID', '__Secure-1PSID', '__Secure-3PSID', 'SAPISID', '__Secure-1PAPISID']);
      return cookies.some(c => authNames.has(c.name));
    } catch {
      return false;
    }
  }

  // Apply or remove restyling CSS safely
  async function applyRestyling(isSameDocumentNav = false) {
    if (dbg.cssOff || web.isDestroyed()) return;

    // Never restyle Google's sign-in flow; keep full readable page at 1.0 zoom.
    if (isOnSignInHost()) {
      isFallbackMode = true;
      await removeAllCss();
      try {
        web.setZoomFactor(1.0);
      } catch {
        // Ignored
      }
      return;
    }

    // On in-page navigation (e.g. /app -> /app/<chatId> during submit), keep already-injected CSS
    // to avoid stripping and recalculating styles mid-stream.
    if (isSameDocumentNav && currentCssKey && !isFallbackMode) {
      return;
    }

    const signedIn = await isSignedIn();
    if (!signedIn) {
      isFallbackMode = true;
      await removeAllCss();
      try {
        web.setZoomFactor(1.0);
      } catch {
        // Ignored
      }
      if (!isOnSignInHost()) {
        if (onSignInRequired) onSignInRequired();
        web.loadURL(SIGN_IN_URL).catch(() => {});
      }
      return;
    }

    const isHealthy = await checkPromptHealth();

    if (isHealthy) {
      if (isFallbackMode) {
        isFallbackMode = false;
      }
      try {
        if (!currentCssKey && restylingCss) {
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
      await removeAllCss();
    }
  }

  web.on('dom-ready', () => {
    currentCssKey = null;
    collapsedCssKey = null;
    try {
      web.setZoomFactor(isOnSignInHost() ? 1.0 : zoomTarget);
    } catch {
      // Ignored
    }
    applyRestyling(false);
  });

  web.on('did-finish-load', () => {
    try {
      web.setZoomFactor(isOnSignInHost() ? 1.0 : zoomTarget);
    } catch {
      // Ignored
    }
    applyRestyling(false);
  });

  web.on('did-navigate-in-page', () => {
    if (isOnSignInHost()) return;
    try {
      if (Math.abs(web.getZoomFactor() - zoomTarget) > 0.001) {
        web.setZoomFactor(zoomTarget);
      }
    } catch {
      // Ignored
    }
    applyRestyling(true);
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

  // Resilience: retry transient main-frame load failures instead of staying stuck
  let loadFailRetries = 0;
  let loadRetryTimer = null;
  const MAX_LOAD_RETRIES = 3;

  function scheduleLoadRetry() {
    if (loadRetryTimer || loadFailRetries >= MAX_LOAD_RETRIES || web.isDestroyed()) return;
    const delayMs = 1000 * Math.pow(2, loadFailRetries);
    loadFailRetries += 1;
    loadRetryTimer = setTimeout(() => {
      loadRetryTimer = null;
      if (!web.isDestroyed()) {
        web.loadURL(provider.url).catch(() => {});
      }
    }, delayMs);
  }

  web.on('did-fail-load', (_event, errorCode, _errorDescription, _validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return;
    scheduleLoadRetry();
  });

  web.on('did-finish-load', () => {
    loadFailRetries = 0;
    if (loadRetryTimer) {
      clearTimeout(loadRetryTimer);
      loadRetryTimer = null;
    }
  });

  // Resilience: handle renderer crashes
  web.on('render-process-gone', (_event, details) => {
    if (details.reason !== 'clean-exit') {
      setTimeout(() => {
        if (!web.isDestroyed()) {
          web.loadURL(provider.url).catch(() => {});
        }
      }, 500);
    }
  });

  web.on('unresponsive', () => {
    if (!web.isDestroyed()) {
      web.reload();
    }
  });

  // Preload provider in background if signed in; otherwise open Google sign-in directly
  isSignedIn().then((signedIn) => {
    if (web.isDestroyed()) return;
    if (signedIn) {
      web.loadURL(provider.url).catch(() => {});
    } else {
      isFallbackMode = true;
      if (onSignInRequired) onSignInRequired();
      web.loadURL(SIGN_IN_URL).catch(() => {});
    }
  });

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
      if (!web.isDestroyed() && !isOnSignInHost() && !isFallbackMode) {
        try {
          if (Math.abs(web.getZoomFactor() - zoomTarget) > 0.001) {
            web.setZoomFactor(zoomTarget);
          }
        } catch {
          // Ignored
        }
      }
    }
    const isCollapsed = typeof explicitCollapsed === 'boolean' ? explicitCollapsed : (h <= COLLAPSED_HEIGHT);
    const targetRadius = isCollapsed ? PILL_RADIUS : PANEL_RADIUS;
    if (!dbg.opaqueWin && targetRadius !== lastAppliedRadius && typeof providerView.setBorderRadius === 'function') {
      providerView.setBorderRadius(targetRadius);
      lastAppliedRadius = targetRadius;
    }
    if (!isFallbackMode && lastCollapsedState !== isCollapsed) {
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
