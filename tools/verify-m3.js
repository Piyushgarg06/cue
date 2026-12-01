const { app, BrowserWindow, WebContentsView, screen } = require('electron');
const path = require('path');
const fs = require('fs');

if (process.env.CUE_DEBUG !== '1') process.exit(1);

const verifyDir = path.join(app.getPath('appData'), 'CueVerifyM3');
if (!fs.existsSync(verifyDir)) fs.mkdirSync(verifyDir, { recursive: true });
app.setName('CueVerifyM3');
app.setPath('userData', verifyDir);

const {
  PILL_WIDTH,
  COLLAPSED_HEIGHT,
  GROW_DURATION_MS,
  RETRACT_DURATION_MS,
  GLIDE_DURATION_MS
} = require('../src/constants');
const follower = require('../src/follower');

function statsFromIntervals(arr, refreshHz) {
  if (!arr.length) return { count: 0 };
  const s = [...arr].sort((a, b) => a - b);
  const frameMs = 1000 / refreshHz;
  return {
    count: s.length,
    p50: Number(s[Math.floor(s.length * 0.50)].toFixed(2)),
    p95: Number(s[Math.floor(s.length * 0.95)].toFixed(2)),
    p99: Number(s[Math.floor(s.length * 0.99)].toFixed(2)),
    min: Number(s[0].toFixed(2)),
    max: Number(s[s.length - 1].toFixed(2)),
    above1_5Frames_Display: s.filter(v => v > frameMs * 1.5).length,
    above1_5Frames_60Hz: s.filter(v => v > (1000 / 60) * 1.5).length
  };
}

