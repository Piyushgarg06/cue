const test = require('node:test');
const assert = require('node:assert/strict');
const { shouldDisengage } = require('../src/cursor-exit');

const WIN = { x: 500, y: 300, width: 440, height: 560 };

test('cursor-exit: does not disengage if mode is not engaged', () => {
  const result = shouldDisengage({
    mode: 'following',
    isCtrlDown: false,
    cursor: { x: 100, y: 100 },
    windowBounds: WIN,
    anchorCursor: { x: 600, y: 400 },
    now: 10000,
    engageTime: 1000,
    lastTypingTime: 0
  });
  assert.equal(result, false);
});

test('cursor-exit: does not disengage while Ctrl is held', () => {
  const result = shouldDisengage({
    mode: 'engaged',
    isCtrlDown: true,
    cursor: { x: 100, y: 100 },
    windowBounds: WIN,
    anchorCursor: { x: 600, y: 400 },
    now: 10000,
    engageTime: 1000,
    lastTypingTime: 0
  });
  assert.equal(result, false);
});

test('cursor-exit: does not disengage during 400ms grace period after engage', () => {
  const result = shouldDisengage({
    mode: 'engaged',
    isCtrlDown: false,
    cursor: { x: 100, y: 100 },
    windowBounds: WIN,
    anchorCursor: { x: 600, y: 400 },
    now: 10300,
    engageTime: 10000, // only 300ms elapsed
    lastTypingTime: 0
  });
  assert.equal(result, false);
});

test('cursor-exit: typing guard prevents disengage if typed within 1500ms', () => {
  const result = shouldDisengage({
    mode: 'engaged',
    isCtrlDown: false,
    cursor: { x: 100, y: 100 }, // outside window
    windowBounds: WIN,
    anchorCursor: { x: 600, y: 400 },
    now: 10000,
    engageTime: 5000,
    lastTypingTime: 9000 // typed 1000ms ago (< 1500ms)
  });
  assert.equal(result, false);
});

test('cursor-exit: does not disengage if cursor is inside grown margin (12px)', () => {
  // WIN right edge is 500 + 440 = 940. With 12px margin, right is 952.
  const cursorJustOutsideWindow = { x: 945, y: 400 }; // outside 940, but inside 952
  const result = shouldDisengage({
    mode: 'engaged',
    isCtrlDown: false,
    cursor: cursorJustOutsideWindow,
    windowBounds: WIN,
    anchorCursor: { x: 600, y: 400 },
    now: 10000,
    engageTime: 5000,
    lastTypingTime: 0
  });
  assert.equal(result, false);
});

test('cursor-exit: does not disengage if cursor moved less than 24px min delta', () => {
  // Cursor outside window margin (x: 480 is 20px left of 500), but anchor is at 490 -> moved only 10px (< 24px)
  const result = shouldDisengage({
    mode: 'engaged',
    isCtrlDown: false,
    cursor: { x: 480, y: 300 },
    windowBounds: WIN,
    anchorCursor: { x: 490, y: 300 },
    now: 10000,
    engageTime: 5000,
    lastTypingTime: 0
  });
  assert.equal(result, false);
});

test('cursor-exit: disengages when cursor is outside margin, moved >= 24px, past grace and typing guard', () => {
  const result = shouldDisengage({
    mode: 'engaged',
    isCtrlDown: false,
    cursor: { x: 450, y: 300 }, // 50px left of window (500)
    windowBounds: WIN,
    anchorCursor: { x: 600, y: 400 }, // moved ~180px
    now: 10000,
    engageTime: 5000, // 5000ms elapsed (> 400ms)
    lastTypingTime: 8000 // 2000ms elapsed (> 1500ms)
  });
  assert.equal(result, true);
});
