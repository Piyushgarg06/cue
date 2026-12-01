const { app, BrowserWindow, WebContentsView } = require('electron');
const path = require('path');
const fs = require('fs');

if (process.env.CUE_DEBUG !== '1') process.exit(1);

const verifyDir = path.join(app.getPath('appData'), 'CueM2CacheVerify');
if (!fs.existsSync(verifyDir)) fs.mkdirSync(verifyDir, { recursive: true });
app.setName('CueM2CacheVerify');
app.setPath('userData', verifyDir);

const { PILL_WIDTH, COLLAPSED_HEIGHT } = require('../src/constants');
const follower = require('../src/follower');

app.whenReady().then(async () => {
  const cssText = fs.readFileSync(path.join(__dirname, '..', 'providers', 'gemini.css'), 'utf8');
  const collapsedCssText = fs.readFileSync(path.join(__dirname, '..', 'providers', 'gemini-collapsed.css'), 'utf8');

  const win = new BrowserWindow({
    width: PILL_WIDTH,
    height: COLLAPSED_HEIGHT,
    x: 100,
    y: 40,
    useContentSize: true,
    show: true,
    frame: false,
    transparent: true,
    webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false }
  });

  const view = new WebContentsView({
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
  });
  win.contentView.addChildView(view);
  view.setBounds({ x: 0, y: 0, width: PILL_WIDTH, height: COLLAPSED_HEIGHT });

  const web = view.webContents;
  let collapsedKey = null;
  let lastW = PILL_WIDTH;
  let lastH = COLLAPSED_HEIGHT;
  let lastCol = null;
  const mockWm = {
    win,
    providerView: view,
    getIsFallbackMode: () => false,
    updateViewBounds(w, h, explicitCollapsed) {
      const rw = Math.round(w);
      const rh = Math.round(h);
      if (rw !== lastW || rh !== lastH) {
        view.setBounds({ x: 0, y: 0, width: rw, height: rh });
        lastW = rw;
        lastH = rh;
        try { web.setZoomFactor(0.67); } catch {}
      }
      const isCol = typeof explicitCollapsed === 'boolean' ? explicitCollapsed : rh <= COLLAPSED_HEIGHT;
      if (lastCol !== isCol) {
        lastCol = isCol;
        this.setCollapsedCssState(isCol);
      }
    },
    async setCollapsedCssState(isCol) {
      if (isCol) {
        if (!collapsedKey) collapsedKey = await web.insertCSS(collapsedCssText);
      } else if (collapsedKey) {
        await web.removeInsertedCSS(collapsedKey);
        collapsedKey = null;
      }
    }
  };
  follower.setWindowManager(mockWm);

  const mockHtml = `<!DOCTYPE html><html><head><style>body{margin:0;background:#131314;color:#e3e3e3;}</style></head><body>
    <chat-app><main><chat-window><div class="chat-history-scroll-container"><infinite-scroller class="chat-history">
      <div class="conversation-container" id="conv"><user-query>Q</user-query><model-response><div id="resp"></div></model-response></div>
    </infinite-scroller></div><input-container><input-area-v2><div class="input-area"><div class="text-input-field">
      <rich-textarea><div contenteditable="true" class="ql-editor"></div></rich-textarea>
    </div></div></input-area-v2></input-container></chat-window></main></chat-app></body></html>`;

  await web.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(mockHtml));
  web.setZoomFactor(0.67);
  await web.insertCSS(cssText);

  // Measure post-M2 streaming CPU with M1+M2 fixes active
  follower.resetFitHeight();
  follower.setMode({ mode: 'engaged', expanded: false });
  app.getAppMetrics();
  const t0 = performance.now();
  follower.startFitExtension();

  for (let i = 0; i < 30; i++) {
    await web.executeJavaScript(`(() => {
      const r = document.getElementById('resp');
      const p = document.createElement('p');
      p.textContent = 'Streamed chunk ${i}: detailed response content with code and text formatting.';
      r.appendChild(p);
    })()`, true);
    await new Promise(r => setTimeout(r, 50));
  }
  await new Promise(r => setTimeout(r, 300));
  const durationMs = Math.round(performance.now() - t0);

  const metrics = app.getAppMetrics();
  const cpu = { total: 0, browser: 0, gpu: 0, tab: 0 };
  for (const m of metrics) {
    const v = m.cpu ? m.cpu.percentCPUUsage : 0;
    cpu.total += v;
    if (m.type === 'Browser') cpu.browser += v;
    else if (m.type === 'GPU') cpu.gpu += v;
    else if (m.type === 'Tab') cpu.tab += v;
  }

  fs.writeFileSync(path.join(__dirname, 'm2-post-ab.json'), JSON.stringify({
    durationMs,
    cpuTotal: Number(cpu.total.toFixed(2)),
    cpuTab: Number(cpu.tab.toFixed(2)),
    cpuGpu: Number(cpu.gpu.toFixed(2)),
    cpuBrowser: Number(cpu.browser.toFixed(2))
  }, null, 2), 'utf8');
  console.log('M2 post-fix CPU written to tools/m2-post-ab.json');
  follower.cancelAnimationAndSnap('hidden');
  win.destroy();
  app.quit();
});
