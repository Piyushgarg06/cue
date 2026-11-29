// Named dimensions and geometry constants for Cue v0.4
// Measured Gemini prompt-only pill: 440 x 54 px with 27 px radius at 67% zoom
const PILL_WIDTH = 440;
const PROMPT_HEIGHT = 54;
const PILL_HEIGHT = PROMPT_HEIGHT;
const PILL_RADIUS = 27;
const CURSOR_OFFSET = 16;

// Expanded answering panel dimensions: 440 x 560 px
const PANEL_WIDTH = 440;
const PANEL_HEIGHT = 560;

// High-precision animation timing (ms)
const GROW_DURATION_MS = 220; // Snappy appear
const SHRINK_DURATION_MS = 180; // Smooth collapse back into cursor
const EXPAND_DURATION_MS = 300; // Fluid downward expansion into conversation (ease-out)
const COLLAPSE_DURATION_MS = 220; // Swift collapse back to prompt pill

const CTRL_HOLD_THRESHOLD_MS = 250;

module.exports = {
  PILL_WIDTH,
  PROMPT_HEIGHT,
  PILL_HEIGHT,
  PILL_RADIUS,
  CURSOR_OFFSET,
  PANEL_WIDTH,
  PANEL_HEIGHT,
  GROW_DURATION_MS,
  SHRINK_DURATION_MS,
  EXPAND_DURATION_MS,
  COLLAPSE_DURATION_MS,
  CTRL_HOLD_THRESHOLD_MS
};
