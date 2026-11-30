// Named dimensions and geometry constants for Cue
// Single source of truth for all sizing, insets, rules, and timings

const BAR_INSET = 8; // Equal inset around the prompt bar in window pixels
const PROMPT_HEIGHT = 54; // Natural Gemini prompt bar height at 67% zoom
const COLLAPSED_HEIGHT = PROMPT_HEIGHT + (2 * BAR_INSET); // 70 px
const PILL_WIDTH = 440;
const PILL_HEIGHT = COLLAPSED_HEIGHT;

// Concentric radii: Window radius = Bar radius + Inset
const BAR_RADIUS = 27;
const WINDOW_RADIUS = BAR_RADIUS + BAR_INSET; // 35 px
const PILL_RADIUS = WINDOW_RADIUS;
const PANEL_RADIUS = 20;

const CURSOR_OFFSET = 16;

// Expanded answering panel dimensions: 440 x 560 px
const PANEL_WIDTH = 440;
const PANEL_HEIGHT = 560;

// Cursor-exit rule constants (pure function, single place)
const CURSOR_EXIT_MARGIN = 12; // 12 px margin beyond window rectangle
const CURSOR_EXIT_MIN_DELTA = 24; // 24 px minimum movement since engage or inside
const TYPING_GUARD_MS = 1500; // 1500 ms typing guard against disengage
const GRACE_PERIOD_MS = 400; // 400 ms grace period after engage, submit, or Alt+N

// Typography scaling
const FONT_SCALE = 1.1; // 10% larger font size for input, placeholder, query, and response

// High-precision animation timing (ms)
const GROW_DURATION_MS = 220; // Snappy appear
const SHRINK_DURATION_MS = 180; // Smooth collapse back into cursor
const EXPAND_DURATION_MS = 300; // Fluid downward expansion (ease-out)
const COLLAPSE_DURATION_MS = 220; // Swift collapse back to prompt pill

const CTRL_HOLD_THRESHOLD_MS = 250;

module.exports = {
  BAR_INSET,
  PROMPT_HEIGHT,
  COLLAPSED_HEIGHT,
  PILL_WIDTH,
  PILL_HEIGHT,
  BAR_RADIUS,
  WINDOW_RADIUS,
  PILL_RADIUS,
  PANEL_RADIUS,
  CURSOR_OFFSET,
  PANEL_WIDTH,
  PANEL_HEIGHT,
  CURSOR_EXIT_MARGIN,
  CURSOR_EXIT_MIN_DELTA,
  TYPING_GUARD_MS,
  GRACE_PERIOD_MS,
  FONT_SCALE,
  GROW_DURATION_MS,
  SHRINK_DURATION_MS,
  EXPAND_DURATION_MS,
  COLLAPSE_DURATION_MS,
  CTRL_HOLD_THRESHOLD_MS
};
