const test = require('node:test');
const assert = require('node:assert/strict');
const { transition } = require('../src/state');

test('state transitions survive 50 rapid Alt+C presses consistently', () => {
  let state = 'hidden';
  for (let i = 0; i < 50; i++) {
    state = transition(state, 'ALT_C');
    if (i % 2 === 0) {
      assert.equal(state, 'following');
    } else {
      assert.equal(state, 'hidden');
    }
  }
  assert.equal(state, 'hidden');
});

test('state transitions survive rapid Esc presses from answering and engaged', () => {
  // 1. From answering: Esc transitions to following
  let state = 'answering';
  state = transition(state, 'ESC');
  assert.equal(state, 'following');

  // Repeated Esc in following stays following
  for (let i = 0; i < 20; i++) {
    state = transition(state, 'ESC');
    assert.equal(state, 'following');
  }

  // 2. From engaged: Esc transitions to following
  state = transition('following', 'CTRL_HOLD');
  assert.equal(state, 'engaged');
  state = transition(state, 'ESC');
  assert.equal(state, 'following');
});

test('rapid Alt+C while answering immediately hides', () => {
  let state = 'answering';
  state = transition(state, 'ALT_C');
  assert.equal(state, 'hidden');
});
