const os = require('os');
const fs = require('fs');
const path = require('path');

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? Math.round(((sorted[mid - 1] + sorted[mid]) / 2) * 100) / 100
    : Math.round(sorted[mid] * 100) / 100;
}

function stats(values) {
  const nums = values.filter(v => typeof v === 'number' && Number.isFinite(v));
  if (!nums.length) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const sum = nums.reduce((a, b) => a + b, 0);
  return {
    n: nums.length,
    median: median(sorted),
    mean: Math.round((sum / nums.length) * 100) / 100,
    min: Math.round(sorted[0] * 100) / 100,
    max: Math.round(sorted[sorted.length - 1] * 100) / 100
  };
}

function isAnswerRequest(details) {
  if (!details || details.method !== 'POST') return false;
  try {
    const u = new URL(details.url);
    if (u.hostname !== 'gemini.google.com') return false;
    return (
      u.pathname.includes('StreamGenerate') ||
      u.pathname.includes('BardFrontendService')
    );
  } catch {
    return false;
  }
}

function safePathname(urlStr) {
  try {
    const u = new URL(urlStr);
    return `${u.hostname}${u.pathname}`;
  } catch {
    return 'invalid';
  }
}

function summarizeRuns(runs) {
  const groups = {};
  for (const r of runs) {
    const key = `${r.config || 'default'}::${r.windowState || 'unknown'}`;
    if (!groups[key]) groups[key] = [];
    groups[key].push(r);
  }

  const summary = {};
  for (const [key, list] of Object.entries(groups)) {
    summary[key] = {
      count: list.length,
      inputLagMs: stats(list.map(r => r.derived?.inputLagMs)),
      serverWaitMs: stats(list.map(r => r.derived?.serverWaitMs)),
      streamTimeMs: stats(list.map(r => r.derived?.streamTimeMs)),
      renderLagStartMs: stats(list.map(r => r.derived?.renderLagStartMs)),
      renderLagEndMs: stats(list.map(r => r.derived?.renderLagEndMs)),
      totalResponseMs: stats(list.map(r => r.derived?.totalResponseMs)),
      cpuTabMedianPct: stats(list.map(r => r.cpu?.tab?.median)),
      cpuTabMeanPct: stats(list.map(r => r.cpu?.tab?.mean)),
      cpuTabMaxPct: stats(list.map(r => r.cpu?.tab?.max)),
      heightPollCount: stats(list.map(r => r.heightChecks?.count)),
      heightPollTotalMs: stats(list.map(r => r.heightChecks?.totalMs)),
      heightPollMaxMs: stats(list.map(r => r.heightChecks?.maxMs))
    };
  }
  return summary;
}

