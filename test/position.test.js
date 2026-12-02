const test = require('node:test');
const assert = require('node:assert/strict');
const { computePosition, computeHeightLimit, getPreExtensionPosition, computeFitHeight } = require('../src/position');
const { PILL_WIDTH, PILL_HEIGHT, CURSOR_OFFSET, PANEL_WIDTH, PANEL_HEIGHT, MAX_PANEL_HEIGHT, MIN_PANEL_HEIGHT, LIMIT_MARGIN, MAX_SCREEN_HEIGHT_RATIO } = require('../src/constants');

const DEFAULT_SIZE = { width: PILL_WIDTH, height: PILL_HEIGHT };
const PANEL_SIZE = { width: PANEL_WIDTH, height: PANEL_HEIGHT };
const DEFAULT_OFFSET = CURSOR_OFFSET;
const STD_WORK_AREA = { x: 0, y: 0, width: 1920, height: 1080 };

function rectContainsCursor(rect, cursor) {
  return (
    cursor.x >= rect.x &&
    cursor.x <= rect.x + rect.width &&
    cursor.y >= rect.y &&
    cursor.y <= rect.y + rect.height
  );
}

test('centre of workArea places pill at bottom-right of cursor', () => {
  const cursor = { x: 960, y: 540 };
  const pos = computePosition({
    cursor,
    size: DEFAULT_SIZE,
    workArea: STD_WORK_AREA,
    offset: DEFAULT_OFFSET
  });

  assert.equal(pos.x, cursor.x + DEFAULT_OFFSET);
  assert.equal(pos.y, cursor.y + DEFAULT_OFFSET);
  assert.equal(rectContainsCursor({ ...pos, ...DEFAULT_SIZE }, cursor), false);
});

test('all four edges position correctly without overlapping cursor', () => {
  // 1. Left edge: cursor at left border
  const leftCursor = { x: 0, y: 540 };
  const leftPos = computePosition({
    cursor: leftCursor,
    size: DEFAULT_SIZE,
    workArea: STD_WORK_AREA,
    offset: DEFAULT_OFFSET
  });
  assert.equal(leftPos.x, DEFAULT_OFFSET);
  assert.equal(rectContainsCursor({ ...leftPos, ...DEFAULT_SIZE }, leftCursor), false);

  // 2. Right edge: cursor near right border forces flip to left
  const rightCursor = { x: 1920, y: 540 };
  const rightPos = computePosition({
    cursor: rightCursor,
    size: DEFAULT_SIZE,
    workArea: STD_WORK_AREA,
    offset: DEFAULT_OFFSET
  });
  assert.equal(rightPos.x, rightCursor.x - DEFAULT_OFFSET - DEFAULT_SIZE.width);
  assert.equal(rectContainsCursor({ ...rightPos, ...DEFAULT_SIZE }, rightCursor), false);

  // 3. Top edge: cursor at top border
  const topCursor = { x: 960, y: 0 };
  const topPos = computePosition({
    cursor: topCursor,
    size: DEFAULT_SIZE,
    workArea: STD_WORK_AREA,
    offset: DEFAULT_OFFSET
  });
  assert.equal(topPos.y, DEFAULT_OFFSET);
  assert.equal(rectContainsCursor({ ...topPos, ...DEFAULT_SIZE }, topCursor), false);

  // 4. Bottom edge: cursor near bottom border forces flip above
  const bottomCursor = { x: 960, y: 1080 };
  const bottomPos = computePosition({
    cursor: bottomCursor,
    size: DEFAULT_SIZE,
    workArea: STD_WORK_AREA,
    offset: DEFAULT_OFFSET
  });
  assert.equal(bottomPos.y, bottomCursor.y - DEFAULT_OFFSET - DEFAULT_SIZE.height);
  assert.equal(rectContainsCursor({ ...bottomPos, ...DEFAULT_SIZE }, bottomCursor), false);
});

