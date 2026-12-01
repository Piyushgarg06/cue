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

// Expanded answering panel dimensions: 440 x 560 px (fallback)
const PANEL_WIDTH = 440;
const PANEL_HEIGHT = 560;

// Fit-to-result extension and limit constants (Fix Brief 3 & 4)
const MAX_PANEL_HEIGHT = 720;
const MIN_PANEL_HEIGHT = 360;
const DEFAULT_FALLBACK_HEIGHT = 560;
const QUERY_PEEK = 120;
const BOTTOM_PADDING = 16;
const LIMIT_MARGIN = 8;
const ZOOM_FACTOR = 0.67;

// Adaptive height polling constants
const HEIGHT_POLL_FAST_MS = 120; // Fast poll for 2s after change, submit, restore, or navigation
const HEIGHT_POLL_SLOW_MS = 500; // Slow poll while waiting below limit
const HEIGHT_POLL_FAST_WINDOW_MS = 2000;
const HEIGHT_POLL_TIMEOUT_MS = 1000;
const HEIGHT_POLL_INTERVAL_MS = HEIGHT_POLL_FAST_MS;
const HEIGHT_IDLE_TIMEOUT_MS = 5000;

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
const RETRACT_DURATION_MS = 240; // Retract upward to bar height (Phase 1)
const GLIDE_DURATION_MS = 200; // Shrink and glide into cursor center (Phase 2)
const TOTAL_HIDE_MAX_EXPANDED_MS = 450;
const TOTAL_HIDE_MAX_COLLAPSED_MS = 200;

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
  MAX_PANEL_HEIGHT,
  MIN_PANEL_HEIGHT,
  DEFAULT_FALLBACK_HEIGHT,
  QUERY_PEEK,
  BOTTOM_PADDING,
  LIMIT_MARGIN,
  ZOOM_FACTOR,
  HEIGHT_POLL_FAST_MS,
  HEIGHT_POLL_SLOW_MS,
  HEIGHT_POLL_FAST_WINDOW_MS,
  HEIGHT_POLL_TIMEOUT_MS,
  HEIGHT_POLL_INTERVAL_MS,
  HEIGHT_IDLE_TIMEOUT_MS,
  CURSOR_EXIT_MARGIN,
  CURSOR_EXIT_MIN_DELTA,
  TYPING_GUARD_MS,
  GRACE_PERIOD_MS,
  FONT_SCALE,
  GROW_DURATION_MS,
  SHRINK_DURATION_MS,
  EXPAND_DURATION_MS,
  COLLAPSE_DURATION_MS,
  RETRACT_DURATION_MS,
  GLIDE_DURATION_MS,
  TOTAL_HIDE_MAX_EXPANDED_MS,
  TOTAL_HIDE_MAX_COLLAPSED_MS,
  CTRL_HOLD_THRESHOLD_MS
};
