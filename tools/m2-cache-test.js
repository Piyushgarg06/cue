const { app, BrowserWindow, WebContentsView } = require('electron');
const path = require('path');
const fs = require('fs');

if (process.env.CUE_DEBUG !== '1') process.exit(1);

const verifyDir = path.join(app.getPath('appData'), 'CueM2CacheVerify');
if (!fs.existsSync(verifyDir)) fs.mkdirSync(verifyDir, { recursive: true });
app.setName('CueM2CacheVerify');
app.setPath('userData', verifyDir);

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  const mode = process.argv[2] || 'cue';
  app.whenReady().then(async () => {
    const cssText = fs.readFileSync(path.join(__dirname, '..', 'providers', 'gemini.css'), 'utf8');
    const win = new BrowserWindow({
      width: 440,
      height: 560,
      show: false,
      frame: false,
      webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false }
    });
    const view = new WebContentsView({
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
        partition: 'persist:cue-gemini'
      }
    });
    win.contentView.addChildView(view);
    view.setBounds({ x: 0, y: 0, width: 440, height: 560 });

    const web = view.webContents;
    const t0 = performance.now();
    await web.loadURL('https://gemini.google.com/app');
    const loadMs = Math.round(performance.now() - t0);
    web.setZoomFactor(0.67);
    if (mode === 'cue') {
      await web.insertCSS(cssText);
    }

    console.log(JSON.stringify({
      mode,
      userData: app.getPath('userData'),
      loadMs
    }));
    win.destroy();
    app.quit();
  });
}
