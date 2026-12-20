const { app, BrowserWindow, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const { createMetricsCollector } = require('../metrics-collector');

// Parse CLI flags: --partition=fresh|cue [--smoke-load]
const args = process.argv.slice(2);
let partitionMode = 'fresh';
let smokeLoad = false;
for (const a of args) {
  if (a.startsWith('--partition=')) {
    partitionMode = a.split('=')[1];
  } else if (a === '--smoke-load') {
    smokeLoad = true;
  }
}

if (partitionMode === 'cue') {
  app.setName('Cue');
  app.setPath('userData', path.join(app.getPath('appData'), 'Cue'));
} else {
  app.setName('CueBaselineFresh');
  const freshDir = path.join(process.env.LOCALAPPDATA || app.getPath('appData'), 'CueBaselineFresh');
  if (!fs.existsSync(freshDir)) fs.mkdirSync(freshDir, { recursive: true });
  app.setPath('userData', freshDir);
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  console.error('[BASELINE] Another instance holds the userData lock. Quit running Cue/Baseline before launching.');
  app.exit(1);
} else {
  let mainWindow = null;

  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    const partitionName = partitionMode === 'cue' ? 'persist:cue-gemini' : 'persist:baseline-fresh';

    // Minimal visible BrowserWindow: default frame, no zoom, no CSS, no click-through,
    // no transparency, no always-on-top, no height polling, no custom command-line switches.
    mainWindow = new BrowserWindow({
      width: 1120,
      height: 820,
      show: true,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        partition: partitionName
      }
    });

    const web = mainWindow.webContents;

    const collector = createMetricsCollector({
      app,
      webContents: web,
      session: web.session,
      label: `baseline-${partitionMode}`,
      configName: `baseline_${partitionMode}`,
      hasHeightMetrics: false
    });

    web.on('before-input-event', (_event, input) => {
      if (input.type === 'keyDown' && input.key === 'Enter' && !input.shift) {
        collector.recordSubmitKey({ windowState: 'baseline_visible' });
      }
    });

    web.on('render-process-gone', (_e, details) => {
      console.error('[BASELINE] Renderer gone:', details.reason);
    });

    const tStart = performance.now();
    await mainWindow.loadURL('https://gemini.google.com/app');
    const loadMs = Math.round(performance.now() - tStart);
    let landedPath = 'unknown';
    try {
      const u = new URL(web.getURL());
      landedPath = `${u.hostname}${u.pathname}`;
    } catch {
      // Ignored
    }

    const display = screen.getPrimaryDisplay();
    console.log(JSON.stringify({
      event: 'baseline_ready',
      partitionMode,
      partitionName,
      userDataPath: app.getPath('userData'),
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      displayFrequency: display.displayFrequency,
      scaleFactor: display.scaleFactor,
      loadMs,
      landedPath
    }));

    if (smokeLoad) {
      setTimeout(() => {
        app.quit();
      }, 1500);
    } else {
      console.log(`[BASELINE] Ready (${partitionMode}). Log in if prompted, select the same model as Brave, and submit 5 prompts in new chats.`);
      console.log(`[BASELINE] Metrics saved to: ${collector.jsonlPath}`);
    }
  });

  app.on('window-all-closed', () => {
    app.quit();
  });
}
