const { app, BrowserWindow, WebContentsView, screen } = require('electron');
const path = require('path');
const fs = require('fs');

if (process.env.CUE_DEBUG !== '1') process.exit(1);

app.setName('CueM0AB');
app.setPath('userData', path.join(process.env.LOCALAPPDATA || app.getPath('appData'), 'CueM0AB'));

const {
  PILL_WIDTH,
  COLLAPSED_HEIGHT,
  MIN_PANEL_HEIGHT,
  MAX_PANEL_HEIGHT,
  LIMIT_MARGIN
} = require('../src/constants');
const follower = require('../src/follower');

async function sampleCpuOver(ms) {
  app.getAppMetrics(); // prime CPU counter
  await new Promise(r => setTimeout(r, ms));
  const metrics = app.getAppMetrics();
  const out = { total: 0, browser: 0, gpu: 0, tab: 0 };
  for (const m of metrics) {
    const v = m.cpu ? m.cpu.percentCPUUsage : 0;
    out.total += v;
    if (m.type === 'Browser') out.browser += v;
    else if (m.type === 'GPU') out.gpu += v;
    else if (m.type === 'Tab') out.tab += v;
  }
  return {
    total: Number(out.total.toFixed(2)),
    browser: Number(out.browser.toFixed(2)),
    gpu: Number(out.gpu.toFixed(2)),
    tab: Number(out.tab.toFixed(2))
  };
}

