const { app, BrowserWindow, WebContentsView, screen } = require('electron');
const path = require('path');
const fs = require('fs');

if (process.env.CUE_DEBUG !== '1') process.exit(1);

app.setName('CueVerifyM1');
app.setPath('userData', path.join(process.env.LOCALAPPDATA || app.getPath('appData'), 'CueVerifyM1'));

const {
  PILL_WIDTH,
  COLLAPSED_HEIGHT,
  MAX_PANEL_HEIGHT,
  LIMIT_MARGIN,
  MAX_SCREEN_HEIGHT_RATIO
} = require('../src/constants');
const { computeHeightLimit } = require('../src/position');
const follower = require('../src/follower');

app.whenReady().then(async () => {
  const cssText = fs.readFileSync(path.join(__dirname, '..', 'providers', 'gemini.css'), 'utf8');
  const collapsedCssText = fs.readFileSync(path.join(__dirname, '..', 'providers', 'gemini-collapsed.css'), 'utf8');
  const display = screen.getPrimaryDisplay();

  const win = new BrowserWindow({
    width: PILL_WIDTH,
    height: COLLAPSED_HEIGHT,
    x: 100,
    y: 20,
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
  let lastCollapsed = null;
  const mockWm = {
    win,
    providerView: view,
    getIsFallbackMode: () => false,
    updateViewBounds(w, h, explicitCollapsed) {
      view.setBounds({ x: 0, y: 0, width: Math.round(w), height: Math.round(h) });
      try { web.setZoomFactor(0.67); } catch {}
      const isCol = typeof explicitCollapsed === 'boolean' ? explicitCollapsed : h <= COLLAPSED_HEIGHT;
      if (lastCollapsed !== isCol) {
        lastCollapsed = isCol;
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

  // Exact Gemini DOM structure: hidden mat-sidenav infinite-scroller FIRST, then chat-window infinite-scroller.chat-history!
  const geminiDomHtml = `<!DOCTYPE html><html><head><style>
    body { margin: 0; background: #131314; color: #e3e3e3; font-family: sans-serif; }
    p { margin: 0 0 12px 0; line-height: 1.5; }
  </style></head><body>
    <chat-app><main>
      <mat-sidenav><div class="overflow-container"><infinite-scroller class="lr26-theme"></infinite-scroller></div></mat-sidenav>
      <chat-window>
        <div class="chat-history-scroll-container">
          <infinite-scroller class="chat-history">
            <div class="conversation-container" id="conv1"></div>
          </infinite-scroller>
        </div>
        <input-container><input-area-v2><div class="input-area"><div class="text-input-field">
          <rich-textarea><div contenteditable="true" class="ql-editor"></div></rich-textarea>
        </div></div></input-area-v2></input-container>
      </chat-window>
    </main></chat-app>
  </body></html>`;

  await web.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(geminiDomHtml));
  web.setZoomFactor(0.67);
  await web.insertCSS(cssText);

  const limit = computeHeightLimit({ windowTop: 20, workArea: display.workArea, maxPanelHeight: MAX_PANEL_HEIGHT, margin: LIMIT_MARGIN, maxScreenRatio: MAX_SCREEN_HEIGHT_RATIO });

  // Test A: Long streaming answer on first run
  win.setBounds({ x: 100, y: 20, width: PILL_WIDTH, height: COLLAPSED_HEIGHT });
  follower.resetFitHeight();
  follower.setMode({ mode: 'engaged', expanded: false });
  const longSeries = [];
  const tStartA = performance.now();
  follower.startFitExtension();
  await web.executeJavaScript(`document.getElementById('conv1').innerHTML = '<user-query>Long question</user-query><model-response><div id="r1"></div></model-response>';`);

  for (let c = 0; c < 18; c++) {
    await web.executeJavaScript(`(() => {
      const r = document.getElementById('r1');
      for (let i = 0; i < 3; i++) {
        const p = document.createElement('p');
        p.textContent = 'Chunk ${c}.' + i + ': Comprehensive streaming response line testing dynamic growth until display limit.';
        r.appendChild(p);
      }
    })()`);
    await new Promise(r => setTimeout(r, 140));
    longSeries.push({ tMs: Math.round(performance.now() - tStartA), height: win.getBounds().height });
  }
  await new Promise(r => setTimeout(r, 400));
  const longFinalHeight = win.getBounds().height;
  const pollStateAtLimit = follower.getHeightPollMetrics();

  // Test B: Medium answer + Follow-up + Close & Reopen equality check
  win.setBounds({ x: 100, y: 20, width: PILL_WIDTH, height: COLLAPSED_HEIGHT });
  follower.resetFitHeight();
  follower.setMode({ mode: 'engaged', expanded: false });
  await web.executeJavaScript(`document.getElementById('conv1').innerHTML = '<user-query>Medium q</user-query><model-response><div id="r1"><p>Line 1</p><p>Line 2</p><p>Line 3</p><p>Line 4</p><p>Line 5</p></div></model-response>';`);
  follower.startFitExtension();
  await new Promise(r => setTimeout(r, 700));
  const mediumLiveHeight = win.getBounds().height;

  // Close & reopen check directly on medium answer
  follower.cancelAnimationAndSnap('hidden');
  follower.setMode({ mode: 'hidden', expanded: true });
  await new Promise(resolve => follower.startAppearAnimation(() => setTimeout(resolve, 400)));
  const mediumReopenHeight = win.getBounds().height;

  // Measure slow polling rate cleanly past the 2000ms fast window
  await new Promise(r => setTimeout(r, 2600));
  const tSlowStart = Date.now();
  await new Promise(r => setTimeout(r, 3000));
  const stamps = follower.getHeightPollMetrics().timestamps.filter(t => t >= tSlowStart);
  const slowCallsPerSec = Number((stamps.length / 3.0).toFixed(2));

  // Follow-up prompt in same chat
  await web.executeJavaScript(`(() => {
    const conv = document.getElementById('conv1');
    const q2 = document.createElement('user-query');
    q2.textContent = 'Follow up';
    const r2 = document.createElement('model-response');
    for (let i = 0; i < 8; i++) {
      const p = document.createElement('p');
      p.textContent = 'Follow-up answer paragraph ' + i;
      r2.appendChild(p);
    }
    conv.appendChild(q2);
    conv.appendChild(r2);
  })()`);
  follower.startFitExtension(); // simulated follow-up Enter
  await new Promise(r => setTimeout(r, 700));
  const followUpHeight = win.getBounds().height;

  // Close & Reopen equality check
  follower.cancelAnimationAndSnap('hidden');
  follower.setMode({ mode: 'hidden', expanded: true });
  await new Promise(resolve => follower.startAppearAnimation(() => setTimeout(resolve, 400)));
  const reopenHeight = win.getBounds().height;

  // Test C: Slow start (10.5 second pause before response arrives!)
  win.setBounds({ x: 100, y: 20, width: PILL_WIDTH, height: COLLAPSED_HEIGHT });
  follower.resetFitHeight();
  follower.setMode({ mode: 'engaged', expanded: false });
  await web.executeJavaScript(`document.getElementById('conv1').innerHTML = '<user-query>Slow model query</user-query>';`);
  follower.startFitExtension();
  await new Promise(r => setTimeout(r, 10500));
  const heightBeforeChunk = win.getBounds().height;
  await web.executeJavaScript(`(() => {
    const conv = document.getElementById('conv1');
    const r = document.createElement('model-response');
    for (let i = 0; i < 16; i++) {
      const p = document.createElement('p');
      p.textContent = 'Delayed chunk after 10.5s pause line ' + i;
      r.appendChild(p);
    }
    conv.appendChild(r);
  })()`);
  await new Promise(r => setTimeout(r, 1200));
  const heightAfterSlowStart = win.getBounds().height;

  const report = {
    limit,
    testA_longStream: {
      longFinalHeight,
      reachedLimit: longFinalHeight === limit,
      pollStoppedAtLimit: pollStateAtLimit.active === false,
      series: longSeries
    },
    testB_mediumFollowUpReopen: {
      mediumLiveHeight,
      mediumReopenHeight,
      diffMediumVsReopenPx: Math.abs(mediumLiveHeight - mediumReopenHeight),
      followUpHeight,
      reopenHeight,
      diffFollowUpVsReopenPx: Math.abs(followUpHeight - reopenHeight),
      slowCallsPerSecWhileIdleBelowLimit: slowCallsPerSec
    },
    testC_slowStart10_5s: {
      heightBeforeChunk,
      heightAfterSlowStart,
      grewAfter10_5sPause: heightAfterSlowStart > heightBeforeChunk
    }
  };

  fs.writeFileSync(path.join(__dirname, 'verify-m1.json'), JSON.stringify(report, null, 2), 'utf8');
  console.log('M1 verification written to tools/verify-m1.json');
  follower.cancelAnimationAndSnap('hidden');
  win.destroy();
  app.quit();
});