test('all four corners position and flip correctly', () => {
  // Top-left: fits bottom-right
  const tlCursor = { x: 0, y: 0 };
  const tlPos = computePosition({
    cursor: tlCursor,
    size: DEFAULT_SIZE,
    workArea: STD_WORK_AREA,
    offset: DEFAULT_OFFSET
  });
  assert.equal(tlPos.x, DEFAULT_OFFSET);
  assert.equal(tlPos.y, DEFAULT_OFFSET);
  assert.equal(rectContainsCursor({ ...tlPos, ...DEFAULT_SIZE }, tlCursor), false);

  // Top-right: flips left, fits below
  const trCursor = { x: 1920, y: 0 };
  const trPos = computePosition({
    cursor: trCursor,
    size: DEFAULT_SIZE,
    workArea: STD_WORK_AREA,
    offset: DEFAULT_OFFSET
  });
  assert.equal(trPos.x, trCursor.x - DEFAULT_OFFSET - DEFAULT_SIZE.width);
  assert.equal(trPos.y, DEFAULT_OFFSET);
  assert.equal(rectContainsCursor({ ...trPos, ...DEFAULT_SIZE }, trCursor), false);

  // Bottom-left: fits right, flips above
  const blCursor = { x: 0, y: 1080 };
  const blPos = computePosition({
    cursor: blCursor,
    size: DEFAULT_SIZE,
    workArea: STD_WORK_AREA,
    offset: DEFAULT_OFFSET
  });
  assert.equal(blPos.x, DEFAULT_OFFSET);
  assert.equal(blPos.y, blCursor.y - DEFAULT_OFFSET - DEFAULT_SIZE.height);
  assert.equal(rectContainsCursor({ ...blPos, ...DEFAULT_SIZE }, blCursor), false);

  // Bottom-right: flips left and flips above
  const brCursor = { x: 1920, y: 1080 };
  const brPos = computePosition({
    cursor: brCursor,
    size: DEFAULT_SIZE,
    workArea: STD_WORK_AREA,
    offset: DEFAULT_OFFSET
  });
  assert.equal(brPos.x, brCursor.x - DEFAULT_OFFSET - DEFAULT_SIZE.width);
  assert.equal(brPos.y, brCursor.y - DEFAULT_OFFSET - DEFAULT_SIZE.height);
  assert.equal(rectContainsCursor({ ...brPos, ...DEFAULT_SIZE }, brCursor), false);
});

test('second display with different origin and size', () => {
  const secondDisplayWorkArea = { x: 1920, y: -200, width: 2560, height: 1440 };

  // Centre of second display
  const cursor = { x: 1920 + 1280, y: -200 + 720 };
  const pos = computePosition({
    cursor,
    size: DEFAULT_SIZE,
    workArea: secondDisplayWorkArea,
    offset: DEFAULT_OFFSET
  });

  assert.equal(pos.x, cursor.x + DEFAULT_OFFSET);
  assert.equal(pos.y, cursor.y + DEFAULT_OFFSET);
  assert.equal(rectContainsCursor({ ...pos, ...DEFAULT_SIZE }, cursor), false);

  // Bottom right of second display
  const brCursor = { x: 1920 + 2560, y: -200 + 1440 };
  const brPos = computePosition({
    cursor: brCursor,
    size: DEFAULT_SIZE,
    workArea: secondDisplayWorkArea,
    offset: DEFAULT_OFFSET
  });

  assert.equal(brPos.x, brCursor.x - DEFAULT_OFFSET - DEFAULT_SIZE.width);
  assert.equal(brPos.y, brCursor.y - DEFAULT_OFFSET - DEFAULT_SIZE.height);
  assert.ok(brPos.x >= secondDisplayWorkArea.x);
  assert.ok(brPos.y >= secondDisplayWorkArea.y);
  assert.equal(rectContainsCursor({ ...brPos, ...DEFAULT_SIZE }, brCursor), false);
});

test('display smaller than the pill clamps to workArea without throwing', () => {
  const smallWorkArea = { x: 50, y: 50, width: 200, height: 30 };
  const cursor = { x: 100, y: 60 };

  const pos = computePosition({
    cursor,
    size: DEFAULT_SIZE,
    workArea: smallWorkArea,
    offset: DEFAULT_OFFSET
  });

  assert.equal(typeof pos.x, 'number');
  assert.equal(typeof pos.y, 'number');
  assert.equal(Number.isInteger(pos.x), true);
  assert.equal(Number.isInteger(pos.y), true);
  assert.equal(pos.x, smallWorkArea.x);
  assert.equal(pos.y, smallWorkArea.y);
});

