const test = require('node:test');
const assert = require('node:assert/strict');
const { transition, makeState } = require('../src/state');

test('state transitions: ALT_C restores last expanded flag on show, remembers on hide', () => {
  // 1. Initially hidden and collapsed -> shows following, collapsed
  let s = transition({ mode: 'hidden', expanded: false }, 'ALT_C');
  assert.equal(s.mode, 'following');
  assert.equal(s.expanded, false);

  // 2. Hide -> transitions to closing, then ANIM_DONE enters hidden
  s = transition(s, 'ALT_C');
  assert.equal(s.mode, 'closing');
  assert.equal(s.expanded, false);
  s = transition(s, 'ANIM_DONE');
  assert.equal(s.mode, 'hidden');
  assert.equal(s.expanded, false);

  // 3. Show when previously expanded -> restores following, expanded
  s = transition({ mode: 'hidden', expanded: true }, 'ALT_C');
  assert.equal(s.mode, 'following');
  assert.equal(s.expanded, true);

  // 4. Hide when engaged and expanded -> closing then hidden (remembers expanded)
  s = transition({ mode: 'engaged', expanded: true }, 'ALT_C');
  assert.equal(s.mode, 'closing');
  assert.equal(s.expanded, true);
  s = transition(s, 'ANIM_DONE');
  assert.equal(s.mode, 'hidden');
  assert.equal(s.expanded, true);
});

test('state transitions: ALT_C during closing reverses animation back to following', () => {
  // Hide initiated from engaged expanded -> closing
  let s = transition({ mode: 'engaged', expanded: true }, 'ALT_C');
  assert.equal(s.mode, 'closing');
  assert.equal(s.expanded, true);

  // Mid-close reversal with Alt+C -> returns to following
  s = transition(s, 'ALT_C');
  assert.equal(s.mode, 'following');
  assert.equal(s.expanded, true);

  // Alt+N during closing is ignored
  s = transition(s, 'ALT_C'); // closing again
  assert.equal(s.mode, 'closing');
  s = transition(s, 'ALT_N');
  assert.equal(s.mode, 'closing');
});

test('state transitions: CTRL_HOLD engages from following and preserves expanded flag', () => {
  // Collapsed: following -> engaged (collapsed)
  let s = transition({ mode: 'following', expanded: false }, 'CTRL_HOLD');
  assert.equal(s.mode, 'engaged');
  assert.equal(s.expanded, false);

  // Expanded: following -> engaged (expanded)
  s = transition({ mode: 'following', expanded: true }, 'CTRL_HOLD');
  assert.equal(s.mode, 'engaged');
  assert.equal(s.expanded, true);

  // Ignored when hidden
  s = transition({ mode: 'hidden', expanded: false }, 'CTRL_HOLD');
  assert.equal(s.mode, 'hidden');
});

test('state transitions: cursor-exit and Esc return to following and keep expanded flag', () => {
  // 1. Esc from engaged, collapsed -> following, collapsed
  let s = transition({ mode: 'engaged', expanded: false }, 'ESC');
  assert.equal(s.mode, 'following');
  assert.equal(s.expanded, false);

  // 2. Esc from engaged, expanded -> following, expanded (Esc does NOT collapse!)
  s = transition({ mode: 'engaged', expanded: true }, 'ESC');
  assert.equal(s.mode, 'following');
  assert.equal(s.expanded, true);

  // 3. Cursor-exit rule from engaged, expanded -> following, expanded
  s = transition({ mode: 'engaged', expanded: true }, 'CURSOR_EXIT');
  assert.equal(s.mode, 'following');
  assert.equal(s.expanded, true);
});

test('state transitions: submit detected extends window', () => {
  // Submit while engaged and collapsed -> engaged, expanded
  let s = transition({ mode: 'engaged', expanded: false }, 'SUBMIT');
  assert.equal(s.mode, 'engaged');
  assert.equal(s.expanded, true);

  // Follow-up submit while already expanded -> stays engaged, expanded
  s = transition({ mode: 'engaged', expanded: true }, 'SUBMIT');
  assert.equal(s.mode, 'engaged');
  assert.equal(s.expanded, true);
});

test('state transitions: Alt+N collapses and starts a new chat from any visible state', () => {
  // From engaged, expanded -> engaged, collapsed
  let s = transition({ mode: 'engaged', expanded: true }, 'ALT_N');
  assert.equal(s.mode, 'engaged');
  assert.equal(s.expanded, false);

  // From following, expanded -> engaged, collapsed
  s = transition({ mode: 'following', expanded: true }, 'ALT_N');
  assert.equal(s.mode, 'engaged');
  assert.equal(s.expanded, false);

  // From engaged, collapsed -> stays engaged, collapsed
  s = transition({ mode: 'engaged', expanded: false }, 'ALT_N');
  assert.equal(s.mode, 'engaged');
  assert.equal(s.expanded, false);
});
