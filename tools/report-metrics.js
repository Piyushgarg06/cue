const fs = require('fs');
const path = require('path');

const resultsDir = path.join(__dirname, 'results');

function fmtStat(statObj, unit = 'ms') {
  if (!statObj) return '—';
  return `${statObj.median}${unit} (${statObj.min}–${statObj.max}, n=${statObj.n})`;
}

if (!fs.existsSync(resultsDir)) {
  console.log('No results directory yet:', resultsDir);
  process.exit(0);
}

const files = fs.readdirSync(resultsDir).filter(f => f.endsWith('-summary.json')).sort();
if (!files.length) {
  console.log('No summary files found in:', resultsDir);
  process.exit(0);
}

for (const file of files) {
  const data = JSON.parse(fs.readFileSync(path.join(resultsDir, file), 'utf8'));
  console.log(`\n=== ${file} (updated ${data.updatedAt}, totalRuns=${data.totalRuns}) ===`);
  for (const [group, m] of Object.entries(data.summary || {})) {
    console.log(`Group: ${group} (n=${m.count})`);
    console.log(`  Input lag:       ${fmtStat(m.inputLagMs)}`);
    console.log(`  Server wait:     ${fmtStat(m.serverWaitMs)}`);
    console.log(`  Stream time:     ${fmtStat(m.streamTimeMs)}`);
    console.log(`  Render lag start:${fmtStat(m.renderLagStartMs)}`);
    console.log(`  Render lag end:  ${fmtStat(m.renderLagEndMs)}`);
    console.log(`  Total response:  ${fmtStat(m.totalResponseMs)}`);
    console.log(`  CPU tab median:  ${fmtStat(m.cpuTabMedianPct, '%')}`);
    console.log(`  CPU tab max:     ${fmtStat(m.cpuTabMaxPct, '%')}`);
    console.log(`  Height polls:    ${fmtStat(m.heightPollCount, '')} | Total main-thread: ${fmtStat(m.heightPollTotalMs)} | Max poll: ${fmtStat(m.heightPollMaxMs)}`);
  }
}
