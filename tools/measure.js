const electron = require('electron');
const { app, BrowserWindow } = electron;
const path = require('path');
const fs = require('fs');

if (process.env.CUE_DEBUG !== '1') process.exit(1);

app.setName('Cue');

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 440,
    height: 54,
    useContentSize: true,
    show: false,
    frame: false,
    transparent: true,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      partition: 'persist:cue-gemini'
    }
  });

  const web = win.webContents;

  web.once('did-finish-load', async () => {
    web.setZoomFactor(0.67);
    const cssPath = path.join(__dirname, '..', 'providers', 'gemini.css');
    await web.insertCSS(fs.readFileSync(cssPath, 'utf8'));

    setTimeout(async () => {
      web.setZoomFactor(0.67);

      // 1. Collapsed state check
      const collapsedMetrics = await web.executeJavaScript(`
        (() => {
          function toObj(r) {
            if (!r) return null;
            return { x: r.x, y: r.y, width: r.width, height: r.height, top: r.top, bottom: r.bottom, left: r.left, right: r.right };
          }
          const cap = document.querySelector('.text-input-field');
          const plusBtn = document.querySelector('button[aria-label*="Upload"], button[aria-label*="tools"], button[aria-label*="Add"]');
          const micBtn = document.querySelector('button[aria-label*="Dictate"], button[aria-label*="Voice"], button[aria-label*="mic"]');
          const textarea = document.querySelector('rich-textarea, .text-input-field_textarea, [contenteditable="true"]');
          const chat = document.querySelector('chat-window, .conversation-container, main');

          return {
            capsule: toObj(cap ? cap.getBoundingClientRect() : null),
            plus: toObj(plusBtn ? plusBtn.getBoundingClientRect() : null),
            mic: toObj(micBtn ? micBtn.getBoundingClientRect() : null),
            textarea: toObj(textarea ? textarea.getBoundingClientRect() : null),
            chatWindow: toObj(chat ? chat.getBoundingClientRect() : null),
            docScrollWidth: document.documentElement.scrollWidth,
            docClientWidth: document.documentElement.clientWidth
          };
        })()
      `, true);

      // 2. Expand window to 440 x 560
      win.setSize(440, 560);
      web.setZoomFactor(0.67);

      await new Promise(r => setTimeout(r, 400));

      const expandedMetrics = await web.executeJavaScript(`
        (() => {
          function toObj(r) {
            if (!r) return null;
            return { x: r.x, y: r.y, width: r.width, height: r.height, top: r.top, bottom: r.bottom, left: r.left, right: r.right };
          }
          const cap = document.querySelector('.text-input-field');
          const chat = document.querySelector('chat-window, .conversation-container, main');
          const chatStyle = chat ? window.getComputedStyle(chat) : null;
          const capStyle = cap ? window.getComputedStyle(cap) : null;

          return {
            capsule: toObj(cap ? cap.getBoundingClientRect() : null),
            chatWindow: toObj(chat ? chat.getBoundingClientRect() : null),
            chatOverflowY: chatStyle ? chatStyle.overflowY : null,
            chatPosition: chatStyle ? chatStyle.position : null,
            chatTop: chatStyle ? chatStyle.top : null,
            capPosition: capStyle ? capStyle.position : null,
            windowInnerHeight: window.innerHeight,
            windowInnerWidth: window.innerWidth
          };
        })()
      `, true);

      const report = {
        collapsed: {
          windowSize: { width: 440, height: 54 },
          zoomFactor: 0.67,
          metrics: collapsedMetrics
        },
        expanded: {
          windowSize: { width: 440, height: 560 },
          zoomFactor: 0.67,
          metrics: expandedMetrics
        }
      };

      fs.writeFileSync(path.join(__dirname, 'measure-report.json'), JSON.stringify(report, null, 2), 'utf8');
      app.quit();
    }, 2500);
  });

  web.loadURL('https://gemini.google.com/app');
});