test('grid property check: result is inside workArea and never contains cursor', () => {
  const stepX = 50;
  const stepY = 50;

  for (let x = STD_WORK_AREA.x; x <= STD_WORK_AREA.x + STD_WORK_AREA.width; x += stepX) {
    for (let y = STD_WORK_AREA.y; y <= STD_WORK_AREA.y + STD_WORK_AREA.height; y += stepY) {
      const cursor = { x, y };
      const pos = computePosition({
        cursor,
        size: DEFAULT_SIZE,
        workArea: STD_WORK_AREA,
        offset: DEFAULT_OFFSET
      });

      // Must return integer values
      assert.equal(Number.isInteger(pos.x), true, `x is not integer at ${x},${y}`);
      assert.equal(Number.isInteger(pos.y), true, `y is not integer at ${x},${y}`);

      // Window must stay strictly within workArea
      assert.ok(
        pos.x >= STD_WORK_AREA.x,
        `pos.x (${pos.x}) < workArea.x (${STD_WORK_AREA.x}) for cursor ${x},${y}`
      );
      assert.ok(
        pos.x + DEFAULT_SIZE.width <= STD_WORK_AREA.x + STD_WORK_AREA.width,
        `pos.x + width (${pos.x + DEFAULT_SIZE.width}) > workArea bounds for cursor ${x},${y}`
      );
      assert.ok(
        pos.y >= STD_WORK_AREA.y,
        `pos.y (${pos.y}) < workArea.y (${STD_WORK_AREA.y}) for cursor ${x},${y}`
      );
      assert.ok(
        pos.y + DEFAULT_SIZE.height <= STD_WORK_AREA.y + STD_WORK_AREA.height,
        `pos.y + height (${pos.y + DEFAULT_SIZE.height}) > workArea bounds for cursor ${x},${y}`
      );

      // Window rectangle must never contain the cursor point
      const contains = rectContainsCursor({ ...pos, ...DEFAULT_SIZE }, cursor);
      assert.equal(
        contains,
        false,
        `Window rect [${pos.x}, ${pos.y}, ${DEFAULT_SIZE.width}, ${DEFAULT_SIZE.height}] contains cursor (${x}, ${y})`
      );
    }
  }
});

test('expanded panel clamping: stays within workArea when extending near bottom edge', () => {
  // Cursor/window near bottom: y = 800 (800 + 560 = 1360 > 1080)
  const pos = computePosition({
    cursor: { x: 500, y: 800 },
    size: PANEL_SIZE,
    workArea: STD_WORK_AREA,
    offset: 0
  });

  assert.ok(pos.y + PANEL_HEIGHT <= STD_WORK_AREA.y + STD_WORK_AREA.height, `y + height (${pos.y + PANEL_HEIGHT}) exceeds workArea height`);
  assert.ok(pos.y >= STD_WORK_AREA.y, `y (${pos.y}) is negative`);
});

test('expanded panel clamping: stays within workArea when extending near right edge', () => {
  // Window near right edge: x = 1700 (1700 + 440 = 2140 > 1920)
  const pos = computePosition({
    cursor: { x: 1700, y: 200 },
    size: PANEL_SIZE,
    workArea: STD_WORK_AREA,
    offset: 0
  });

  assert.ok(pos.x + PANEL_WIDTH <= STD_WORK_AREA.x + STD_WORK_AREA.width, `x + width (${pos.x + PANEL_WIDTH}) exceeds workArea width`);
  assert.ok(pos.x >= STD_WORK_AREA.x, `x (${pos.x}) is negative`);
});

test('expanded panel clamping: stays within workArea at bottom-right corner', () => {
  const pos = computePosition({
    cursor: { x: 1900, y: 1000 },
    size: PANEL_SIZE,
    workArea: STD_WORK_AREA,
    offset: 0
  });

  assert.ok(pos.x >= STD_WORK_AREA.x);
  assert.ok(pos.x + PANEL_WIDTH <= STD_WORK_AREA.x + STD_WORK_AREA.width);
  assert.ok(pos.y >= STD_WORK_AREA.y);
  assert.ok(pos.y + PANEL_HEIGHT <= STD_WORK_AREA.y + STD_WORK_AREA.height);
});

test('expanded panel clamping: preserves top-left anchor when panel fits within workArea', () => {
  const currentX = 200;
  const currentY = 150;
  const pos = computePosition({
    cursor: { x: currentX, y: currentY },
    size: PANEL_SIZE,
    workArea: STD_WORK_AREA,
    offset: 0
  });

  assert.equal(pos.x, currentX);
  assert.equal(pos.y, currentY);
});

test('expanded panel clamping: handles second display with custom workArea offset', () => {
  const secondMonitorWorkArea = { x: 1920, y: 50, width: 1920, height: 1080 };
  const pos = computePosition({
    cursor: { x: 3700, y: 900 },
    size: PANEL_SIZE,
    workArea: secondMonitorWorkArea,
    offset: 0
  });

  assert.ok(pos.x >= secondMonitorWorkArea.x);
  assert.ok(pos.x + PANEL_WIDTH <= secondMonitorWorkArea.x + secondMonitorWorkArea.width);
  assert.ok(pos.y >= secondMonitorWorkArea.y);
  assert.ok(pos.y + PANEL_HEIGHT <= secondMonitorWorkArea.y + secondMonitorWorkArea.height);
});

