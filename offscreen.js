// EXM engine host: runs Stockfish 19 (full NNUE, single-threaded) for live analysis & batch game review.
const ENGINE = "engine/stockfish-19-single.js";
const EMIT_EVERY_MS = 350;

const worker = new Worker(ENGINE);
const send = (cmd) => worker.postMessage(cmd);

let current = null; // job being searched
let pending = null; // live job waiting for current search to stop
let reviewQueue = null; // { id, tabId, depth, positions, index }
let searching = false;
let currentMultiPv = 3;
let currentLimitElo = null;

send("uci");
send("setoption name MultiPV value 3");
send("setoption name Hash value 128");
send("isready");

worker.onmessage = (e) => onLine(String(e.data));

function setMultiPv(n) {
  if (currentMultiPv === n) return;
  currentMultiPv = n;
  send("setoption name MultiPV value " + n);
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
  if (reviewQueue) {
    pending = job;
    return;
  }
  if (searching) {
    pending = job; // newest position wins; anything queued before it is dropped
    send("stop");
  } else {
    setMultiPv(3);
    start(job);
  }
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
  setEloLimit(job.isReview ? null : job.elo || null);
  current = { ...job, lines: [], depthSeen: 0, lastEmit: 0 };
  searching = true;
  send("position fen " + job.fen);
  send("go depth " + job.depth);
}

function onLine(line) {
  if (line.startsWith("info") && line.includes(" pv ") && current) {
    if (line.includes("lowerbound") || line.includes("upperbound")) return;
    const depth = +(line.match(/ depth (\d+)/) || [])[1];
    const mpv = +((line.match(/ multipv (\d+)/) || [])[1] || 1);
    const score = line.match(/ score (cp|mate) (-?\d+)/);
    const pv = (line.match(/ pv (.+)$/) || [])[1];
    if (!score || !pv) return;
    current.lines[mpv - 1] = { depth, type: score[1], value: +score[2], pv: pv.trim().split(/\s+/) };
    current.depthSeen = Math.max(current.depthSeen, depth);
    if (!current.isReview && current.depthSeen >= 10) {
      const now = Date.now();
      if (now - current.lastEmit > EMIT_EVERY_MS) {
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
  else if (msg.type === "review-batch") startReview(msg);
  else if (msg.type === "review-cancel") cancelReview(msg.id);
});
