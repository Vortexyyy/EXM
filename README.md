<p align="center">
  <img src="docs/banner.svg" alt="EXM — Local Stockfish 17.1 Analysis for chess.com" width="100%">
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Platform-Chromium%20MV3-0f172a?style=flat-square&logo=googlechrome&logoColor=34d399" alt="Chromium MV3">
  <img src="https://img.shields.io/badge/Engine-Stockfish%2017.1%20NNUE-0f172a?style=flat-square&logo=webassembly&logoColor=facc15" alt="Stockfish 17.1">
  <img src="https://img.shields.io/badge/Privacy-100%25%20Local-0f172a?style=flat-square&logo=shield&logoColor=22d3ee" alt="100% Local">
  <img src="https://img.shields.io/badge/License-GPL--3.0-0f172a?style=flat-square" alt="GPL-3.0">
</p>

<p align="center">
  <strong>Real-time, 100% local Stockfish 17.1 (NNUE) MultiPV analysis for chess.com.</strong><br>
  Zero servers. Zero telemetry. Instant top-3 lines and board arrows right inside Chromium.
</p>

<p align="center">
  <a href="#features">Features</a> •
  <a href="#installation">Installation</a> •
  <a href="#controls">Controls</a> •
  <a href="#architecture">Architecture</a> •
  <a href="#license">License</a>
</p>

---

> [!IMPORTANT]
> **Fair-Play Notice:** EXM is built for post-game analysis, puzzles, bot matches, and study. Using engine assistance in live or rated games violates chess.com's Fair Play Policy and can result in account closure.

## Features

| Feature | Details |
| --- | --- |
| **Stockfish 17.1 NNUE** | Full neural-network evaluation compiled to single-threaded WebAssembly (`MultiPV 3`). |
| **100% Local Execution** | Runs inside a dedicated MV3 Offscreen Web Worker — no external APIs, accounts, or analytics. |
| **Live Board Overlay** | Draws color-coded best-move arrows directly on `wc-chess-board` alongside a draggable eval panel. |
| **Smart Turn Detection** | Infers side-to-move from last-move highlights with check-legality fallback and manual flip. |
| **Configurable Depth** | Adjust search depth (`8`–`30`), toggle arrows, or restrict analysis to your turn only. |

## Installation

1. Clone or download this repository:
   ```bash
   git clone https://github.com/Vortexyyy/EXM.git
   ```
2. Open `chrome://extensions` (or `brave://extensions`) and enable **Developer mode**.
3. Click **Load unpacked** and select the cloned `EXM` directory.
4. Open a chess.com analysis board — the floating EXM panel appears automatically.

## Controls

| Surface | Action |
| --- | --- |
| **Toolbar Popup** | Toggle extension, floating panel, board arrows, only-on-my-turn mode, and depth (`8`–`30`). |
| **Floating Panel** | Drag by header to reposition · `-` to collapse · `×` to hide · Flip icon to switch side-to-move. |
| **Keyboard** | Press `Alt + X` to toggle panel visibility at any time. |

## Architecture

```mermaid
flowchart LR
  A["chess.com DOM<br/>(wc-chess-board)"] -->|MutationObserver + FEN| B["content.js"]
  B -->|Runtime Message| C["background.js<br/>(Service Worker)"]
  C -->|Offscreen API| D["offscreen.html / offscreen.js"]
  D -->|Web Worker| E["Stockfish 17.1 WASM<br/>(MultiPV 3)"]
  E -->|Streaming Eval & Lines| B
  B -->|SVG Arrows + Panel| A
```

## License

Stockfish is licensed under **GPL-3.0** (see [`engine/LICENSE-stockfish.txt`](engine/LICENSE-stockfish.txt)). EXM is distributed under the same license. Not affiliated with or endorsed by chess.com.
