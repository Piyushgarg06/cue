const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const {
  PROVIDERS,
  setSettingsPathForTest,
  readSettings,
  writeSettings,
  isHostAllowed
} = require('../src/provider');

test('provider defines gemini with required properties', () => {
  const gemini = PROVIDERS.gemini;
  assert.ok(gemini);
  assert.equal(gemini.id, 'gemini');
  assert.equal(gemini.url, 'https://gemini.google.com/app');
  assert.equal(gemini.partition, 'persist:cue-gemini');
  assert.ok(Array.isArray(gemini.allowedNavigationHosts));
  assert.ok(gemini.allowedNavigationHosts.includes('gemini.google.com'));
});

test('readSettings returns default gemini when file does not exist', () => {
  const testPath = path.join(os.tmpdir(), `cue-settings-${Date.now()}-${Math.random()}.json`);
  setSettingsPathForTest(testPath);
  const settings = readSettings();
  assert.equal(settings.defaultProvider, 'gemini');
});

test('readSettings safely recovers from corrupt JSON', () => {
  const testPath = path.join(os.tmpdir(), `cue-settings-corrupt-${Date.now()}.json`);
  fs.writeFileSync(testPath, '{ corrupted json !#$@', 'utf8');
  setSettingsPathForTest(testPath);
  const settings = readSettings();
  assert.equal(settings.defaultProvider, 'gemini');
  fs.unlinkSync(testPath);
});

test('writeSettings writes atomically and updates provider', () => {
  const testPath = path.join(os.tmpdir(), `cue-settings-write-${Date.now()}.json`);
  setSettingsPathForTest(testPath);
  const updated = writeSettings({ defaultProvider: 'gemini' });
  assert.equal(updated.defaultProvider, 'gemini');
  assert.ok(fs.existsSync(testPath));
  const readBack = readSettings();
  assert.equal(readBack.defaultProvider, 'gemini');
  fs.unlinkSync(testPath);
});

test('isHostAllowed checks navigation allowlist', () => {
  assert.equal(isHostAllowed('https://gemini.google.com/app'), true);
  assert.equal(isHostAllowed('https://accounts.google.com/signin'), true);
  assert.equal(isHostAllowed('https://apis.google.com/js/api.js'), true);
  assert.equal(isHostAllowed('https://malicious-site.com'), false);
  assert.equal(isHostAllowed('javascript:alert(1)'), false);
  assert.equal(isHostAllowed(''), false);
});
