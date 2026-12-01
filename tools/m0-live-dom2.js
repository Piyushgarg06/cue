const { app, BrowserWindow, WebContentsView } = require('electron');
const path = require('path');
const fs = require('fs');

if (process.env.CUE_DEBUG !== '1') process.exit(1);

app.setName('CueM0LiveCheck2');
app.setPath('userData', path.join(app.getPath('temp'), 'cue-m0-live2-' + Date.now()));

setTimeout(() => {
  console.error('Timed out waiting for Gemini');
  app.exit(1);
}, 20000);

app.whenReady().then(async () => {
  const cssText = fs.readFileSync(path.join(__dirname, '..', 'providers', 'gemini.css'), 'utf8');

  const win = new BrowserWindow({
    width: 440,
    height: 560,
    x: 100,
    y: 40,
    show: false,
    frame: false,
    webPreferences: { sandbox: true, contextIsolation: true }
  });

  const view = new WebContentsView({
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false }
  });
  win.contentView.addChildView(view);
  view.setBounds({ x: 0, y: 0, width: 440, height: 560 });

  const web = view.webContents;
  await web.loadURL('https://gemini.google.com/app');
  web.setZoomFactor(0.67);
  await web.insertCSS(cssText);
  await new Promise(r => setTimeout(r, 2000));

  const allMatches = await web.executeJavaScript(`
    (() => {
      function pathOf(el) {
        const parts = [];
        let cur = el;
        while (cur && cur.tagName) {
          parts.unshift(cur.tagName.toLowerCase() + (cur.className && typeof cur.className === 'string' ? '.' + cur.className.trim().split(/\\s+/).slice(0,2).join('.') : ''));
          cur = cur.parentElement;
        }
        return parts.join(' > ');
      }
      const list = Array.from(document.querySelectorAll('infinite-scroller, .chat-history, .conversation-container, chat-window, chat-window-content, main'));
      return list.map(el => {
        const r = el.getBoundingClientRect();
        const cs = window.getComputedStyle(el);
        return {
          path: pathOf(el),
          rect: { top: Math.round(r.top), left: Math.round(r.left), w: Math.round(r.width), h: Math.round(r.height) },
          scrollH: el.scrollHeight,
          clientH: el.clientHeight,
          display: cs.display,
          overflowY: cs.overflowY
        };
      });
    })()
  `, true);

  fs.writeFileSync(path.join(__dirname, 'm0-live-all-scrollers.json'), JSON.stringify(allMatches, null, 2), 'utf8');
  console.log('Written tools/m0-live-all-scrollers.json');
  win.destroy();
  app.quit();
});
