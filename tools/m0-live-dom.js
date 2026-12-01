const { app, BrowserWindow, WebContentsView, screen } = require('electron');
const path = require('path');
const fs = require('fs');

if (process.env.CUE_DEBUG !== '1') process.exit(1);

app.setName('CueM0LiveCheck');
app.setPath('userData', path.join(app.getPath('temp'), 'cue-m0-live-' + Date.now()));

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

  const domTree = await web.executeJavaScript(`
    (() => {
      function info(el) {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        const cs = window.getComputedStyle(el);
        return {
          tag: el.tagName,
          cls: typeof el.className === 'string' ? el.className.slice(0, 100) : '',
          rect: { top: Math.round(r.top), left: Math.round(r.left), w: Math.round(r.width), h: Math.round(r.height) },
          scrollH: el.scrollHeight,
          clientH: el.clientHeight,
          position: cs.position,
          overflowY: cs.overflowY,
          topCss: cs.top,
          heightCss: cs.height
        };
      }
      const scroller = document.querySelector('infinite-scroller, .chat-history');
      const parent = scroller ? scroller.parentElement : null;
      const children = scroller ? Array.from(scroller.children).map(info) : [];
      const conv = document.querySelector('.conversation-container, [class*="conversation-container"]');
      const rich = document.querySelector('rich-textarea, [contenteditable="true"]');
      const modelPill = document.querySelector('[data-test-id*="model"], bard-mode-switcher');
      return {
        url: location.href,
        hasInput: Boolean(rich),
        parent: info(parent),
        scroller: info(scroller),
        scrollerChildren: children,
        conv: info(conv),
        modelText: modelPill ? modelPill.innerText.trim().slice(0, 60) : null
      };
    })()
  `, true);

  fs.writeFileSync(path.join(__dirname, 'm0-live-dom.json'), JSON.stringify(domTree, null, 2), 'utf8');
  console.log('Live DOM written to tools/m0-live-dom.json');
  win.destroy();
  app.quit();
});
