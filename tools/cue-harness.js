const path = require('path');
const fs = require('fs');
const { createMetricsCollector } = require('./metrics-collector');

function getBisectFlags() {
  if (process.env.CUE_DEBUG !== '1') {
    return { active: false, name: 'production' };
  }
  const raw = (process.env.CUE_BISECT || '').trim();
  const flags = new Set(
    raw
      .split(',')
      .map(s => s.trim())
      .filter(Boolean)
  );
  return {
    active: true,
    name: raw || 'cue_current',
    cssOff: flags.has('css_off'),
    heightCheckOff: flags.has('height_check_off'),
    resizeOff: flags.has('resize_off'),
    animOff: flags.has('anim_off'),
    zoom1: flags.has('zoom_1'),
    normalWin: flags.has('normal_win'),
    opaqueWin: flags.has('opaque_win'),
    visibleStart: flags.has('visible_start'),
    noSwitches: flags.has('no_switches'),
    freshProfile: flags.has('fresh_profile'),
    smokeExitMs: process.env.CUE_SMOKE_MS ? Number(process.env.CUE_SMOKE_MS) : 0
  };
}

function createCueDevHarness({ app, webContents, session }) {
  const flags = getBisectFlags();
  const label = flags.name === 'cue_current' ? 'cue-current' : `cue-bisect-${flags.name.replace(/[^a-z0-9_-]/gi, '_')}`;
  const collector = createMetricsCollector({
    app,
    webContents,
    session,
    label,
    configName: flags.name,
    hasHeightMetrics: !flags.heightCheckOff
  });

  return {
    flags,
    collector,
    logStartup(extra = {}) {
      let landedPath = 'unknown';
      try {
        const u = new URL(webContents.getURL());
        landedPath = `${u.hostname}${u.pathname}`;
      } catch {
        // Ignored
      }
      console.log(JSON.stringify({
        event: 'cue_startup',
        config: flags.name,
        userDataPath: app.getPath('userData'),
        electron: process.versions.electron,
        chrome: process.versions.chrome,
        commandLineArgv: process.argv.slice(1),
        landedPath,
        ...extra
      }));
    }
  };
}

module.exports = {
  getBisectFlags,
  createCueDevHarness
};