app.whenReady().then(async () => {
  const cssText = fs.readFileSync(path.join(__dirname, '..', 'providers', 'gemini.css'), 'utf8');
  const display = screen.getPrimaryDisplay();

  const win = new BrowserWindow({
    width: PILL_WIDTH,
    height: COLLAPSED_HEIGHT,
    x: 100,
    y: 40,
    useContentSize: true,
    show: true,
    frame: false,
    transparent: true,
    webPreferences: { sandbox: true, contextIsolation: true }
  });

  const view = new WebContentsView({
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false }
  });
  win.contentView.addChildView(view);
  view.setBounds({ x: 0, y: 0, width: PILL_WIDTH, height: COLLAPSED_HEIGHT });

  const web = view.webContents;
  const mockHtml = `<!DOCTYPE html><html><head><style>
    body { margin: 0; background: #131314; color: #e3e3e3; font-family: sans-serif; }
  </style></head><body>
    <chat-app><main><chat-window>
      <chat-window-content>
        <div class="chat-history-scroll-container">
          <infinite-scroller class="chat-history">
            <div class="conversation-container" id="conv">
              <user-query class="user-query">Write a detailed guide</user-query>
              <model-response class="model-response"><div class="response-container-content" id="resp"></div></model-response>
            </div>
          </infinite-scroller>
        </div>
      </chat-window-content>
      <input-container><input-area-v2><div class="input-area"><div class="text-input-field">
        <rich-textarea><div contenteditable="true" class="ql-editor"></div></rich-textarea>
      </div></div></input-area-v2></input-container>
    </chat-window></main></chat-app>
  </body></html>`;

  await web.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(mockHtml));
  web.setZoomFactor(0.67);
  let cssKey = await web.insertCSS(cssText);

  async function runScenario(name, { polling, useCss, zoom, resizeView, animateLoop }) {
    if (cssKey) {
      await web.removeInsertedCSS(cssKey);
      cssKey = null;
    }
    if (useCss) {
      cssKey = await web.insertCSS(cssText);
    }
    web.setZoomFactor(zoom);
    await web.executeJavaScript(`document.getElementById('resp').innerHTML = '';`);

    const fixedH = 560;
    if (!resizeView) {
      win.setBounds({ x: 100, y: 40, width: PILL_WIDTH, height: fixedH });
      view.setBounds({ x: 0, y: 0, width: PILL_WIDTH, height: fixedH });
      web.setZoomFactor(zoom);
    } else {
      win.setBounds({ x: 100, y: 40, width: PILL_WIDTH, height: COLLAPSED_HEIGHT });
      view.setBounds({ x: 0, y: 0, width: PILL_WIDTH, height: COLLAPSED_HEIGHT });
      web.setZoomFactor(zoom);
    }

    let curH = COLLAPSED_HEIGHT;
    let targetH = COLLAPSED_HEIGHT + 120;
    let animTimer = null;
    let pollTimer = null;

    if (animateLoop) {
      animTimer = setInterval(() => {
        if (resizeView && curH < targetH) {
          curH = Math.min(targetH, curH + Math.max(1, Math.round((targetH - curH) * 0.1)));
          win.setBounds({ x: 100, y: 40, width: PILL_WIDTH, height: curH });
          view.setBounds({ x: 0, y: 0, width: PILL_WIDTH, height: curH });
          web.setZoomFactor(zoom);
        }
      }, 12);
    }

    if (polling) {
      pollTimer = setInterval(async () => {
        const h = await web.executeJavaScript(`(() => {
          const el = document.getElementById('conv');
          return el ? el.scrollHeight : 0;
        })()`, true);
        const nextT = Math.min(720, Math.round(h * zoom) + 70 + 16);
        if (nextT > targetH) targetH = nextT;
      }, 150);
    }

    app.getAppMetrics(); // prime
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
    const cpu = { browser: 0, gpu: 0, tab: 0, total: 0 };
    for (const m of metrics) {
      const v = m.cpu ? m.cpu.percentCPUUsage : 0;
      cpu.total += v;
      if (m.type === 'Browser') cpu.browser += v;
      else if (m.type === 'GPU') cpu.gpu += v;
      else if (m.type === 'Tab') cpu.tab += v;
    }

    if (animTimer) clearInterval(animTimer);
    if (pollTimer) clearInterval(pollTimer);

    return {
      name,
      durationMs,
      cpuTotal: Number(cpu.total.toFixed(2)),
      cpuTab: Number(cpu.tab.toFixed(2)),
      cpuGpu: Number(cpu.gpu.toFixed(2)),
      cpuBrowser: Number(cpu.browser.toFixed(2))
    };
  }

  const abTable = [];
  abTable.push(await runScenario('baseline_all_on', { polling: true, useCss: true, zoom: 0.67, resizeView: true, animateLoop: true }));
  abTable.push(await runScenario('a_polling_off', { polling: false, useCss: true, zoom: 0.67, resizeView: true, animateLoop: true }));
  abTable.push(await runScenario('b_css_off', { polling: true, useCss: false, zoom: 0.67, resizeView: true, animateLoop: true }));
  abTable.push(await runScenario('c_zoom_1_0', { polling: true, useCss: true, zoom: 1.0, resizeView: true, animateLoop: true }));
  abTable.push(await runScenario('d_fixed_view_size', { polling: true, useCss: true, zoom: 0.67, resizeView: false, animateLoop: true }));
  abTable.push(await runScenario('e_anim_loop_idle', { polling: true, useCss: true, zoom: 0.67, resizeView: false, animateLoop: false }));

  // Sample idle visible CPU vs hidden CPU
  win.setBounds({ x: 100, y: 40, width: PILL_WIDTH, height: COLLAPSED_HEIGHT });
  view.setBounds({ x: 0, y: 0, width: PILL_WIDTH, height: COLLAPSED_HEIGHT });
  const cpuVisibleIdle = await sampleCpuOver(800);
  win.hide();
  const cpuHidden = await sampleCpuOver(800);

  const report = {
    timestamp: new Date().toISOString(),
    displayFrequency: display.displayFrequency,
    scaleFactor: display.scaleFactor,
    abTable,
    cpuVisibleIdle,
    cpuHidden
  };

  fs.writeFileSync(path.join(__dirname, 'm0-ab-report.json'), JSON.stringify(report, null, 2), 'utf8');
  console.log('M0 A/B baseline written to tools/m0-ab-report.json');
  win.destroy();
  app.quit();
});
