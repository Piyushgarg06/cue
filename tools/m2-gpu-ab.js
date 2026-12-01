const { app, BrowserWindow, WebContentsView } = require('electron');
const path = require('path');
const fs = require('fs');

if (process.env.CUE_DEBUG !== '1') process.exit(1);

const useDisableGpu = process.argv.includes('--disable-gpu');
if (useDisableGpu) {
  app.disableHardwareAcceleration();
}

const cacheBase = path.join(process.env.LOCALAPPDATA || app.getPath('appData'), 'CueM2GpuAB');
app.setName('CueM2GpuAB');
app.setPath('userData', cacheBase);

app.whenReady().then(async () => {
  const cssText = fs.readFileSync(path.join(__dirname, '..', 'providers', 'gemini.css'), 'utf8');
  const win = new BrowserWindow({
    width: 440,
    height: 220,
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
  // Test whether setting view height larger than window height (720 vs 220) is cleanly clipped by win!
  view.setBounds({ x: 0, y: 0, width: 440, height: 720 });

  const web = view.webContents;
  const mockHtml = `<!DOCTYPE html><html><head><style>body{margin:0;background:#131314;color:#e3e3e3;}</style></head><body>
    <chat-app><main><chat-window><div class="chat-history-scroll-container"><infinite-scroller class="chat-history">
      <div class="conversation-container" id="conv"><user-query>Q</user-query><model-response><div id="resp"></div></model-response></div>
    </infinite-scroller></div><input-container><input-area-v2><div class="input-area"><div class="text-input-field">
      <rich-textarea><div contenteditable="true" class="ql-editor"></div></rich-textarea>
    </div></div></input-area-v2></input-container></chat-window></main></chat-app></body></html>`;

  await web.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(mockHtml));
  web.setZoomFactor(0.67);
  await web.insertCSS(cssText);

  // Check if view.getBounds vs win.getBounds causes overflow or scrollbar visibility issue
  const innerCheck = await web.executeJavaScript(`(() => {
    const scroller = document.querySelector('chat-window infinite-scroller.chat-history');
    return {
      innerHeight: window.innerHeight,
      scrollerH: scroller ? scroller.clientHeight : null
    };
  })()`, true);

  // Benchmark streaming with view height fixed at 720 vs resizing
  app.getAppMetrics();
  const t0 = performance.now();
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

  console.log(JSON.stringify({
    mode: useDisableGpu ? 'f_gpu_disabled' : 'f_gpu_enabled',
    durationMs,
    cpuTotal: Number(cpu.total.toFixed(2)),
    cpuTab: Number(cpu.tab.toFixed(2)),
    cpuGpu: Number(cpu.gpu.toFixed(2)),
    cpuBrowser: Number(cpu.browser.toFixed(2)),
    innerCheck
  }));
  win.destroy();
  app.quit();
});
