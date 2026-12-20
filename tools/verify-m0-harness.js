const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createMetricsCollector, median, stats, summarizeRuns } = require('./metrics-collector');

if (process.env.CUE_DEBUG !== '1') {
  console.error('Run with CUE_DEBUG=1');
  process.exit(1);
}

// Math check
assert.strictEqual(median([100, 300, 200, 400, 500]), 300);
assert.strictEqual(median([100, 200, 300, 400]), 250);
const st = stats([10, 50, 30, 20, 40]);
assert.deepStrictEqual(st, { n: 5, median: 30, mean: 30, min: 10, max: 50 });

// Collector lifecycle check with mock Electron primitives
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cue-m0-test-'));
const listeners = {};
const mockApp = {
  getPath: () => tmpDir,
  getAppMetrics: () => [
    { pid: 1001, type: 'Tab', cpu: { percentCPUUsage: 18.5 } },
    { pid: 1002, type: 'GPU', cpu: { percentCPUUsage: 4.2 } },
    { pid: 1000, type: 'Browser', cpu: { percentCPUUsage: 2.1 } }
  ]
};
const mockWeb = {
  isDestroyed: () => false,
  getOSProcessId: () => 1001,
  on: () => {}
};
const mockSession = {
  webRequest: {
    onBeforeRequest: (_f, cb) => { listeners.onBeforeRequest = cb; },
    onResponseStarted: (_f, cb) => { listeners.onResponseStarted = cb; },
    onCompleted: (_f, cb) => { listeners.onCompleted = cb; },
    onErrorOccurred: (_f, cb) => { listeners.onErrorOccurred = cb; }
  }
};

const collector = createMetricsCollector({
  app: mockApp,
  webContents: mockWeb,
  session: mockSession,
  label: 'harness-selftest',
  configName: 'selftest',
  outDir: tmpDir,
  hasHeightMetrics: true
});

(async () => {
  collector.recordStateTransition('show');
  collector.recordSubmitKey();
  await new Promise(r => setTimeout(r, 20));
  collector.recordHeightPollSample({ durationMs: 3.1, contentCssHeight: 60, nextH: 130, limit: 360 }); // pre-T2 user query
  listeners.onBeforeRequest({ id: 77, method: 'POST', url: 'https://gemini.google.com/_/BardChatUi/data/assistant.lamda.BardFrontendService/StreamGenerate?rt=c' }, () => {});
  await new Promise(r => setTimeout(r, 40));
  listeners.onResponseStarted({ id: 77 });
  await new Promise(r => setTimeout(r, 300)); // Wait >= 250ms so CPU sample captures inside T2..T5
  collector.recordHeightPollSample({ durationMs: 8.4, contentCssHeight: 120, nextH: 190, limit: 360 }); // T4
  await new Promise(r => setTimeout(r, 40));
  collector.recordHeightPollSample({ durationMs: 6.2, contentCssHeight: 240, nextH: 300, limit: 360 }); // T5
  listeners.onCompleted({ id: 77 });
  collector.finalizeRun('selftest_done');

  const lines = fs.readFileSync(collector.jsonlPath, 'utf8').trim().split('\n');
  assert.strictEqual(lines.length, 1);
  const run = JSON.parse(lines[0]);
  assert.strictEqual(run.windowState, 'after_start');
  assert.ok(run.derived.inputLagMs >= 15);
  assert.ok(run.derived.serverWaitMs >= 30);
  assert.ok(run.derived.streamTimeMs >= 300);
  assert.ok(run.derived.renderLagStartMs >= 250);
  assert.ok(run.derived.renderLagEndMs <= 0 && run.derived.renderLagEndMs >= -100);
  assert.strictEqual(run.heightChecks.count, 3);
  assert.strictEqual(run.cpu.tab.median, 18.5);
  assert.ok(!JSON.stringify(run).includes('rt=c'));
  fs.rmSync(tmpDir, { recursive: true, force: true });
  console.log('M0 harness self-test passed:', JSON.stringify(run.derived));
})();
