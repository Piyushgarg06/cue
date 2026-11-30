const test = require('node:test');
const assert = require('node:assert/strict');
const { transition } = require('../src/state');

test('state transitions survive 50 rapid Alt+C presses consistently', () => {
  let state = { mode: 'hidden', expanded: false };
  for (let i = 0; i < 50; i++) {
    state = transition(state, 'ALT_C');
    if (i % 2 === 0) {
      assert.equal(state.mode, 'following');
    } else {
      assert.equal(state.mode, 'hidden');
    }
  }
  assert.equal(state.mode, 'hidden');
});

test('state transitions survive rapid Esc presses from answering and engaged', () => {
  // 1. From engaged, expanded: Esc transitions to following (keeps expanded)
  let state = { mode: 'engaged', expanded: true };
  state = transition(state, 'ESC');
  assert.equal(state.mode, 'following');
  assert.equal(state.expanded, true);

  // Repeated Esc in following stays following
  for (let i = 0; i < 20; i++) {
    state = transition(state, 'ESC');
    assert.equal(state.mode, 'following');
    assert.equal(state.expanded, true);
  }

  // 2. From engaged, collapsed: Esc transitions to following, collapsed
  state = transition({ mode: 'following', expanded: false }, 'CTRL_HOLD');
  assert.equal(state.mode, 'engaged');
  state = transition(state, 'ESC');
  assert.equal(state.mode, 'following');
  assert.equal(state.expanded, false);
});

test('rapid Alt+C while answering immediately hides', () => {
  let state = { mode: 'engaged', expanded: true };
  state = transition(state, 'ALT_C');
  assert.equal(state.mode, 'hidden');
  assert.equal(state.expanded, true);
});
