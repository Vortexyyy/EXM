// EXM pure chess core & review unit tests (run with: node --test tests/core.test.mjs)
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const core = require("../content.js");

test("startState produces valid starting FEN", () => {
  const st = core.startState();
  assert.equal(
    core.stateToFen(st),
    "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"
  );
  assert.equal(core.genLegalMoves(st).length, 20);
});

test("parsePgn parses Scholar's Mate and detects checkmate", () => {
  const plies = core.parsePgn("1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 4. Qxf7#");
  assert.equal(plies.length, 7);
  assert.equal(plies[6].san, "Qxf7#");
  assert.equal(plies[6].isCheckmate, true);
});

test("detectOpeningByPlacement recognizes Sicilian Defense", () => {
  const plies = core.parsePgn("1. e4 c5");
  const last = plies[plies.length - 1];
  const op = core.detectOpeningByPlacement(last.placementAfter);
  assert.ok(op && /sicilian/i.test(op.name));
});

test("computeReviewReport scores a short game without NaN", () => {
  const plies = core.parsePgn("1. e4 e5 2. Nf3 Nc6");
  const posLines = [
    [{ depth: 12, type: "cp", value: 20, pv: ["e2e4"] }],
    [{ depth: 12, type: "cp", value: -20, pv: ["e7e5"] }],
    [{ depth: 12, type: "cp", value: 25, pv: ["g1f3"] }],
    [{ depth: 12, type: "cp", value: -25, pv: ["b8c6"] }],
    [{ depth: 12, type: "cp", value: 30, pv: ["f1b5"] }],
  ];
  const rpt = core.computeReviewReport(plies, posLines);
  assert.ok(Number.isFinite(rpt.white.accuracy));
  assert.ok(Number.isFinite(rpt.black.accuracy));
  assert.equal(rpt.plies.length, 4);
});
