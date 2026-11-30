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
      assert.equal(state.mode, 'closing');
    }
  }
  // Animation completes after close
  state = transition(state, 'ANIM_DONE');
  assert.equal(state.mode, 'hidden');
});

test('state transitions: 30 or more rapid mixed Alt+C, Alt+N, and Esc leave state consistent', () => {
  let state = { mode: 'hidden', expanded: false };
  const events = ['ALT_C', 'CTRL_HOLD', 'ESC', 'ALT_N', 'ALT_C', 'ANIM_DONE'];
  for (let i = 0; i < 60; i++) {
    const event = events[i % events.length];
    state = transition(state, event);
    assert.ok(['hidden', 'following', 'engaged', 'closing'].includes(state.mode));
    assert.equal(typeof state.expanded, 'boolean');
  }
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

test('rapid Alt+C while answering initiates closing and preserves expanded', () => {
  let state = { mode: 'engaged', expanded: true };
  state = transition(state, 'ALT_C');
  assert.equal(state.mode, 'closing');
  assert.equal(state.expanded, true);
  state = transition(state, 'ANIM_DONE');
  assert.equal(state.mode, 'hidden');
  assert.equal(state.expanded, true);
});
