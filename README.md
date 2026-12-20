<div align="center">

# Cue

**A compact, cursor-attached prompt bar for Windows that stays out of your screen shares.**

<p>
  <img alt="Platform" src="https://img.shields.io/badge/platform-Windows%2010%202004%2B%20%7C%2011-1c1c1e?style=flat-square&labelColor=0e0e10">
  <img alt="Electron" src="https://img.shields.io/badge/electron-45.5-1c1c1e?style=flat-square&labelColor=0e0e10">
  <img alt="Tests" src="https://img.shields.io/badge/tests-40%20passing-1c1c1e?style=flat-square&labelColor=0e0e10">
  <img alt="Release" src="https://img.shields.io/badge/release-v0.1.0-1c1c1e?style=flat-square&labelColor=0e0e10">
</p>

<br>

[![Cue Launch Film — On your screen, not on theirs.](final_ad/poster.jpg)](final_ad/cue-launch-film.mp4)

**[Watch the Launch Film (`cue-launch-film.mp4`, 44 s · 1080p60)](final_ad/cue-launch-film.mp4)** · [Raw Video Download](https://github.com/Piyushgarg06/cue/raw/main/final_ad/cue-launch-film.mp4) · [Releases](https://github.com/Piyushgarg06/cue/releases)

*Score: Frédéric Chopin — Étude in A minor, Op. 25, No. 11 ("Winter Wind"), performed by Edward Neeman (Public Domain).*

</div>

---

## Overview

Cue is a small, frameless Windows desktop overlay built on Electron. Press **`Win + Alt`** and a compact prompt bar grows out of your mouse cursor, to the right. The bar renders only the prompt area of your chosen AI chat service (`gemini.google.com`) with surrounding navigation and chrome stripped via injected CSS.

While visible on your screen, Cue marks its window with `WDA_EXCLUDEFROMCAPTURE` (`win.setContentProtection(true)`), keeping it hidden from screen shares and recordings on Windows 10 (2004+) and Windows 11.

- Hold **`Ctrl`** (250 ms) to engage the window and give the prompt bar real keyboard and pointer focus.
- Submit with **`Enter`** and the window extends downward to fit the answer, up to a screen-safe limit (`<= 45%` of the display work area height).
- Move the cursor away and the window reattaches and follows the cursor again.
- Press **`Alt + N`** (while visible) to collapse back to the bar and start a new chat.
- Press **`Win + Alt`** again to retract upward and shrink back into the cursor.

> **Independent Project Notice:** Cue is an independent open-source project and is not an official Google product. Cue does not proxy prompts or read message text. Please follow your workplace, school, and meeting policies before using any AI assistant during a call.

---

## Controls & Shortcuts

| Input | Scope | Action |
| :--- | :--- | :--- |
| **`Win + Alt`** | Global | Toggle show / hide. Reopens expanded if a conversation was open when hidden. |
| **Hold `Ctrl`** (≥ 250 ms) | While visible | Engage: stop following, enable pointer input, focus the prompt bar. |
| **`Enter`** | While engaged | Submit prompt and begin extending downward to fit the response. |
| **`Shift + Enter`** | While engaged | Insert a newline without submitting. |
| **`Esc`** | While engaged | Disengage and resume following the cursor (keeps conversation open). |
| **`Alt + N`** | While visible | Collapse to the bar and navigate to a new chat (unregistered while hidden). |
| **System Tray** | Global | **Show / Hide (Win+Alt)**, **New Chat (Alt+N)**, **Quit**. |

`Win + Alt` is detected via edge-triggered native key state polling (`user32.dll` `GetAsyncKeyState`) because Electron's `globalShortcut.register` does not accept modifier-only accelerators.

---

## Architecture & State Model

Cue uses a single pure state machine ([`src/state.js`](src/state.js)) with an orthogonal `expanded` flag, paired with a pure cursor-exit evaluator ([`src/cursor-exit.js`](src/cursor-exit.js)) and a single animation loop ([`src/follower.js`](src/follower.js)).

```mermaid
stateDiagram-v2
    [*] --> hidden
    hidden --> following: Win + Alt
    following --> engaged: Hold Ctrl (250 ms)
    engaged --> following: Cursor Exit / Esc
    following --> closing: Win + Alt
    engaged --> closing: Win + Alt
    closing --> hidden: ANIM_DONE
    closing --> following: Win + Alt (reverses mid-flight)
```

| Mechanism | Behavior |
| :--- | :--- |
| **Fit-to-result extension** | On submit, the window immediately extends to `QUERY_PEEK` (`90 px`), then polls the results container's `scrollHeight` and eases smoothly toward the content height (grow-only while streaming). |
| **Cursor-exit disengage** | While engaged with `Ctrl` released, disengages only when the cursor leaves the window expanded by `12 px`, has moved at least `24 px`, no key input occurred within `1500 ms`, and the `400 ms` grace period has elapsed. |
| **Two-phase close** | If expanded, retracts upward to bar height (`240 ms`), then shrinks into a capsule and glides into the live cursor position (`200 ms`). Pressing `Win + Alt` mid-close reverses smoothly from the current bounds. |
| **Display clamping** | [`src/position.js`](src/position.js) flips and clamps against the active display's `workArea` (including multi-monitor setups with negative or offset origins) and shifts upward once *before* extending if `MIN_PANEL_HEIGHT` cannot fit below the top edge. |
| **Pointer theme matching** | [`src/pointer-theme.js`](src/pointer-theme.js) inspects the Windows pointer appearance and adapts the overlay tone for contrast against light, dark, inverted, or custom cursors. |

---

## Geometry & Timing

All dimensions, radii, polling intervals, and durations live in a single source of truth: [`src/constants.js`](src/constants.js).

| Constant | Value | Purpose |
| :--- | :--- | :--- |
| `PILL_WIDTH` / `PANEL_WIDTH` | `440 px` | Fixed overlay width |
| `BAR_INSET` | `8 px` | Equal padding on all four sides of the collapsed prompt bar |
| `PROMPT_HEIGHT` | `54 px` | Natural prompt bar height at `0.67` zoom |
| `COLLAPSED_HEIGHT` | `70 px` | `PROMPT_HEIGHT + 2 × BAR_INSET` |
| `BAR_RADIUS` / `WINDOW_RADIUS` | `27 px` / `35 px` | Concentric rounded corners (`BAR_RADIUS + BAR_INSET`) |
| `PANEL_RADIUS` | `20 px` | Expanded panel corner radius |
| `ZOOM_FACTOR` | `0.67` | Locked provider page zoom (reset to `1.0` on Google sign-in pages) |
| `MIN_PANEL_HEIGHT` | `240 px` | Minimum pre-extension vertical clearance |
| `MAX_PANEL_HEIGHT` | `360 px` | Hard cap on expanded height |
| `MAX_SCREEN_HEIGHT_RATIO` | `0.45` | Guarantees final height stays below half the screen height |
| `GROW_DURATION_MS` / `SHRINK_DURATION_MS` | `220 ms` / `180 ms` | Show / collapsed hide durations |
| `EXPAND_DURATION_MS` / `COLLAPSE_DURATION_MS` | `300 ms` / `220 ms` | Extend downward / collapse to bar durations |
| `RETRACT_DURATION_MS` / `GLIDE_DURATION_MS` | `240 ms` / `200 ms` | Two-phase close (total expanded hide `≤ 450 ms`) |
| `HEIGHT_POLL_FAST_MS` / `HEIGHT_POLL_SLOW_MS` | `120 ms` / `500 ms` | Adaptive height polling with backoff when layout calls exceed `30 ms` |

---

## Security, Privacy & Reliability

- **Sandboxed provider view:** The provider runs in an Electron `WebContentsView` with standard isolation enabled, no Node integration, and no custom user-agent or header spoofing.
- **Navigation allowlist:** Only approved hosts are allowed to load inside the view (`isHostAllowed` in [`src/provider.js`](src/provider.js)); downloads are cancelled via `will-download`.
- **Automatic sign-in fallback:** On launch, `isSignedIn()` performs a boolean check for the *presence* of Google session cookie names (`SID`, `__Secure-1PSID`, `__Secure-3PSID`, `SAPISID`, `__Secure-1PAPISID`) without ever reading cookie values. When signed out, Cue automatically opens Google Sign-In centered at `1.0` zoom unstyled, then restores `0.67` zoom and injected CSS after sign-in completes.
- **Minimal page inspection:** Aside from CSS injected via `insertCSS` / `removeInsertedCSS`, Cue executes only two read-only checks inside the page: a boolean prompt health check and a single numeric `scrollHeight` read for fit-to-result sizing. It never reads prompts, responses, or page text, and never injects synthetic clicks or keystrokes.
- **Network resilience:** Main-frame `did-fail-load` events (excluding benign `-3` `ERR_ABORTED`) trigger up to 3 bounded retries with `1 s / 2 s / 4 s` backoff, resetting on `did-finish-load`. Same-document navigations (`/app` → `/app/<chatId>`) preserve injected CSS to prevent mid-stream flashes.
- **Performance tuning:** Chromium anti-throttling flags (`CalculateNativeWinOcclusion` disabled, background timer/renderer throttling disabled) prevent Windows occlusion heuristics from starving a small, click-through overlay while keeping all security boundaries intact. `providers/gemini.css` avoids expensive substring selectors and applies `contain: layout style` and `overflow-anchor: none` to the chat history scroller.
- **Screen-share exclusion limits:** `WDA_EXCLUDEFROMCAPTURE` hides Cue from OS capture APIs (screen shares and software recordings on Windows 10 v2004+ / Windows 11). It cannot hide the window from physical cameras photographing the monitor, someone looking at your screen, Task Manager, or process-monitoring tools.

---

## Releases

All tagged builds and standalone Windows executables are published on the [GitHub Releases](https://github.com/Piyushgarg06/cue/releases) page.

### `v0.1.0` — Initial Public Release

| Asset | Size | SHA-256 | Purpose |
| :--- | :--- | :--- | :--- |
| **`Cue-Setup-0.1.0.exe`** | `116.35 MB` | `91D60DC08F99DD8E0CAB28A8EFE868BB96A56BA2F88F7E8938C07688E08FA1FA` | Windows installer (recommended — Start Menu / Desktop shortcuts and uninstaller). |
| **`Cue-0.1.0-portable.exe`** | `105.82 MB` | `D7066734D54481931835098EEFE49F9EC68F757D3169E8F4A1238BC2C9AFD4C7` | Standalone portable executable (run directly with no installation). |
| **`cue-launch-film.mp4`** | `2.11 MB` | — | Launch film (`1920×1080`, `60 fps`, `44.0 s`, H.264/AAC, `-13.7 LUFS`, `LRA 14.2 LU`). |

> **SmartScreen note:** Releases are currently unsigned. If Windows Defender SmartScreen appears on first launch, choose **More info → Run anyway**.

**Included in `v0.1.0`:**

- Cursor-attached frameless overlay summoned and dismissed with **`Win + Alt`**.
- Hidden from screen shares and recordings via `WDA_EXCLUDEFROMCAPTURE` (`win.setContentProtection(true)`).
- Fit-to-result downward extension with adaptive polling, grow-only streaming behavior, and `<= 45%` screen height cap.
- Cursor-exit auto-disengage with `12 px` margin, `24 px` delta, `1500 ms` typing guard, and `400 ms` grace period.
- Two-phase close animation (retract upward → shrink and glide into cursor) with smooth mid-flight reversal.
- **`Alt + N`** new-chat navigation with collapsed-state CSS restored automatically.
- Automatic Google Sign-In detection and unstyled `1.0`-zoom fallback when signed out.
- Bounded `did-fail-load` retry (`1 s / 2 s / 4 s`), same-document CSS preservation, and anti-throttling performance switches.
- Unit test suite: **`40/40` passing** (`npm test`).

---

## Installation & Development

### Requirements

- Windows 10 (version 2004 or newer) or Windows 11
- [Node.js](https://nodejs.org/) 22 or newer (developed and tested on Node `v24.15.0`)

### Quick Install (Windows)

Download **`Cue-Setup-0.1.0.exe`** (or the portable **`Cue-0.1.0-portable.exe`**) from the [latest release](https://github.com/Piyushgarg06/cue/releases/latest) and run it — no Node.js required.

### Build From Source

```powershell
git clone https://github.com/Piyushgarg06/cue.git
cd cue
npm install
npm start
```

To package your own Windows installer and portable executable into `dist/`:

```powershell
npm run dist
```

> **IDE terminal note:** If your editor sets `ELECTRON_RUN_AS_NODE=1` in its integrated terminal, clear it before launching Electron:
> ```powershell
> Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
> npm start
> ```

### Run Tests

```powershell
npm test
```

Latest verified result: **40 tests, 40 passed, 0 failed** (`node --test test/*.test.js`).

---

## Project Structure

```text
cue/
├── providers/
│   ├── gemini.css              # Restyled Gemini layout (bar pinned top, results below)
│   └── gemini-collapsed.css    # Collapsed-state rules hiding conversation area
├── src/
│   ├── constants.js            # Single source of truth for geometry, radii, polling, timing
│   ├── ctrl-detector.js        # Win+Alt toggle, Ctrl-hold polling, cursor-exit tracking
│   ├── cursor-exit.js          # Pure cursor-exit disengagement rule
│   ├── follower.js             # Cursor follow loop, fit-to-result polling, shared animator
│   ├── main.js                 # App lifecycle, single-instance lock, tray, shortcuts, switches
│   ├── pointer-theme.js        # Windows cursor theme detection
│   ├── position.js             # Multi-monitor flipping, clamping, and height-limit math
│   ├── provider.js             # Provider config, atomic settings I/O, host allowlist
│   ├── state.js                # Pure mode state machine
│   └── window.js               # Frameless window, WebContentsView, CSS, sign-in fallback
├── test/                       # 40 unit tests (node:test)
├── tools/                      # Dev-only measurement and baseline scripts (CUE_DEBUG=1)
└── final_ad/
    ├── cue-launch-film.mp4
    └── poster.jpg
```

---

## Credits & Attribution

- **Launch film music:** Frédéric Chopin, *Étude in A minor, Op. 25, No. 11 ("Winter Wind")*, performed by **Edward Neeman**, sourced from Wikimedia Commons (**Public Domain**).
- **Video specification:** `1920×1080`, `60 fps`, `44.000 s` (`2,640` frames), H.264 video + AAC audio, integrated loudness `-13.7 LUFS`, loudness range `14.2 LU`, peak `-1.5 dBFS`.
- Built with [Electron](https://www.electronjs.org/) and [koffi](https://koffi.dev/).