test('height limit: calculates space below window top clamped to MAX_PANEL_HEIGHT and strictly under half screen height', () => {
  // On 1080p display: half = 540, maxScreenRatio (0.45) = 486, MAX_PANEL_HEIGHT = 360 -> limit = 360
  const limitTop = computeHeightLimit({
    windowTop: 100,
    workArea: STD_WORK_AREA,
    maxPanelHeight: MAX_PANEL_HEIGHT,
    margin: LIMIT_MARGIN,
    maxScreenRatio: MAX_SCREEN_HEIGHT_RATIO
  });
  assert.equal(limitTop, 360);
  assert.ok(limitTop < STD_WORK_AREA.height / 2);

  // On 150%-scaled 1280x752 laptop display: half = 376, 0.45 * 752 = 338 < 360 -> limit = 338
  const scaledWorkArea = { x: 0, y: 0, width: 1280, height: 752 };
  const limitScaled = computeHeightLimit({
    windowTop: 40,
    workArea: scaledWorkArea,
    maxPanelHeight: MAX_PANEL_HEIGHT,
    margin: LIMIT_MARGIN,
    maxScreenRatio: MAX_SCREEN_HEIGHT_RATIO
  });
  assert.equal(limitScaled, 338);
  assert.ok(limitScaled < scaledWorkArea.height / 2);

  // Window near bottom: y = 850 on 1080p -> space below is (1080 - 850 - 8) = 222 < 360 -> limit = 222
  const limitBottom = computeHeightLimit({
    windowTop: 850,
    workArea: STD_WORK_AREA,
    maxPanelHeight: MAX_PANEL_HEIGHT,
    margin: LIMIT_MARGIN,
    maxScreenRatio: MAX_SCREEN_HEIGHT_RATIO
  });
  assert.equal(limitBottom, 222);
});

test('pre-extension shift: moves window up once before animation if MIN_PANEL_HEIGHT cannot fit', () => {
  // Window at y = 900: 900 + 240 + 8 = 1148 > 1080 -> cannot fit min 240px
  const res = getPreExtensionPosition({
    bounds: { x: 500, y: 900, width: 440 },
    workArea: STD_WORK_AREA,
    minPanelHeight: MIN_PANEL_HEIGHT,
    margin: LIMIT_MARGIN
  });

  assert.equal(res.shifted, true);
  // Shifted position allows minPanelHeight (240) + margin (8) to fit within workArea
  assert.ok(res.y + MIN_PANEL_HEIGHT + LIMIT_MARGIN <= STD_WORK_AREA.y + STD_WORK_AREA.height);
  assert.equal(res.y, (1080 - MIN_PANEL_HEIGHT - LIMIT_MARGIN)); // 832

  // Window at y = 200: 200 + 240 + 8 = 448 <= 1080 -> fits comfortably without shifting
  const resFit = getPreExtensionPosition({
    bounds: { x: 500, y: 200, width: 440 },
    workArea: STD_WORK_AREA,
    minPanelHeight: MIN_PANEL_HEIGHT,
    margin: LIMIT_MARGIN
  });

  assert.equal(resFit.shifted, false);
  assert.equal(resFit.y, 200);
});

test('computeFitHeight: unifies live and reopen conversion, clamping, and grow-only behavior', () => {
  // Short answer (100 CSS px at 0.67 zoom -> 67 px + 70 + 16 = 153 px)
  const shortH = computeFitHeight({
    contentCssHeight: 100,
    collapsedHeight: 70,
    bottomPadding: 16,
    zoomFactor: 0.67,
    limit: 338,
    currentFitHeight: 70,
    growOnly: true
  });
  assert.equal(shortH, 153);

  // Reopen produces the exact same height without forcing MIN_PANEL_HEIGHT
  const reopenH = computeFitHeight({
    contentCssHeight: 100,
    collapsedHeight: 70,
    bottomPadding: 16,
    zoomFactor: 0.67,
    limit: 338,
    currentFitHeight: shortH,
    growOnly: true
  });
  assert.equal(reopenH, shortH);

  // Grow-only prevents shrinking while streaming
  const noShrinkH = computeFitHeight({
    contentCssHeight: 50,
    collapsedHeight: 70,
    bottomPadding: 16,
    zoomFactor: 0.67,
    limit: 338,
    currentFitHeight: 280,
    growOnly: true
  });
  assert.equal(noShrinkH, 280);

  // Long answer clamps strictly to limit (< half screen height)
  const longH = computeFitHeight({
    contentCssHeight: 1500,
    collapsedHeight: 70,
    bottomPadding: 16,
    zoomFactor: 0.67,
    limit: 338,
    currentFitHeight: 280,
    growOnly: true
  });
  assert.equal(longH, 338);
});