function createMetricsCollector({
  app,
  webContents,
  session,
  label,
  configName = 'default',
  outDir = path.join(__dirname, 'results'),
  hasHeightMetrics = true
}) {
  if (!fs.existsSync(outDir)) {
    fs.mkdirSync(outDir, { recursive: true });
  }

  const jsonlPath = path.join(outDir, `${label}.jsonl`);
  const summaryPath = path.join(outDir, `${label}-summary.json`);

  let activeRun = null;
  let cpuInterval = null;
  let settleTimer = null;
  let runSeq = 0;

  let currentWindowState = 'after_start';
  let hasShownBefore = false;
  let lastHideTimestamp = null;
  let completedChatsInView = 0;
  let lastUrlPathname = '';

  function getEnvironmentInfo() {
    let display = null;
    try {
      const { screen } = require('electron');
      const primary = screen.getPrimaryDisplay();
      display = {
        width: primary.size.width,
        height: primary.size.height,
        workArea: primary.workArea,
        scaleFactor: primary.scaleFactor,
        displayFrequency: primary.displayFrequency
      };
    } catch {
      display = null;
    }
    return {
      platform: process.platform,
      osRelease: os.release(),
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
      userDataPath: app.getPath('userData'),
      display
    };
  }

  function sampleCpuOnce() {
    if (!activeRun || webContents.isDestroyed()) return;
    const now = performance.now();
    const tabPid = webContents.getOSProcessId();
    const metrics = app.getAppMetrics();
    let tabCpu = null;
    let gpuCpu = 0;
    let browserCpu = 0;
    let totalCpu = 0;

    for (const m of metrics) {
      const val = m.cpu && typeof m.cpu.percentCPUUsage === 'number' ? m.cpu.percentCPUUsage : 0;
      totalCpu += val;
      if (m.pid === tabPid) {
        tabCpu = val;
      } else if (m.type === 'GPU') {
        gpuCpu += val;
      } else if (m.type === 'Browser') {
        browserCpu += val;
      }
    }

    activeRun.cpuSamples.push({
      tPerf: now,
      tabCpu: tabCpu === null ? 0 : Math.round(tabCpu * 100) / 100,
      gpuCpu: Math.round(gpuCpu * 100) / 100,
      browserCpu: Math.round(browserCpu * 100) / 100,
      totalCpu: Math.round(totalCpu * 100) / 100
    });
  }

  function stopCpuSampler() {
    if (cpuInterval) {
      clearInterval(cpuInterval);
      cpuInterval = null;
    }
  }

  function clearSettleTimer() {
    if (settleTimer) {
      clearTimeout(settleTimer);
      settleTimer = null;
    }
  }

  function finalizeRun(reason) {
    if (!activeRun) return;
    const run = activeRun;
    activeRun = null;
    stopCpuSampler();
    clearSettleTimer();

    const t0 = run.t0;
    const t1 = run.t1;
    const t2 = run.t2;
    const t3 = run.t3;
    const endWindow = run.t5 || t3 || performance.now();
    const t4 = hasHeightMetrics ? run.t4 : null;
    const t5 = hasHeightMetrics ? run.t5 : null;

    const relevantSamples = run.cpuSamples.filter(s => {
      if (t2 == null) return true;
      return s.tPerf >= t2 && s.tPerf <= endWindow + 260;
    });

    const tabCpuStats = stats(relevantSamples.map(s => s.tabCpu));
    const gpuCpuStats = stats(relevantSamples.map(s => s.gpuCpu));
    const browserCpuStats = stats(relevantSamples.map(s => s.browserCpu));
    const totalCpuStats = stats(relevantSamples.map(s => s.totalCpu));

    const pollDurations = run.heightPolls.map(p => p.durationMs);
    const totalPollMs = pollDurations.reduce((a, b) => a + b, 0);

    const record = {
      id: run.id,
      timestamp: new Date().toISOString(),
      config: configName,
      windowState: run.windowState,
      reason,
      matchedEndpoint: run.matchedEndpoint,
      t0Epoch: run.t0Epoch,
      timestampsRelT0Ms: {
        t0: 0,
        t1: t1 != null ? Math.round((t1 - t0) * 100) / 100 : null,
        t2: t2 != null ? Math.round((t2 - t0) * 100) / 100 : null,
        t3: t3 != null ? Math.round((t3 - t0) * 100) / 100 : null,
        t4: t4 != null ? Math.round((t4 - t0) * 100) / 100 : null,
        t5: t5 != null ? Math.round((t5 - t0) * 100) / 100 : null,
        tFirstAnyHeight: run.tFirstAnyHeight != null ? Math.round((run.tFirstAnyHeight - t0) * 100) / 100 : null
      },
      derived: {
        inputLagMs: t1 != null ? Math.round((t1 - t0) * 100) / 100 : null,
        serverWaitMs: t1 != null && t2 != null ? Math.round((t2 - t1) * 100) / 100 : null,
        streamTimeMs: t2 != null && t3 != null ? Math.round((t3 - t2) * 100) / 100 : null,
        renderLagStartMs: hasHeightMetrics && t2 != null && t4 != null ? Math.round((t4 - t2) * 100) / 100 : null,
        renderLagEndMs: hasHeightMetrics && t3 != null && t5 != null ? Math.round((t5 - t3) * 100) / 100 : null,
        totalResponseMs: t3 != null ? Math.round(((t5 || t3) - t0) * 100) / 100 : null
      },
      cpu: {
        sampleCount: relevantSamples.length,
        tab: tabCpuStats,
        gpu: gpuCpuStats,
        browser: browserCpuStats,
        total: totalCpuStats
      },
      heightChecks: hasHeightMetrics
        ? {
            count: run.heightPolls.length,
            totalMs: Math.round(totalPollMs * 100) / 100,
            maxMs: pollDurations.length ? Math.round(Math.max(...pollDurations) * 100) / 100 : 0,
            preT2MaxCssHeight: run.preT2MaxCssHeight,
            finalCssHeight: run.maxCssHeight,
            cappedAtLimit: run.cappedAtLimit
          }
        : null,
      candidateEndpointsSeen: run.candidateEndpointsSeen,
      environment: run.environment
    };

    try {
      fs.appendFileSync(jsonlPath, JSON.stringify(record) + '\n', 'utf8');
      const allRuns = fs
        .readFileSync(jsonlPath, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map(line => JSON.parse(line));
      fs.writeFileSync(
        summaryPath,
        JSON.stringify(
          {
            updatedAt: new Date().toISOString(),
            totalRuns: allRuns.length,
            summary: summarizeRuns(allRuns)
          },
          null,
          2
        ),
        'utf8'
      );
    } catch (err) {
      console.error('[CUE_METRICS] Failed writing metrics:', err.message);
    }

    const d = record.derived;
    console.log(
      `[CUE_METRICS] run=#${record.id} cfg=${record.config} state=${record.windowState} ` +
      `input=${d.inputLagMs}ms wait=${d.serverWaitMs}ms stream=${d.streamTimeMs}ms ` +
      `lagStart=${d.renderLagStartMs}ms lagEnd=${d.renderLagEndMs}ms ` +
      `cpuTabMed=${record.cpu.tab ? record.cpu.tab.median : 'n/a'}% ` +
      `polls=${record.heightChecks ? `${record.heightChecks.count}/${record.heightChecks.totalMs}ms` : 'n/a'}`
    );

    if (t3 != null) {
      completedChatsInView++;
      if (currentWindowState === 'after_start' || currentWindowState === 'after_hide_show' || currentWindowState === 'after_10m_hidden') {
        currentWindowState = 'engaged_focused';
      }
    }
  }

  function scheduleSettleFinalize(delayMs) {
    clearSettleTimer();
    settleTimer = setTimeout(() => {
      finalizeRun('settled');
    }, delayMs);
  }

  function recordSubmitKey(extra = {}) {
    if (activeRun) {
      finalizeRun('superseded_by_next_submit');
    }
    const now = performance.now();

    let inferredState = currentWindowState;
    if (completedChatsInView > 0) {
      inferredState = 'followup_same_chat';
    }

    // Prime CPU metric window before run starts
    try {
      app.getAppMetrics();
    } catch {
      // Ignored
    }

    runSeq++;
    activeRun = {
      id: runSeq,
      t0: now,
      t0Epoch: Date.now(),
      t1: null,
      t2: null,
      t3: null,
      t4: null,
      t5: null,
      tFirstAnyHeight: null,
      preT2MaxCssHeight: 0,
      maxCssHeight: 0,
      cappedAtLimit: false,
      requestId: null,
      matchedEndpoint: null,
      candidateEndpointsSeen: [],
      cpuSamples: [],
      heightPolls: [],
      windowState: extra.windowState || inferredState,
      environment: getEnvironmentInfo()
    };

    cpuInterval = setInterval(sampleCpuOnce, 250);
    // Fallback safety timeout (180s) in case stream stalls indefinitely
    scheduleSettleFinalize(180000);
  }

  function recordStateTransition(kind) {
    if (kind === 'show') {
      if (!hasShownBefore) {
        currentWindowState = 'after_start';
        hasShownBefore = true;
      } else if (lastHideTimestamp && (Date.now() - lastHideTimestamp) >= 10 * 60 * 1000) {
        currentWindowState = 'after_10m_hidden';
      } else {
        currentWindowState = 'after_hide_show';
      }
    } else if (kind === 'engage') {
      if (currentWindowState !== 'after_start' && currentWindowState !== 'after_hide_show' && currentWindowState !== 'after_10m_hidden') {
        currentWindowState = 'engaged_focused';
      }
    } else if (kind === 'hide') {
      lastHideTimestamp = Date.now();
    } else if (kind === 'new_chat') {
      completedChatsInView = 0;
      if (currentWindowState !== 'after_hide_show' && currentWindowState !== 'after_10m_hidden' && currentWindowState !== 'after_start') {
        currentWindowState = 'engaged_focused';
      }
    }
  }

  function recordHeightPollSample({ durationMs, contentCssHeight, nextH, limit }) {
    if (!activeRun) return;
    const now = performance.now();
    activeRun.heightPolls.push({ tPerf: now, durationMs, contentCssHeight, nextH });

    if (typeof contentCssHeight === 'number' && contentCssHeight > 0) {
      if (activeRun.tFirstAnyHeight === null) {
        activeRun.tFirstAnyHeight = now;
      }
      if (activeRun.t2 === null) {
        if (contentCssHeight > activeRun.preT2MaxCssHeight) {
          activeRun.preT2MaxCssHeight = contentCssHeight;
        }
      } else {
        // First response growth seen after T2
        if (activeRun.t4 === null && contentCssHeight > activeRun.preT2MaxCssHeight) {
          activeRun.t4 = now;
        }
      }

      if (contentCssHeight > activeRun.maxCssHeight) {
        activeRun.maxCssHeight = contentCssHeight;
        if (activeRun.t2 !== null) {
          activeRun.t5 = now;
        }
      }
    }

    if (typeof nextH === 'number' && typeof limit === 'number' && nextH >= limit) {
      activeRun.cappedAtLimit = true;
      if (activeRun.t5 === null && activeRun.t2 !== null) {
        activeRun.t5 = now;
      }
    }
  }

  // Attach webRequest observers (URL patterns and timestamps ONLY; never read bodies or headers)
  const filter = { urls: ['https://gemini.google.com/*'] };

  session.webRequest.onBeforeRequest(filter, (details, callback) => {
    if (activeRun && details.method === 'POST') {
      const p = safePathname(details.url);
      if (p.includes('BardChatUi') && !activeRun.candidateEndpointsSeen.includes(p)) {
        activeRun.candidateEndpointsSeen.push(p);
      }
      if (isAnswerRequest(details)) {
        // Track the first/primary streaming answer request following T0
        const now = performance.now();
        if (activeRun.requestId === null || (activeRun.t2 === null && p.includes('StreamGenerate'))) {
          activeRun.requestId = details.id;
          activeRun.t1 = now;
          activeRun.matchedEndpoint = p;
        }
      }
    }
    if (typeof callback === 'function') callback({});
  });

  session.webRequest.onResponseStarted(filter, (details) => {
    if (activeRun && details.id === activeRun.requestId && activeRun.t2 === null) {
      activeRun.t2 = performance.now();
    }
  });

  session.webRequest.onCompleted(filter, (details) => {
    if (activeRun && details.id === activeRun.requestId) {
      activeRun.t3 = performance.now();
      // Allow up to 2500ms after T3 to capture final height poll settling for T5
      scheduleSettleFinalize(hasHeightMetrics ? 2500 : 350);
    }
  });

  session.webRequest.onErrorOccurred(filter, (details) => {
    if (activeRun && details.id === activeRun.requestId) {
      activeRun.t3 = performance.now();
      finalizeRun(`request_error:${details.error}`);
    }
  });

  webContents.on('did-navigate-in-page', (_e, urlStr) => {
    const p = safePathname(urlStr);
    if (p !== lastUrlPathname) {
      lastUrlPathname = p;
    }
  });

  return {
    recordSubmitKey,
    recordStateTransition,
    recordHeightPollSample,
    getActiveRun: () => activeRun,
    finalizeRun,
    jsonlPath,
    summaryPath
  };
}

module.exports = {
  createMetricsCollector,
  median,
  stats,
  summarizeRuns
};
