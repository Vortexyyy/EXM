// EXM v2.8 engine host: runs Stockfish 19 NNUE for live analysis & batch game review.
// Supports readyok gating, crash auto-recovery, ucinewgame, configurable Hash/Threads,
// position startpos moves (for repetition/50-move awareness), UCI_Chess960, and movetime caps.
const ENGINE_SINGLE = "engine/stockfish-19-single.js";
const ENGINE_THREADED = "engine/stockfish-19.js";
const DEFAULT_EMIT_MS = 350;
const DEFAULT_MIN_EMIT_DEPTH = 10;

let worker = null;
let engineReady = false;
let current = null; // job being searched
let pending = null; // live job waiting for current search to stop or engine to be ready
let reviewQueue = null; // { id, tabId, depth, positions, index }
let searching = false;
let currentMultiPv = 3;
let currentLimitElo = null;
let currentHashMb = 128;
let currentThreads = 1;
let current960 = false;
let crashCount = 0;
let idleTimer = null;
const IDLE_SPINDOWN_MS = 10 * 60 * 1000;

function bumpIdleTimer() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (!searching && !reviewQueue && worker) {
      try { worker.terminate(); } catch {}
      worker = null;
      engineReady = false;
    }
  }, IDLE_SPINDOWN_MS);
}

function send(cmd) {
  if (worker) worker.postMessage(cmd);
}

function spawnWorker() {
  if (worker) {
    try {
      worker.terminate();
    } catch {}
  }
  engineReady = false;
  searching = false;
  currentMultiPv = 3;
  currentLimitElo = null;
  current960 = false;

  const useThreaded = typeof crossOriginIsolated !== "undefined" && crossOriginIsolated && currentThreads > 1;
  const engineUrl = useThreaded ? ENGINE_THREADED : ENGINE_SINGLE;
  worker = new Worker(engineUrl);
  worker.onmessage = (e) => onLine(String(e.data));
  worker.onerror = () => {
    crashCount++;
    if (crashCount <= 5) {
      const retryJob = current && !current.isReview ? current : pending;
      current = null;
      pending = retryJob || null;
      spawnWorker();
    }
  };

  send("uci");
  send("setoption name MultiPV value 3");
  send("setoption name Hash value " + currentHashMb);
  send("setoption name UCI_ShowWDL value true");
  if (useThreaded) {
    send("setoption name Threads value " + currentThreads);
  }
  send("isready");
}

spawnWorker();

function setMultiPv(n) {
  if (currentMultiPv === n) return;
  currentMultiPv = n;
  send("setoption name MultiPV value " + n);
}

function setHash(mb) {
  const clamped = Math.max(16, Math.min(512, Math.round(Number(mb) || 128)));
  if (currentHashMb === clamped) return;
  currentHashMb = clamped;
  send("setoption name Hash value " + clamped);
}

function setChess960(enabled) {
  const flag = !!enabled;
  if (current960 === flag) return;
  current960 = flag;
  send("setoption name UCI_Chess960 value " + (flag ? "true" : "false"));
}

function setEloLimit(elo) {
  if (elo == null) {
    if (currentLimitElo !== null) {
      currentLimitElo = null;
      send("setoption name UCI_LimitStrength value false");
    }
    return;
  }
  const clamped = Math.max(1320, Math.min(3190, Math.round(elo)));
  if (currentLimitElo === clamped) return;
  if (currentLimitElo === null) send("setoption name UCI_LimitStrength value true");
  currentLimitElo = clamped;
  send("setoption name UCI_Elo value " + clamped);
}

function analyze(job) {
  bumpIdleTimer();
  if (!worker) spawnWorker();
  // Don't let a background tab clobber an active tab's live search
  if (searching && current && !current.isReview && current.priority === 1 && job.priority === 0 && current.tabId !== job.tabId) {
    return;
  }
  if (!engineReady || reviewQueue) {
    pending = job;
    return;
  }
  if (searching) {
    pending = job; // newest position wins; anything queued before it is dropped
    send("stop");
  } else {
    setMultiPv(Math.max(1, Math.min(5, Number(job.multiPv) || 3)));
    start(job);
  }
}

function stopForTab(tabId) {
  if (pending && pending.tabId === tabId) pending = null;
  if (searching && current && !current.isReview && current.tabId === tabId) {
    send("stop");
  }
}

function resetNewGame() {
  if (!engineReady) return;
  if (searching) {
    send("stop");
  }
  send("ucinewgame");
  send("isready");
  engineReady = false;
}

function startReview(msg) {
  pending = null;
  reviewQueue = {
    id: msg.id,
    tabId: msg.tabId,
    depth: msg.depth || 12,
    positions: Array.isArray(msg.positions) ? msg.positions : [],
    index: 0,
  };
  if (!engineReady) return;
  if (searching) {
    send("stop");
  } else {
    advanceReview();
  }
}

function cancelReview(id) {
  if (!reviewQueue) return;
  if (id != null && reviewQueue.id !== id) return;
  reviewQueue = null;
  if (searching && current?.isReview) {
    send("stop");
  }
}

