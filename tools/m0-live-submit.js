const { app, BrowserWindow, WebContentsView } = require('electron');
const path = require('path');
const fs = require('fs');

if (process.env.CUE_DEBUG !== '1') process.exit(1);

app.setName('CueDevM0');
app.setPath('userData', path.join(process.env.LOCALAPPDATA || app.getPath('appData'), 'CueDevM0'));

const safetyTimer = setTimeout(() => {
  console.error('Timed out waiting for Gemini');
  app.exit(1);
}, 65000);

app.whenReady().then(async () => {
  console.log('1. Loading Gemini...');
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
  const tLoad1 = performance.now();
  try {
    await web.loadURL('https://gemini.google.com/app');
  } catch (e) {
    console.log('First loadURL note:', e.message);
  }
  const load1Ms = Math.round(performance.now() - tLoad1);
  console.log('2. Loaded in ms:', load1Ms);

  web.setZoomFactor(0.67);
  await web.insertCSS(cssText);
  await new Promise(r => setTimeout(r, 1500));
  console.log('3. Capturing DOM snapshot...');

  const domSnapshot = await web.executeJavaScript(`
    (() => {
      const scroller = document.querySelector('chat-window infinite-scroller.chat-history');
      const allInMain = scroller ? Array.from(scroller.children).map(c => ({
        tag: c.tagName,
        cls: typeof c.className === 'string' ? c.className : '',
        scrollH: c.scrollHeight,
        clientH: c.clientHeight,
        rectH: Math.round(c.getBoundingClientRect().height)
      })) : [];
      const rich = document.querySelector('rich-textarea [contenteditable="true"], .ql-editor');
      const placeholder = document.querySelector('[data-placeholder]');
      return {
        url: location.href,
        hasInput: Boolean(rich),
        placeholderText: placeholder ? placeholder.getAttribute('data-placeholder') : null,
        scrollerFound: Boolean(scroller),
        scrollerScrollH: scroller ? scroller.scrollHeight : null,
        scrollerClientH: scroller ? scroller.clientHeight : null,
        scrollerChildren: allInMain
      };
    })()
  `, true);

  // Try submitting a short prompt cleanly via sendInputEvent if input exists
  let submitResult = { attempted: false };
  if (domSnapshot.hasInput) {
    submitResult.attempted = true;
    win.showInactive();
    win.focus();
    web.focus();
    await web.executeJavaScript(`
      (() => {
        const ed = document.querySelector('rich-textarea [contenteditable="true"], .ql-editor');
        if (ed) ed.focus();
      })()
    `, true);
    web.sendInputEvent({ type: 'char', keyCode: 'S' });
    web.sendInputEvent({ type: 'char', keyCode: 'a' });
    web.sendInputEvent({ type: 'char', keyCode: 'y' });
    web.sendInputEvent({ type: 'char', keyCode: ' ' });
    web.sendInputEvent({ type: 'char', keyCode: '1' });
    await new Promise(r => setTimeout(r, 200));
    web.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
    web.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });

    const series = [];
    const tSubmit = performance.now();
    for (let i = 0; i < 20; i++) {
      await new Promise(r => setTimeout(r, 500));
      const snap = await web.executeJavaScript(`
        (() => {
          const s = document.querySelector('chat-window infinite-scroller.chat-history');
          const conv = document.querySelector('chat-window .conversation-container');
          const resp = document.querySelector('chat-window model-response');
          const authDialog = document.querySelector('[role="dialog"], sign-in-dialog');
          return {
            url: location.href,
            scrollerSH: s ? s.scrollHeight : null,
            scrollerCH: s ? s.clientHeight : null,
            convFound: Boolean(conv),
            convSH: conv ? conv.scrollHeight : null,
            convRectH: conv ? Math.round(conv.getBoundingClientRect().height) : null,
            hasResp: Boolean(resp),
            respRectH: resp ? Math.round(resp.getBoundingClientRect().height) : null,
            hasDialog: Boolean(authDialog)
          };
        })()
      `, true);
      series.push({ tMs: Math.round(performance.now() - tSubmit), ...snap });
    }
    submitResult.series = series;
  }

  fs.writeFileSync(path.join(__dirname, 'm0-live-submit.json'), JSON.stringify({ load1Ms, domSnapshot, submitResult }, null, 2), 'utf8');
  console.log('Written tools/m0-live-submit.json');
  clearTimeout(safetyTimer);
  win.destroy();
  app.quit();
});
