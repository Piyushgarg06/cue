const {
  CURSOR_EXIT_MARGIN,
  CURSOR_EXIT_MIN_DELTA,
  TYPING_GUARD_MS,
  GRACE_PERIOD_MS
} = require('./constants');

/**
 * Pure function to evaluate the cursor-exit rule for disengaging.
 *
 * @param {Object} params
 * @param {string} params.mode - Current mode ('engaged', 'following', 'hidden').
 * @param {boolean} params.isCtrlDown - Whether Ctrl is physically down.
 * @param {{ x: number, y: number }} params.cursor - Current cursor screen point.
 * @param {{ x: number, y: number, width: number, height: number }} params.windowBounds - Current window rectangle.
 * @param {{ x: number, y: number }} [params.anchorCursor] - Cursor position at engage or when last inside the window.
 * @param {number} params.now - Current timestamp (ms).
 * @param {number} [params.engageTime=0] - Timestamp when engage/submit/Alt+N happened (for grace period).
 * @param {number} [params.lastTypingTime=0] - Timestamp of most recent keyboard input (for typing guard).
 * @param {number} [params.margin=CURSOR_EXIT_MARGIN] - Margin around window (12 px).
 * @param {number} [params.minDelta=CURSOR_EXIT_MIN_DELTA] - Minimum distance moved since anchor (24 px).
 * @param {number} [params.typingGuardMs=TYPING_GUARD_MS] - Duration of typing guard (1500 ms).
 * @param {number} [params.gracePeriodMs=GRACE_PERIOD_MS] - Duration of grace period (400 ms).
 * @returns {boolean} Whether the window should disengage to following.
 */
function shouldDisengage({
  mode,
  isCtrlDown,
  cursor,
  windowBounds,
  anchorCursor,
  now,
  engageTime = 0,
  lastTypingTime = 0,
  margin = CURSOR_EXIT_MARGIN,
  minDelta = CURSOR_EXIT_MIN_DELTA,
  typingGuardMs = TYPING_GUARD_MS,
  gracePeriodMs = GRACE_PERIOD_MS
}) {
  // 1. Applies only while engaged
  if (mode !== 'engaged') return false;

  // 2. Applies only when Ctrl is not held
  if (isCtrlDown) return false;

  // 3. Grace period: ignore rule for 400 ms after engage, submit, or Alt+N
  if (now - engageTime < gracePeriodMs) return false;

  // 4. Typing guard: do not disengage if key input was observed in the last 1500 ms
  if (now - lastTypingTime < typingGuardMs) return false;

  // 5. Grown window rectangle by margin (12 px)
  const isInsideGrownRect = (
    cursor.x >= windowBounds.x - margin &&
    cursor.x <= windowBounds.x + windowBounds.width + margin &&
    cursor.y >= windowBounds.y - margin &&
    cursor.y <= windowBounds.y + windowBounds.height + margin
  );

  if (isInsideGrownRect) return false;

  // 6. Minimum movement delta (24 px) since engage or since last inside window
  if (anchorCursor) {
    const dx = cursor.x - anchorCursor.x;
    const dy = cursor.y - anchorCursor.y;
    const dist = Math.hypot(dx, dy);
    if (dist < minDelta) return false;
  }

  return true;
}

module.exports = {
  shouldDisengage
};
