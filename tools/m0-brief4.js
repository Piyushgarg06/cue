const electron = require('electron');
const { app, BrowserWindow, WebContentsView, screen } = electron;
const path = require('path');
const fs = require('fs');

if (process.env.CUE_DEBUG !== '1') process.exit(1);

// Use an isolated userData directory if Cue is already running so we don't collide with user's active instance,
// while also reporting display metrics, baseline animations, and Gemini page behavior.
const tempUserData = path.join(app.getPath('temp'), 'cue-m0-probe');
app.setName('CueM0Probe');
app.setPath('userData', tempUserData);

app.whenReady().then(async () => {
  const {
    PILL_WIDTH,
    COLLAPSED_HEIGHT,
    PANEL_WIDTH,
    PANEL_HEIGHT,
    MAX_PANEL_HEIGHT,
    MIN_PANEL_HEIGHT,
    QUERY_PEEK,
    BOTTOM_PADDING,
    LIMIT_MARGIN,
    GROW_DURATION_MS,
    RETRACT_DURATION_MS,
    GLIDE_DURATION_MS,
    POLL_INTERVAL_MS
  } = { ...require('../src/constants'), POLL_INTERVAL_MS: 12 };
  const { computePosition, computeHeightLimit, getPreExtensionPosition } = require('../src/position');

  const cursor = screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(cursor);

  // Measure real Windows timer resolution / setInterval(12) jitter
  const intervalSamples = [];
  await new Promise((resolve) => {
    let last = performance.now();
    let count = 0;
    const t = setInterval(() => {
      const now = performance.now();
      intervalSamples.push(now - last);
      last = now;
      count++;
      if (count >= 80) {
        clearInterval(t);
        resolve();
      }
    }, 12);
  });
  const sorted = [...intervalSamples].sort((a, b) => a - b);
  const frameStats = {
    requestedIntervalMs: 12,
    samples: sorted.length,
    p50: Number(sorted[Math.floor(sorted.length * 0.50)].toFixed(2)),
    p95: Number(sorted[Math.floor(sorted.length * 0.95)].toFixed(2)),
    p99: Number(sorted[Math.floor(sorted.length * 0.99)].toFixed(2)),
    min: Number(sorted[0].toFixed(2)),
    max: Number(sorted[sorted.length - 1].toFixed(2)),
    above1_5Frames_60Hz: sorted.filter(x => x > (1000 / 60) * 1.5).length,
    above1_5Frames_Display: sorted.filter(x => x > (1000 / (display.displayFrequency || 60)) * 1.5).length
  };

  // Measure Gemini page load time + DOM element scrollHeight behavior at 440x190 vs 440x560
  const win = new BrowserWindow({
    width: PILL_WIDTH,
    height: COLLAPSED_HEIGHT,
    useContentSize: true,
    show: false,
    frame: false,
    transparent: true,
    webPreferences: {
      sandbox: true,
      contextIsolation: true
    }
  });

  const view = new WebContentsView({
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true
    }
  });
  win.contentView.addChildView(view);
  view.setBounds({ x: 0, y: 0, width: PILL_WIDTH, height: COLLAPSED_HEIGHT });

  const web = view.webContents;
  const loadStart = performance.now();
  await web.loadURL('https://gemini.google.com/app');
  const firstLoadMs = Math.round(performance.now() - loadStart);
  web.setZoomFactor(0.67);
  await web.insertCSS(fs.readFileSync(path.join(__dirname, '..', 'providers', 'gemini.css'), 'utf8'));

  // Measure reload (cached)
  const reloadStart = performance.now();
  await web.reload();
  const secondLoadMs = Math.round(performance.now() - reloadStart);
  web.setZoomFactor(0.67);
  await web.insertCSS(fs.readFileSync(path.join(__dirname, '..', 'providers', 'gemini.css'), 'utf8'));

  await new Promise(r => setTimeout(r, 1500));

  // Inspect Gemini DOM container candidates for scrollHeight vs clientHeight!
  const domScrollCandidates = await web.executeJavaScript(`
    (() => {
      const selectors = [
        'infinite-scroller',
        '.chat-history',
        '.conversation-container',
        'chat-window',
        'chat-window-content',
        '.chat-history-scroll-container',
        'main'
      ];
      return selectors.map(sel => {
        const el = document.querySelector(sel);
        if (!el) return { sel, found: false };
        const cs = window.getComputedStyle(el);
        const childrenHeight = Array.from(el.children).reduce((sum, c) => sum + c.getBoundingClientRect().height, 0);
        return {
          sel,
          found: true,
          tag: el.tagName,
          clientHeight: el.clientHeight,
          scrollHeight: el.scrollHeight,
          offsetHeight: el.offsetHeight,
          childrenHeight: Math.round(childrenHeight),
          overflowY: cs.overflowY,
          position: cs.position,
          heightCss: cs.height
        };
      });
    })()
  `, true);

  // Measure app CPU metrics baseline
  const appMetrics = app.getAppMetrics().map(m => ({
    type: m.type,
    cpuPercent: m.cpu ? Number(m.cpu.percentCPUUsage.toFixed(2)) : null
  }));

  // Sample CSS vs non-CSS & window resize cost using performance metrics
  const output = {
    timestamp: new Date().toISOString(),
    environment: {
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      displayFrequency: display.displayFrequency,
      scaleFactor: display.scaleFactor,
      workArea: display.workArea
    },
    baselineTimers: frameStats,
    loadTimesMs: {
      firstLoadMs,
      secondLoadMs
    },
    domScrollCandidates,
    appMetrics
  };

  fs.writeFileSync(path.join(__dirname, 'm0-brief4-baseline.json'), JSON.stringify(output, null, 2), 'utf8');
  console.log('M0 baseline written to tools/m0-brief4-baseline.json');
  win.destroy();
  app.quit();
});
