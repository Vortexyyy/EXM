// EXM v2.8 background: owns the offscreen document (Stockfish 19 live & local ad-free game review),
// tab lifecycle/isolation, optional Syzygy tablebase lookup, and optional Chessigma export.
const OFFSCREEN_URL = "offscreen.html";
const CHESSIGMA_API = "https://www.chessigma.com/public-api/v1";
const TABLEBASE_API = "https://tablebase.lichess.ovh/standard";
const EXPLORER_API = "https://explorer.lichess.ovh/lichess";
let creating = null;
let activeChessTabId = null;

async function hasOffscreen() {
  if (chrome.runtime.getContexts) {
    const ctx = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
    return ctx.length > 0;
  }
  return chrome.offscreen.hasDocument();
}

async function ensureOffscreen() {
  if (await hasOffscreen()) return;
  if (!creating) {
    creating = chrome.offscreen
      .createDocument({
        url: OFFSCREEN_URL,
        reasons: ["WORKERS"],
        justification: "Run the Stockfish 19 engine in a Web Worker",
      })
      .finally(() => (creating = null));
  }
  await creating;
}

// The offscreen listener can lag a beat behind createDocument resolving.
async function sendToOffscreen(msg, tries = 20) {
  for (let i = 0; i < tries; i++) {
    try {
      return await chrome.runtime.sendMessage(msg);
    } catch (e) {
      if (!String(e).includes("Receiving end does not exist")) throw e;
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  throw new Error("Engine page never came up");
}

async function openOnChessigma(tabId, pgn) {
  try {
    const res = await fetch(`${CHESSIGMA_API}/game`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pgn }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const url = data.url || (data.gameId ? `https://www.chessigma.com/games/${data.gameId}` : null);
    if (!url) throw new Error("No URL returned");
    chrome.tabs.create({ url, active: true });
    chrome.tabs.sendMessage(tabId, { type: "exm-chessigma-opened", url }).catch(() => {});
  } catch (e) {
    chrome.tabs.sendMessage(tabId, { type: "exm-chessigma-opened", error: String(e?.message || e) }).catch(() => {});
  }
}

async function queryTablebase(tabId, id, fen) {
  try {
    const res = await fetch(`${TABLEBASE_API}?fen=${encodeURIComponent(fen)}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    chrome.tabs.sendMessage(tabId, { type: "exm-tablebase-result", id, fen, data }).catch(() => {});
  } catch (e) {
    chrome.tabs.sendMessage(tabId, { type: "exm-tablebase-result", id, fen, error: String(e?.message || e) }).catch(() => {});
  }
}

async function queryExplorer(tabId, id, fen) {
  try {
    const res = await fetch(`${EXPLORER_API}?fen=${encodeURIComponent(fen)}&ratings=2000,2200,2500&speeds=blitz,rapid,classical`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    chrome.tabs.sendMessage(tabId, { type: "exm-explorer-result", id, fen, data }).catch(() => {});
  } catch (e) {
    chrome.tabs.sendMessage(tabId, { type: "exm-explorer-result", id, fen, error: String(e?.message || e) }).catch(() => {});
  }
}

chrome.tabs.onRemoved.addListener((tabId) => {
  if (activeChessTabId === tabId) activeChessTabId = null;
  hasOffscreen()
    .then((exists) => {
      if (exists) {
        sendToOffscreen({ target: "exm-offscreen", type: "stop", tabId }).catch(() => {});
      }
    })
    .catch(() => {});
});

chrome.tabs.onActivated.addListener(({ tabId }) => {
  activeChessTabId = tabId;
});

if (chrome.commands?.onCommand) {
  chrome.commands.onCommand.addListener((command) => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tabId = tabs?.[0]?.id || activeChessTabId;
      if (tabId) chrome.tabs.sendMessage(tabId, { type: "exm-command", command }).catch(() => {});
    });
  });
}

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.type === "exm-analyze" && sender.tab) {
    const tabId = sender.tab.id;
    const isActive = sender.tab.active || activeChessTabId === tabId;
    if (isActive) activeChessTabId = tabId;
    ensureOffscreen()
      .then(() =>
        sendToOffscreen({
          target: "exm-offscreen",
          type: "analyze",
          id: msg.id,
          fen: msg.fen,
          moves: Array.isArray(msg.moves) ? msg.moves : null,
          depth: msg.depth,
          movetime: msg.movetime || null,
          elo: msg.elo || null,
          hashMb: msg.hashMb || null,
          multiPv: msg.multiPv || 3,
          threads: msg.threads || null,
          is960: !!msg.is960,
          emitMs: msg.emitMs || null,
          minEmitDepth: msg.minEmitDepth || null,
          priority: isActive ? 1 : 0,
          tabId,
        })
      )
      .catch((e) =>
        chrome.tabs.sendMessage(tabId, { type: "exm-update", id: msg.id, error: String(e) }).catch(() => {})
      );
  } else if (msg?.type === "exm-stop" && sender.tab) {
    hasOffscreen()
      .then((exists) => {
        if (exists) sendToOffscreen({ target: "exm-offscreen", type: "stop", tabId: sender.tab.id }).catch(() => {});
      })
      .catch(() => {});
  } else if (msg?.type === "exm-new-game" && sender.tab) {
    hasOffscreen()
      .then((exists) => {
        if (exists) sendToOffscreen({ target: "exm-offscreen", type: "new-game", tabId: sender.tab.id }).catch(() => {});
      })
      .catch(() => {});
  } else if (msg?.type === "exm-tablebase" && sender.tab) {
    queryTablebase(sender.tab.id, msg.id, msg.fen);
  } else if (msg?.type === "exm-explorer" && sender.tab) {
    queryExplorer(sender.tab.id, msg.id, msg.fen);
  } else if (msg?.type === "exm-review" && sender.tab) {
    const tabId = sender.tab.id;
    ensureOffscreen()
      .then(() =>
        sendToOffscreen({
          target: "exm-offscreen",
          type: "review-batch",
          id: msg.id,
          positions: msg.positions,
          depth: msg.depth,
          tabId,
        })
      )
      .catch((e) =>
        chrome.tabs.sendMessage(tabId, { type: "exm-review-error", id: msg.id, error: String(e) }).catch(() => {})
      );
  } else if (msg?.type === "exm-review-cancel") {
    ensureOffscreen()
      .then(() => sendToOffscreen({ target: "exm-offscreen", type: "review-cancel", id: msg.id }))
      .catch(() => {});
  } else if (msg?.type === "exm-open-chessigma" && sender.tab) {
    openOnChessigma(sender.tab.id, msg.pgn);
  } else if (msg?.target === "exm-bg" && msg.type === "update") {
    chrome.tabs.sendMessage(msg.tabId, { ...msg, type: "exm-update" }).catch(() => {});
  } else if (msg?.target === "exm-bg" && msg.type === "review-progress") {
    chrome.tabs.sendMessage(msg.tabId, { ...msg, type: "exm-review-progress" }).catch(() => {});
  } else if (msg?.target === "exm-bg" && msg.type === "review-done") {
    chrome.tabs.sendMessage(msg.tabId, { ...msg, type: "exm-review-done" }).catch(() => {});
  }
});