async function sampleCpuOver(ms) {
  app.getAppMetrics();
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
  const collapsedCssText = fs.readFileSync(path.join(__dirname, '..', 'providers', 'gemini-collapsed.css'), 'utf8');
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const refreshHz = display.displayFrequency || 60;

  const win = new BrowserWindow({
    width: PILL_WIDTH,
    height: COLLAPSED_HEIGHT,
    x: 120,
    y: 40,
    useContentSize: true,
    show: false,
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

  const origSetBounds = win.setBounds.bind(win);
  let captured = [];
  let firstFrameTime = 0;
  let lastFrameAt = 0;
  win.setBounds = (b) => {
    const now = performance.now();
    if (firstFrameTime === 0) firstFrameTime = now;
    captured.push({
      tMs: Number((now - firstFrameTime).toFixed(2)),
      dtMs: lastFrameAt > 0 ? Number((now - lastFrameAt).toFixed(2)) : 0,
      x: b.x,
      y: b.y,
      width: b.width,
      height: b.height
    });
    lastFrameAt = now;
    return origSetBounds(b);
  };

  // 1. Appear animation
  captured = [];
  firstFrameTime = 0;
  lastFrameAt = 0;
  follower.resetFitHeight();
  follower.setMode({ mode: 'hidden', expanded: false });
  await new Promise(r => follower.startAppearAnimation(() => setTimeout(r, 30)));
  const appearFrames = [...captured];

  // 2. Visible & idle following CPU + 90Hz scheduler check
  const cpuVisibleIdle = await sampleCpuOver(1000);
  const timerSamples = [];
  await new Promise((resolve) => {
    let prev = performance.now();
    let count = 0;
    const frameMs = 1000 / refreshHz;
    let deadline = prev + frameMs;
    function step() {
      const now = performance.now();
      timerSamples.push(now - prev);
      prev = now;
      count++;
      if (count >= 70) { resolve(); return; }
      deadline += frameMs;
      if (deadline <= now) deadline = now + frameMs;
      setTimeout(step, Math.max(0, Math.round(deadline - now)));
    }
    setTimeout(step, Math.round(frameMs));
  });

  // 3. Extend during streaming + CPU while extending
  win.setBounds({ x: 120, y: 40, width: PILL_WIDTH, height: COLLAPSED_HEIGHT });
  follower.resetFitHeight();
  follower.setMode({ mode: 'engaged', expanded: false });
  captured = [];
  firstFrameTime = 0;
  lastFrameAt = 0;
  app.getAppMetrics();
  follower.startFitExtension();

  for (let i = 0; i < 30; i++) {
    await web.executeJavaScript(`(() => {
      const r = document.getElementById('resp');
      const p = document.createElement('p');
      p.textContent = 'Streamed chunk ${i}: measuring smooth time-based height extension and CPU usage.';
      r.appendChild(p);
    })()`, true);
    await new Promise(r => setTimeout(r, 50));
  }
  await new Promise(r => setTimeout(r, 400));
  const extendMetrics = app.getAppMetrics();
  const cpuStreaming = { total: 0, browser: 0, gpu: 0, tab: 0 };
  for (const m of extendMetrics) {
    const v = m.cpu ? m.cpu.percentCPUUsage : 0;
    cpuStreaming.total += v;
    if (m.type === 'Browser') cpuStreaming.browser += v;
    else if (m.type === 'GPU') cpuStreaming.gpu += v;
    else if (m.type === 'Tab') cpuStreaming.tab += v;
  }
  for (const k of Object.keys(cpuStreaming)) cpuStreaming[k] = Number(cpuStreaming[k].toFixed(2));
  const extendFrames = [...captured];

  // 4. Close animation (retract + shrink glide)
  captured = [];
  firstFrameTime = 0;
  lastFrameAt = 0;
  await new Promise(r => follower.startCloseAnimation(() => setTimeout(r, 40)));
  const closeFrames = [...captured];

  // 5. Hidden timers & CPU
  const hiddenTimerRunning = follower.isTimerRunning();
  const hiddenPollActive = follower.getHeightPollMetrics().active;
  const cpuHidden = await sampleCpuOver(1000);

  // Normalized-t bounds comparison against reference curve (1 - (1 - t)^3.2 and ease-in-out)
  function easeOutCubic(t) { return 1 - Math.pow(1 - t, 3.2); }
  function easeInOutCubic(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }

  const appearStartW = appearFrames[0]?.width || COLLAPSED_HEIGHT;
  // Appear frame[0] runs at first tick (~11ms after startTime), so match relative to actual animation clock offset
  const initT = Math.min(1, Math.pow(1 - Math.pow(1 - (appearStartW - COLLAPSED_HEIGHT) / (PILL_WIDTH - COLLAPSED_HEIGHT), 1), 1 / 3.2));
  // Compute implied elapsed offset at frame 0 from appearStartW:
  // appearStartW = round(70 + 370 * (1 - (1 - t0)^3.2)) -> 1 - t0 = (1 - (appearStartW - 70)/370)^(1/3.2)
  const ratio0 = Math.max(0, Math.min(1, (appearStartW - COLLAPSED_HEIGHT) / (PILL_WIDTH - COLLAPSED_HEIGHT)));
  const t0OffsetMs = (1 - Math.pow(1 - ratio0, 1 / 3.2)) * GROW_DURATION_MS;

  const appearComparisons = [0.25, 0.5, 0.75, 1.0].map(tNorm => {
    const targetTime = tNorm * GROW_DURATION_MS - t0OffsetMs;
    let closest = appearFrames[0];
    let minDiff = Infinity;
    for (const f of appearFrames) {
      const d = Math.abs(f.tMs - targetTime);
      if (d < minDiff) { minDiff = d; closest = f; }
    }
    const actualT = Math.min(1, (closest.tMs + t0OffsetMs) / GROW_DURATION_MS);
    const expectedW = Math.round(COLLAPSED_HEIGHT + (PILL_WIDTH - COLLAPSED_HEIGHT) * easeOutCubic(actualT));
    return {
      phase: 'appear',
      tNorm,
      measuredW: closest.width,
      expectedW,
      diffPx: Math.abs(closest.width - expectedW)
    };
  });

  // Also compare close_retract (Phase 1) frames against actual startH before close began
  const retractFrames = closeFrames.filter(f => f.width === PILL_WIDTH && f.height > COLLAPSED_HEIGHT);
  const retractStartH = extendFrames.length ? extendFrames[extendFrames.length - 1].height : 720;
  const r0Ratio = retractFrames.length ? Math.max(0, Math.min(1, (retractStartH - retractFrames[0].height) / (retractStartH - COLLAPSED_HEIGHT))) : 0;
  // Approximate t0 offset from inverse ease-in-out
  const r0Ms = (r0Ratio < 0.5 ? Math.cbrt(r0Ratio / 4) : 1 - Math.cbrt((1 - r0Ratio) / 4)) * RETRACT_DURATION_MS;
  const retractComparisons = [0.25, 0.5, 0.75, 1.0].map(tNorm => {
    const targetTime = tNorm * RETRACT_DURATION_MS - r0Ms;
    const pool = closeFrames.filter(f => f.width === PILL_WIDTH);
    let closest = pool[0];
    let minDiff = Infinity;
    for (const f of pool) {
      const d = Math.abs(f.tMs - targetTime);
      if (d < minDiff) { minDiff = d; closest = f; }
    }
    const approxT = Math.min(1, (closest.tMs + r0Ms) / RETRACT_DURATION_MS);
    const expectedH = Math.round(retractStartH - (retractStartH - COLLAPSED_HEIGHT) * easeInOutCubic(approxT));
    return {
      phase: 'close_retract',
      tNorm,
      measuredH: closest.height,
      expectedH,
      diffPx: Math.abs(closest.height - expectedH)
    };
  });

  const appearDts = appearFrames.map(f => f.dtMs).filter(x => x > 0);
  const extendDts = extendFrames.map(f => f.dtMs).filter(x => x > 0);
  const closeDts = closeFrames.map(f => f.dtMs).filter(x => x > 0);

  const report = {
    environment: {
      electron: process.versions.electron,
      displayFrequency: refreshHz,
      scaleFactor: display.scaleFactor
    },
    frameStats: {
      schedulerWhileActive: statsFromIntervals(timerSamples, refreshHz),
      appear: statsFromIntervals(appearDts, refreshHz),
      extend: statsFromIntervals(extendDts, refreshHz),
      close: statsFromIntervals(closeDts, refreshHz)
    },
    boundsComparison: [...appearComparisons, ...retractComparisons],
    cpu: {
      visibleIdleFollowing: cpuVisibleIdle,
      extendingStreaming: cpuStreaming,
      hidden: cpuHidden
    },
    hiddenChecks: {
      hiddenTimerRunning,
      hiddenPollActive
    }
  };

  fs.writeFileSync(path.join(__dirname, 'verify-m3.json'), JSON.stringify(report, null, 2), 'utf8');
  console.log('Updated M3 verification written to tools/verify-m3.json');
  follower.cancelAnimationAndSnap('hidden');
  win.destroy();
  app.quit();
});
