<div align="center">

<img src="docs/banner.svg" alt="EXM Banner" width="100%" />

# EXM v2.8 — Stockfish 19 Studio

**Premium chess overlay, Auto Brain humanized auto-play, premoves, opening traps, session stats & ad-free local game review for `chess.com` and `lichess.org`.**

![Manifest V3](https://img.shields.io/badge/Manifest-V3-00f59b?style=flat-square&logo=googlechrome&logoColor=111)
![Stockfish 19](https://img.shields.io/badge/Engine-Stockfish%2019%20NNUE-00d4ff?style=flat-square)
![Platforms](https://img.shields.io/badge/Platforms-Chess.com%20%7C%20Lichess.org-f5c451?style=flat-square)
![Version](https://img.shields.io/badge/Version-2.8.0-c47aff?style=flat-square)

</div>

---

## Highlights

| Feature | Description |
| :--- | :--- |
| **Auto Brain (Smart Limiter)** | Dynamically budgets think-time per move from your live clock and board phase (`book`, `snap`, `cruise`, `deep think`, `clutch`, `time-save`, `panic`) and locks `#1` on critical/defensive positions so it never throws a game. |
| **Human-Like Auto-Play** | Curved Bezier mouse movement with ease-in-out velocity, natural hover pauses, organic bell-curved timing, mixed drag-and-drop (~65%) and click-move-click (~35%), per-square landing jitter, and **Smart Manual Takeover** (clicking the board immediately cancels any queued move). |
| **Auto-Premove & Auto-Queue** | Queues Stockfish's expected reply (`pv[1]`) on the opponent's turn, and optionally clicks **New Game / Rematch** after a game finishes. |
| **Opening Trap Mode + Custom PGN** | Built-in repertoires (**Vienna Gambit**, **Evans Gambit**, **Fried Liver**, **London System**, **Stafford Gambit**, **Englund Gambit**) plus a **Custom PGN** importer for your own lines. |
| **Native Chess.com & Lichess Support** | Full board reading, flipped orientation detection, live eval bar, opponent threat arrow, tactical motif badges (`MATE`, `FORK`, `FREE PIECE`, `SAC`, `PROMO`, `CHECK`), and promotion handling on both sites. |
| **Ad-Free Local Game Review** | Instant Stockfish 19 game review directly inside the floating panel with accuracy %, estimated Elo, interactive eval graph, keyboard navigation (`←`/`→`, `Shift+←`/`→`), key moments filter, and annotated PGN export. |
| **Studio Glass UI & 5 Themes** | Closed Shadow DOM overlay with **Obsidian Neon**, **Midnight Gold**, **Cyber Violet**, **Blood Moon**, and **Chess.com Stealth** themes + live **W / L / D** session stats footer. |

---

## Hotkeys

| Shortcut | Action |
| :--- | :--- |
| `Alt + H` | **Boss Key** — instantly hides panel, arrows, eval bar & pauses Auto-Play |
| `Alt + A` | Toggle **Auto-Play** on/off |
| `Alt + X` | Show / hide the floating EXM panel |
| `Alt` / `V` | Hold to peek (when *Hold to peek* is enabled) |
| `Esc` | Cancel any queued Auto-Play / Premove immediately |

---

## Installation

1. Clone or download this repository:
   ```bash
   git clone https://github.com/Vortexyyy/EXM.git
   ```
2. Open Chrome / Brave / Edge and navigate to `chrome://extensions`.
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the `EXM` folder.
5. Open [chess.com](https://www.chess.com) or [lichess.org](https://lichess.org) — EXM attaches automatically.

---

## Architecture

- `manifest.json` — Manifest V3 extension config targeting `chess.com` and `lichess.org`.
- `offscreen.html` / `offscreen.js` — Hosts the local Stockfish 19 NNUE WebAssembly worker (`engine/`) with `readyok` gating, crash auto-recovery, configurable Hash, `ucinewgame`, `UCI_Chess960`, and `position startpos moves` support.
- `background.js` — Service worker managing the offscreen engine lifecycle and tab message routing.
- `content.js` — Closed Shadow DOM Studio UI, board readers (Chess.com + Lichess), Auto Brain limiter, curved-path Auto-Play & Premoves, Opening Trap book, Session Stats, and Game Review renderer.
- `popup.html` / `popup.js` — 3-tab control center (`OVERLAY`, `AUTO-PLAY`, `ENGINE`) synced via `chrome.storage.local`.
