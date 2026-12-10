<div align="center">

<img src="docs/banner.svg" alt="EXM v2.8 — Stockfish 19 Studio" width="100%" />

<br />

[![Version](https://img.shields.io/badge/Version-2.9.0-00f59b?style=for-the-badge&logo=googlechrome&logoColor=0b0e13)](manifest.json)
[![Engine](https://img.shields.io/badge/Engine-Stockfish%2019%20NNUE-00d4ff?style=for-the-badge)](engine/)
[![Platforms](https://img.shields.io/badge/Platforms-Chess.com%20%7C%20Lichess.org-f5c451?style=for-the-badge)](content.js)
[![Manifest](https://img.shields.io/badge/Manifest-V3%20Zero--Build-c47aff?style=for-the-badge)](manifest.json)

**A studio-grade Stockfish 19 chess overlay, Auto Brain humanizer, premove engine, opening trap book, and ad-free local Game Review for `chess.com` and `lichess.org`.**

</div>

---

## Why EXM?

| Module | What it does |
| :--- | :--- |
| **⚡ Stockfish 19 NNUE Engine** | Local WebAssembly worker with `readyok` gating, crash auto-recovery, configurable Hash (`64–512 MB`), `ucinewgame` resets, `UCI_Chess960`, `position startpos moves` (real 3-fold repetition & 50-move awareness), and optional Syzygy 7-piece tablebase lookups. |
| **📊 Studio Game Review** | Instant, ad-free local review right inside the floating HUD: **SVG accuracy rings**, estimated Elo & ACPL, gradient eval graph with live playhead, coach verdict cards, transport controls (`⏮ ◀ ▶ ⏭ ⚡ Key`), keyboard stepping (`←`/`→`, `Shift+←`/`→`), one-click **Lichess Analysis ↗**, and annotated PGN export. |
| **🧠 Auto Brain & Time Fix** | Dynamically budgets think-time from your live clock and board phase (`book`, `snap`, `cruise`, `deep think`, `clutch`, `time-save`, `panic`), locks `#1` on critical positions, and uses right-skewed log-normal timing. |
| **🖱️ Human-Like Execution** | Cubic Bezier mouse arcs with micro-jitter & occasional overshoot, Fitts's Law distance-scaled speed, passive real-cursor tracking, per-game drag/click bias, instant mid-drag abort on manual takeover, and a **Safe Assist Mode** toggle that blocks all synthetic clicks. |
| **🎯 Premoves & Opening Traps** | Queues expected replies (`pv[1]`) on the opponent's turn, includes built-in repertoires (**Vienna**, **Evans**, **Fried Liver**, **London**, **Stafford**, **Englund**) plus a live-validated **Custom PGN** importer. |
| **🎨 Closed Shadow DOM UI** | 5 studio themes (**Obsidian Neon**, **Midnight Gold**, **Cyber Violet**, **Blood Moon**, **Chess.com Stealth**), live W/L/D session strip, tapered SVG arrows, and instant in-place preset switching. |

---

## Hotkeys

| Shortcut | Action |
| :---: | :--- |
| `Alt + H` | **Boss Key** — hides panel, arrows, eval bar & pauses Auto-Play |
| `Alt + A` | Toggle **Auto-Play** on/off |
| `Alt + X` | Show / hide the floating EXM panel |
| `Alt` / `V` | Hold to peek (when *Hold to peek* is enabled) |
| `Esc` | Cancel any queued or in-flight Auto-Play / Premove immediately |
| `←` / `→` | Step through moves in **Game Review** (`Shift + ←/→` jumps to Key Moments) |

---

## Quick Start (Zero Build)

1. Clone the repository:
   ```bash
   git clone https://github.com/Vortexyyy/EXM.git
   ```
2. Open Chrome / Brave / Edge and go to `chrome://extensions`.
3. Enable **Developer mode** (top-right).
4. Click **Load unpacked** and select the `EXM` folder.
5. Open [chess.com](https://www.chess.com) or [lichess.org](https://lichess.org) — EXM attaches automatically.

---

## Architecture

```text
EXM/
├── manifest.json       # MV3 extension config (optional host permissions for Chessigma/Tablebase)
├── background.js       # Service worker: offscreen lifecycle, tab isolation, tablebase & export
├── offscreen.js        # Stockfish 19 NNUE host: MultiPV, Hash, readyok, crash recovery, review batching
├── content.js          # Closed Shadow DOM HUD, board readers, Auto Brain, human mouse, Game Review
├── popup.html / .js    # 3-tab control center (OVERLAY / AUTO-PLAY / ENGINE) + validated JSON backup
├── engine/             # Local Stockfish 19 NNUE WebAssembly binaries
├── docs/banner.svg     # Studio vector banner
└── tests/core.test.mjs # Node unit tests for chess core, PGN parser, opening book & review math
```

Run the pure chess & review unit tests with Node 18+:
```bash
node --test tests/core.test.mjs
```
