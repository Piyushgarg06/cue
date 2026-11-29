const fs = require('fs');
const path = require('path');

const PROVIDERS = {
  gemini: {
    id: 'gemini',
    name: 'Gemini',
    url: 'https://gemini.google.com/app',
    newChatUrl: 'https://gemini.google.com/app',
    partition: 'persist:cue-gemini',
    allowedNavigationHosts: [
      'gemini.google.com',
      'accounts.google.com',
      'myaccount.google.com',
      'apis.google.com',
      'ssl.gstatic.com',
      'www.gstatic.com',
      'fonts.googleapis.com',
      'fonts.gstatic.com',
      'google.com'
    ],
    cssFile: path.join(__dirname, '..', 'providers', 'gemini.css')
  }
};

let settingsFilePath = null;

function getSettingsPath() {
  if (settingsFilePath) return settingsFilePath;
  try {
    const { app } = require('electron');
    if (app && typeof app.getPath === 'function') {
      settingsFilePath = path.join(app.getPath('userData'), 'cue-settings.json');
      return settingsFilePath;
    }
  } catch {
    // In test environment or before app is ready
  }
  settingsFilePath = path.join(__dirname, '..', '.cue-settings.json');
  return settingsFilePath;
}

function setSettingsPathForTest(customPath) {
  settingsFilePath = customPath;
}

const DEFAULT_SETTINGS = {
  defaultProvider: 'gemini'
};

function readSettings() {
  try {
    const p = getSettingsPath();
    if (fs.existsSync(p)) {
      const raw = fs.readFileSync(p, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        return {
          defaultProvider: parsed.defaultProvider === 'gemini' ? 'gemini' : 'gemini'
        };
      }
    }
  } catch {
    // Treat as default when missing or corrupt
  }
  return { ...DEFAULT_SETTINGS };
}

function writeSettings(data) {
  const current = readSettings();
  const next = { ...current, ...(data || {}) };
  try {
    const p = getSettingsPath();
    const dir = path.dirname(p);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const tempPath = `${p}.tmp.${Date.now()}`;
    fs.writeFileSync(tempPath, JSON.stringify(next, null, 2), 'utf8');
    fs.renameSync(tempPath, p);
  } catch {
    // Write failure fallback
  }
  return next;
}

function isHostAllowed(urlStr, provider) {
  if (!urlStr || typeof urlStr !== 'string') return false;
  try {
    const parsed = new URL(urlStr);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    const allowed = (provider && provider.allowedNavigationHosts) || PROVIDERS.gemini.allowedNavigationHosts;
    return allowed.some(h => host === h || host.endsWith(`.${h}`));
  } catch {
    return false;
  }
}

module.exports = {
  PROVIDERS,
  getSettingsPath,
  setSettingsPathForTest,
  readSettings,
  writeSettings,
  isHostAllowed
};