function advanceReview() {
  while (reviewQueue && reviewQueue.index < reviewQueue.positions.length) {
    const idx = reviewQueue.index;
    const item = reviewQueue.positions[idx];
    if (item.cached && item.cached.length) {
      reviewQueue.index++;
      emitReviewProgress(reviewQueue, idx, item.ply, item.fen, item.cached);
      continue;
    }
    setMultiPv(2);
    start({
      isReview: true,
      reviewId: reviewQueue.id,
      tabId: reviewQueue.tabId,
      id: reviewQueue.id,
      index: idx,
      ply: item.ply,
      fen: item.fen,
      depth: reviewQueue.depth,
    });
    return;
  }

  if (reviewQueue) {
    const doneQueue = reviewQueue;
    reviewQueue = null;
    setMultiPv(3);
    chrome.runtime
      .sendMessage({
        target: "exm-bg",
        type: "review-done",
        tabId: doneQueue.tabId,
        id: doneQueue.id,
      })
      .catch(() => {});
    if (pending) {
      const next = pending;
      pending = null;
      start(next);
    }
  }
}

function start(job) {
  if (!engineReady) {
    pending = job;
    return;
  }
  if (job.hashMb) setHash(job.hashMb);
  setChess960(job.is960);
  setEloLimit(job.isReview ? null : job.elo || null);
  current = {
    ...job,
    emitMs: job.emitMs || DEFAULT_EMIT_MS,
    minEmitDepth: job.minEmitDepth || DEFAULT_MIN_EMIT_DEPTH,
    lines: [],
    depthSeen: 0,
    seldepth: 0,
    nps: 0,
    hashfull: 0,
    lastEmit: 0,
  };
  searching = true;
  if (Array.isArray(job.moves) && job.moves.length > 0 && !job.isReview && !job.is960) {
    send("position startpos moves " + job.moves.join(" "));
  } else {
    send("position fen " + job.fen);
  }
  if (job.movetime && !job.isReview) {
    send(`go depth ${job.depth} movetime ${Math.max(120, Math.round(job.movetime))}`);
  } else {
    send("go depth " + job.depth);
  }
}

function onLine(line) {
  if (line === "readyok") {
    engineReady = true;
    crashCount = 0;
    if (reviewQueue && !searching) {
      advanceReview();
    } else if (pending && !searching) {
      const next = pending;
      pending = null;
      setMultiPv(3);
      start(next);
    }
    return;
  }

  if (line.startsWith("info") && line.includes(" pv ") && current) {
    if (line.includes("lowerbound") || line.includes("upperbound")) return;
    const depth = +(line.match(/ depth (\d+)/) || [])[1];
    const mpv = +((line.match(/ multipv (\d+)/) || [])[1] || 1);
    const score = line.match(/ score (cp|mate) (-?\d+)/);
    const pv = (line.match(/ pv (.+)$/) || [])[1];
    const npsM = line.match(/ nps (\d+)/);
    const hashM = line.match(/ hashfull (\d+)/);
    const sdM = line.match(/ seldepth (\d+)/);
    if (npsM) current.nps = +npsM[1];
    if (hashM) current.hashfull = +hashM[1];
    if (sdM) current.seldepth = Math.max(current.seldepth, +sdM[1]);
    if (!score || !pv) return;
    current.lines[mpv - 1] = { depth, type: score[1], value: +score[2], pv: pv.trim().split(/\s+/) };
    current.depthSeen = Math.max(current.depthSeen, depth);
    if (!current.isReview && current.depthSeen >= current.minEmitDepth) {
      const now = Date.now();
      if (now - current.lastEmit > current.emitMs) {
        current.lastEmit = now;
        emit(current, false);
      }
    }
  } else if (line.startsWith("bestmove")) {
    searching = false;
    const finished = current;
    current = null;

    if (finished?.isReview) {
      if (reviewQueue && finished.reviewId === reviewQueue.id) {
        reviewQueue.index++;
        emitReviewProgress(
          reviewQueue,
          finished.index,
          finished.ply,
          finished.fen,
          finished.lines.filter(Boolean)
        );
        advanceReview();
        return;
      }
      // Review was cancelled mid-search; fall through to pending live search if any.
    }

    if (pending) {
      const next = pending;
      pending = null;
      setMultiPv(3);
      start(next);
    } else if (reviewQueue) {
      advanceReview();
    } else if (finished && !finished.isReview) {
      emit(finished, true);
    } else {
      setMultiPv(3);
    }
  }
}

function emit(job, done) {
  chrome.runtime
    .sendMessage({
      target: "exm-bg",
      type: "update",
      tabId: job.tabId,
      id: job.id,
      depth: job.depthSeen,
      seldepth: job.seldepth || 0,
      nps: job.nps || 0,
      hashfull: job.hashfull || 0,
      lines: job.lines.filter(Boolean),
      done,
    })
    .catch(() => {});
}

function emitReviewProgress(queue, index, ply, fen, lines) {
  chrome.runtime
    .sendMessage({
      target: "exm-bg",
      type: "review-progress",
      tabId: queue.tabId,
      id: queue.id,
      index,
      total: queue.positions.length,
      ply,
      fen,
      lines,
    })
    .catch(() => {});
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.target !== "exm-offscreen") return;
  if (msg.type === "analyze") analyze(msg);
  else if (msg.type === "stop") stopForTab(msg.tabId);
  else if (msg.type === "new-game") resetNewGame();
  else if (msg.type === "review-batch") startReview(msg);
  else if (msg.type === "review-cancel") cancelReview(msg.id);
});
