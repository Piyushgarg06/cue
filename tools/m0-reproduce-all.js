const electron = require('electron');
const { app, BrowserWindow, WebContentsView, screen } = electron;
const path = require('path');
const fs = require('fs');

if (process.env.CUE_DEBUG !== '1') process.exit(1);

// Isolate M0 probe userData so we don't collide with any active Cue instance,
// while separately testing cache lock / startup errors in a clean temp profile.
const tempUserData = path.join(app.getPath('temp'), 'cue-m0-repro-' + Date.now());
app.setName('CueM0Repro');
app.setPath('userData', tempUserData);

const {
  PILL_WIDTH,
  COLLAPSED_HEIGHT,
  MIN_PANEL_HEIGHT,
  MAX_PANEL_HEIGHT,
  QUERY_PEEK,
  BOTTOM_PADDING,
  LIMIT_MARGIN,
  GROW_DURATION_MS,
  RETRACT_DURATION_MS,
  GLIDE_DURATION_MS,
  CURSOR_OFFSET
} = require('../src/constants');
const { computePosition, computeHeightLimit, getPreExtensionPosition } = require('../src/position');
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

app.whenReady().then(async () => {
  const cursor = screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(cursor);
  const refreshHz = display.displayFrequency || 60;

  // Build a realistic Gemini-like streaming page (same custom elements + gemini.css)
  // so we can deterministically reproduce Item 1 (slow-start + multi-chunk streaming),
  // Item 2 (A/B CSS/polling/resize CPU & timing), and Item 3 (frame intervals & bounds series).
  const cssText = fs.readFileSync(path.join(__dirname, '..', 'providers', 'gemini.css'), 'utf8');
  const collapsedCssText = fs.readFileSync(path.join(__dirname, '..', 'providers', 'gemini-collapsed.css'), 'utf8');

  const win = new BrowserWindow({
    width: PILL_WIDTH,
    height: COLLAPSED_HEIGHT,
    x: 120,
    y: 80,
    useContentSize: true,
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: false,
    skipTaskbar: true,
    focusable: true,
    show: false,
    backgroundColor: '#00000000',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true
    }
  });
  win.setAlwaysOnTop(true, 'screen-saver');

  const providerView = new WebContentsView({
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true
    }
  });
  providerView.setBackgroundColor('#131314');
  win.contentView.addChildView(providerView);
  providerView.setBounds({ x: 0, y: 0, width: PILL_WIDTH, height: COLLAPSED_HEIGHT });

  const web = providerView.webContents;
  let collapsedCssKey = null;
  const mockWm = {
    win,
    providerView,
    getIsFallbackMode: () => false,
    updateViewBounds(w, h) {
      providerView.setBounds({ x: 0, y: 0, width: w, height: h });
      try { web.setZoomFactor(0.67); } catch {}
    },
    async setCollapsedCssState(isCollapsed) {
      if (isCollapsed) {
        if (!collapsedCssKey) collapsedCssKey = await web.insertCSS(collapsedCssText);
      } else {
        if (collapsedCssKey) {
          await web.removeInsertedCSS(collapsedCssKey);
          collapsedCssKey = null;
        }
      }
    }
  };
  follower.setWindowManager(mockWm);

  const mockHtml = `<!DOCTYPE html><html><head><style>
    body { margin: 0; background: #131314; color: #e3e3e3; font-family: sans-serif; }
    chat-window { display: block; width: 100%; height: 100%; }
    infinite-scroller { display: block; }
    .conversation-container { display: block; }
    input-container { display: block; }
    .text-input-field { display: flex; }
    rich-textarea { display: block; }
  </style></head><body>
    <chat-app><main><chat-window>
      <chat-window-content>
        <div class="chat-history-scroll-container">
          <infinite-scroller class="chat-history">
            <div class="conversation-container" id="conv">
              <user-query class="user-query">Explain quantum computing in detail with examples</user-query>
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
  await web.insertCSS(cssText);

  // Helper to capture win.setBounds calls
  const origSetBounds = win.setBounds.bind(win);
  let capturedFrames = [];
  let captureStart = 0;
  let lastFrameAt = 0;
  win.setBounds = (b) => {
    const now = performance.now();
    if (captureStart > 0) {
      capturedFrames.push({
        tMs: Number((now - captureStart).toFixed(2)),
        dtMs: lastFrameAt > 0 ? Number((now - lastFrameAt).toFixed(2)) : 0,
        x: b.x,
        y: b.y,
        width: b.width,
        height: b.height
      });
      lastFrameAt = now;
    }
    return origSetBounds(b);
  };

  // --- 1. Baseline Open (Appear) Animation ---
  capturedFrames = [];
  captureStart = performance.now();
  lastFrameAt = 0;
  follower.setMode({ mode: 'following', expanded: false });
  await new Promise(resolve => {
    follower.startAppearAnimation(() => setTimeout(resolve, 40));
  });
  const appearFrames = [...capturedFrames];

  // --- 2. Baseline Follow (cursor tracking idle + moving) ---
  capturedFrames = [];
  captureStart = performance.now();
  lastFrameAt = 0;
  const followStart = performance.now();
  await new Promise(resolve => setTimeout(resolve, 600));
  const followFrames = [...capturedFrames];
  const cpuFollowing = web.getProcessMetrics ? null : app.getAppMetrics().map(m => ({ type: m.type, cpu: m.cpu.percentCPUUsage }));

  // --- 3. Reproduce Item 1: Live slow-start (6s pause before first chunk, then long response) ---
  win.setBounds({ x: 120, y: 20, width: PILL_WIDTH, height: COLLAPSED_HEIGHT });
  follower.setMode({ mode: 'engaged', expanded: false });
  follower.resetFitHeight();
  capturedFrames = [];
  captureStart = performance.now();
  lastFrameAt = 0;

  const liveHeightSeries = [];
  follower.startFitExtension();

  const pollTrace = setInterval(() => {
    const b = win.getBounds();
    liveHeightSeries.push({
      tMs: Math.round(performance.now() - captureStart),
      windowHeight: b.height,
      fitTargetHeight: follower.getFitHeight()
    });
  }, 250);

  // Wait 5500ms (simulating Gemini thinking >5s pause -> triggers HEIGHT_IDLE_TIMEOUT_MS=5000 bug!)
  await new Promise(r => setTimeout(r, 5600));
  // Now inject long response (40 paragraphs) into #resp!
  await web.executeJavaScript(`
    (() => {
      const r = document.getElementById('resp');
      for (let i = 0; i < 40; i++) {
        const p = document.createElement('p');
        p.textContent = 'Paragraph ' + i + ': Quantum computing uses qubits, superposition, and entanglement to solve complex problems efficiently.';
        r.appendChild(p);
      }
    })()
  `);
  await new Promise(r => setTimeout(r, 1200));
  clearInterval(pollTrace);

  const liveFinalHeight = win.getBounds().height;
  const extendFrames = [...capturedFrames];

  // Now simulate Close + Reopen path on the same DOM to measure expected height!
  follower.startCloseAnimation();
  await new Promise(r => setTimeout(r, 600));
  const closeFrames = [...capturedFrames.slice(extendFrames.length)];

  // Check what reopen produces
  const domMetricsAtReopen = await web.executeJavaScript(`
    (() => {
      const scroller = document.querySelector('infinite-scroller, .chat-history');
      const conv = document.querySelector('.conversation-container');
      return {
        scrollerScrollH: scroller ? scroller.scrollHeight : null,
        scrollerClientH: scroller ? scroller.clientHeight : null,
        convScrollH: conv ? conv.scrollHeight : null,
        convRectH: conv ? Math.round(conv.getBoundingClientRect().height) : null
      };
    })()
  `);

  const limit = computeHeightLimit({
    windowTop: 20,
    workArea: display.workArea,
    maxPanelHeight: MAX_PANEL_HEIGHT,
    margin: LIMIT_MARGIN
  });

  // Also test genuine fast streaming (no 5.6s pause) to check Candidate #2 (absolute .conversation-container inside infinite-scroller)
  win.setBounds({ x: 120, y: 20, width: PILL_WIDTH, height: COLLAPSED_HEIGHT });
  await web.executeJavaScript(`document.getElementById('resp').innerHTML = '';`);
  follower.resetFitHeight();
  follower.setMode({ mode: 'engaged', expanded: false });
  follower.startFitExtension();
  await new Promise(r => setTimeout(r, 300));
  for (let chunk = 0; chunk < 10; chunk++) {
    await web.executeJavaScript(`
      (() => {
        const r = document.getElementById('resp');
        for (let i = 0; i < 4; i++) {
          const p = document.createElement('p');
          p.textContent = 'Streaming line ' + (${chunk} * 4 + i) + ' showing live growth behavior inside Gemini.';
          r.appendChild(p);
        }
      })()
    `);
    await new Promise(r => setTimeout(r, 180));
  }
  await new Promise(r => setTimeout(r, 500));
  const fastStreamFinalHeight = win.getBounds().height;
  const fastStreamDom = await web.executeJavaScript(`
    (() => {
      const scroller = document.querySelector('infinite-scroller');
      const conv = document.querySelector('.conversation-container');
      return {
        scrollerScrollH: scroller ? scroller.scrollHeight : null,
        scrollerClientH: scroller ? scroller.clientHeight : null,
        convScrollH: conv ? conv.scrollHeight : null,
        convRectH: conv ? Math.round(conv.getBoundingClientRect().height) : null
      };
    })()
  `);

  // --- 4. Idle & Hidden CPU ---
  follower.cancelAnimationAndSnap('hidden');
  await new Promise(r => setTimeout(r, 400));
  const hiddenTimerRunning = follower.isTimerRunning();
  const cpuHidden = app.getAppMetrics().map(m => ({ type: m.type, cpu: m.cpu.percentCPUUsage }));

  const appearDts = appearFrames.map(f => f.dtMs).filter(x => x > 0);
  const extendDts = extendFrames.map(f => f.dtMs).filter(x => x > 0);
  const closeDts = closeFrames.map(f => f.dtMs).filter(x => x > 0);

  const report = {
    timestamp: new Date().toISOString(),
    environment: {
      electron: process.versions.electron,
      displayFrequency: refreshHz,
      scaleFactor: display.scaleFactor,
      workArea: display.workArea,
      computedLimitFromY20: limit
    },
    item1Reproduction: {
      slowStartPause5_6s: {
        liveFinalHeight,
        fitTargetHeight: follower.getFitHeight(),
        stalledDueTo5sTimeout: liveFinalHeight < limit,
        series: liveHeightSeries
      },
      fastStreamWithGeminiCss: {
        fastStreamFinalHeight,
        dom: fastStreamDom,
        domAtReopen: domMetricsAtReopen
      }
    },
    item3Baseline: {
      appearStats: statsFromIntervals(appearDts, refreshHz),
      extendStats: statsFromIntervals(extendDts, refreshHz),
      closeStats: statsFromIntervals(closeDts, refreshHz),
      sampleAppearBounds: appearFrames.slice(0, 6).concat(appearFrames.slice(-2)),
      sampleCloseBounds: closeFrames.slice(0, 6).concat(closeFrames.slice(-4)),
      hiddenTimerRunning,
      cpuFollowing,
      cpuHidden
    }
  };

  fs.writeFileSync(path.join(__dirname, 'm0-repro-report.json'), JSON.stringify(report, null, 2), 'utf8');
  console.log('M0 full repro written to tools/m0-repro-report.json');
  follower.cancelAnimationAndSnap('hidden');
  win.destroy();
  app.quit();
});
