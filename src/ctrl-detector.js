let GetAsyncKeyState = null;

try {
  const koffi = require('koffi');
  const user32 = koffi.load('user32.dll');
  GetAsyncKeyState = user32.func('short __stdcall GetAsyncKeyState(int vKey)');
} catch (err) {
  // Graceful fallback if FFI fails
  GetAsyncKeyState = null;
}

const VK_CONTROL = 0x11;
const VK_MENU = 0x12; // Alt
const VK_LWIN = 0x5B;
const VK_RWIN = 0x5C;

function isKeyDown(vk) {
  if (!GetAsyncKeyState) return false;
  try {
    // Highest bit set means key is currently down
    return (GetAsyncKeyState(vk) & 0x8000) !== 0;
  } catch {
    return false;
  }
}

/**
 * Checks if the Ctrl key is physically pressed down.
 * @returns {boolean}
 */
function isCtrlDown() {
  return isKeyDown(VK_CONTROL);
}

/**
 * Checks if Windows + Alt are physically pressed down together.
 * @returns {boolean}
 */
function isWinAltDown() {
  return (isKeyDown(VK_LWIN) || isKeyDown(VK_RWIN)) && isKeyDown(VK_MENU);
}

module.exports = {
  isCtrlDown,
  isWinAltDown
};
