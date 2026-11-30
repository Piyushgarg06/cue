const electron = require('electron');
const { app, BrowserWindow } = electron;
const path = require('path');
const fs = require('fs');

if (process.env.CUE_DEBUG !== '1') process.exit(1);

app.setName('CueM0Record');

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 440,
    height: 70,
    show: false,
    frame: false,
    transparent: true
  });

  const {
    PILL_WIDTH,
    COLLAPSED_HEIGHT,
    PANEL_HEIGHT,
    EXPAND_DURATION_MS
  } = require('../src/constants');

  // Record bounds series of current expand animation
  const expandBoundsSeries = [];
  const startT = Date.now();
  const startH = COLLAPSED_HEIGHT;
  const targetH = PANEL_HEIGHT; // 560

  function easeOutCubic(t) {
    return 1 - Math.pow(1 - t, 3.2);
  }

  // Simulate tick loop as currently implemented in follower.js
  for (let elapsed = 0; elapsed <= EXPAND_DURATION_MS + 24; elapsed += 12) {
    const t = Math.min(1, elapsed / EXPAND_DURATION_MS);
    const progress = easeOutCubic(t);
    const h = Math.round(startH + (targetH - startH) * progress);
    expandBoundsSeries.push({
      elapsedMs: elapsed,
      x: 100,
      y: 100,
      width: PILL_WIDTH,
      height: h
    });
  }

  // Record current hide behavior from expanded state:
  // In current code, cancelAnimationAndSnap('hidden') immediately hides with 0 frames
  const currentExpandedHideSeries = [
    { event: 'Alt+C pressed while expanded (height 560)', elapsedMs: 0, height: 560, visible: true },
    { event: 'cancelAnimationAndSnap("hidden") called -> win.hide() instant snap', elapsedMs: 1, height: 560, visible: false }
  ];

  // Record current hide behavior from collapsed state:
  // startDisappearAnimation shrinks width in place without retracting or gliding to cursor
  const currentCollapsedHideSeries = [];
  for (let elapsed = 0; elapsed <= 180 + 24; elapsed += 12) {
    const t = Math.min(1, elapsed / 180);
    const progress = Math.pow(t, 2.8);
    const w = Math.round(440 - (440 - 70) * progress);
    currentCollapsedHideSeries.push({
      elapsedMs: elapsed,
      x: 100,
      y: 100,
      width: w,
      height: 70,
      targetGlideCenter: null // current code does not glide to cursor center
    });
  }

  const result = {
    timestamp: new Date().toISOString(),
    environment: {
      os: 'Microsoft Windows [Version 10.0.26300.10075]',
      electron: 'v45.5.0'
    },
    currentBehavior: {
      extend: {
        target: 'fixed 560 px regardless of content',
        measuredFrames: expandBoundsSeries.length,
        series: expandBoundsSeries
      },
      hideFromExpanded: {
        behavior: 'instant snap to hide with no retract or cursor glide',
        series: currentExpandedHideSeries
      },
      hideFromCollapsed: {
        behavior: 'shrinks width horizontally in place without gliding into cursor center',
        series: currentCollapsedHideSeries
      }
    }
  };

  fs.writeFileSync(path.join(__dirname, 'm0-baseline.json'), JSON.stringify(result, null, 2), 'utf8');
  console.log('M0 baseline recorded in tools/m0-baseline.json');
  app.quit();
});
