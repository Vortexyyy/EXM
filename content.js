// EXM content script: stealth board overlay, eval-guarded humanizer, pace hint, threat detection & free game review.
(() => {
  // ---------- pure chess core & review math (also testable in Node) ----------

  const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
  const START_PLACEMENT = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR";
  const PIECE_VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

  const CLASS_META = {
    brilliant: { sym: "!!", label: "Brilliant", color: "#1baca6" },
    great:     { sym: "!",  label: "Great",     color: "#5c8bb0" },
    best:      { sym: "★",  label: "Best",      color: "#3ddc6f" },
    excellent: { sym: "✓",  label: "Excellent", color: "#96bc4b" },
    good:      { sym: "○",  label: "Good",      color: "#9aa0aa" },
    book:      { sym: "B",  label: "Book",      color: "#a88865" },
    inaccuracy:{ sym: "?!", label: "Inaccuracy",color: "#f7c631" },
    mistake:   { sym: "?",  label: "Mistake",   color: "#ff9a2e" },
    blunder:   { sym: "??", label: "Blunder",   color: "#ff4d6d" },
  };

  function sqName(r, f) {
    return String.fromCharCode(97 + f) + (r + 1);
  }

  function placementOf(g) {
    let out = "";
    for (let r = 7; r >= 0; r--) {
      let empty = 0;
      for (let f = 0; f < 8; f++) {
        const pc = g[r][f];
        if (!pc) empty++;
        else {
          if (empty) out += empty;
          empty = 0;
          out += pc;
        }
      }
      if (empty) out += empty;
      if (r) out += "/";
    }
    return out;
  }

  function fenToState(fen) {
    const parts = (fen || START_FEN).trim().split(/\s+/);
    const grid = Array.from({ length: 8 }, () => Array(8).fill(null));
    const rows = parts[0].split("/");
    for (let i = 0; i < 8; i++) {
      const r = 7 - i;
      let f = 0;
      for (const ch of rows[i] || "") {
        if (ch >= "1" && ch <= "8") f += +ch;
        else if (f < 8) grid[r][f++] = ch;
      }
    }
    const turn = parts[1] === "b" ? "b" : "w";
    const castling = !parts[2] || parts[2] === "-" ? "" : parts[2];
    let ep = null;
    if (parts[3] && parts[3] !== "-" && /^[a-h][1-8]$/.test(parts[3])) {
      ep = { f: parts[3].charCodeAt(0) - 97, r: +parts[3][1] - 1 };
    }
    return {
      grid,
      turn,
      castling,
      ep,
      halfmove: +(parts[4] || 0) || 0,
      fullmove: +(parts[5] || 1) || 1,
    };
  }

  function startState() {
    return fenToState(START_FEN);
  }

  function cloneState(st) {
    return {
      grid: st.grid.map((r) => r.slice()),
      turn: st.turn,
      castling: st.castling,
      ep: st.ep ? { r: st.ep.r, f: st.ep.f } : null,
      halfmove: st.halfmove,
      fullmove: st.fullmove,
    };
  }

  function stateToFen(st) {
    const ep = st.ep ? sqName(st.ep.r, st.ep.f) : "-";
    return `${placementOf(st.grid)} ${st.turn} ${st.castling || "-"} ${ep} ${st.halfmove} ${st.fullmove}`;
  }

  function attacked(g, r, f, byWhite) {
    const at = (rr, ff) => (rr >= 0 && rr < 8 && ff >= 0 && ff < 8 ? g[rr][ff] : null);
    const is = (pc, t) => !!pc && pc === (byWhite ? t.toUpperCase() : t);
    const pr = byWhite ? r - 1 : r + 1;
    if (is(at(pr, f - 1), "p") || is(at(pr, f + 1), "p")) return true;
    for (const [dr, df] of [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]])
      if (is(at(r + dr, f + df), "n")) return true;
    for (const [dr, df] of [[1, 1], [1, -1], [-1, 1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1]])
      if (is(at(r + dr, f + df), "k")) return true;
    const slide = (dirs, types) => {
      for (const [dr, df] of dirs) {
        let rr = r + dr, ff = f + df;
        while (rr >= 0 && rr < 8 && ff >= 0 && ff < 8) {
          const pc = g[rr][ff];
          if (pc) {
            if (types.some((t) => is(pc, t))) return true;
            break;
          }
          rr += dr;
          ff += df;
        }
      }
      return false;
    };
    return (
      slide([[1, 1], [1, -1], [-1, 1], [-1, -1]], ["b", "q"]) ||
      slide([[1, 0], [-1, 0], [0, 1], [0, -1]], ["r", "q"])
    );
  }

  function findPiece(g, pc) {
    for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) if (g[r][f] === pc) return { r, f };
    return null;
  }

  function genPseudoMoves(st) {
    const g = st.grid;
    const isW = st.turn === "w";
    const isMine = (pc) => !!pc && (isW ? pc === pc.toUpperCase() : pc === pc.toLowerCase());
    const isEnemy = (pc) => !!pc && !isMine(pc);
    const moves = [];
    const push = (fr, ff, tr, tf, extra = {}) => {
      const uci = sqName(fr, ff) + sqName(tr, tf) + (extra.promo || "");
      moves.push({ fr, ff, tr, tf, uci, ...extra });
    };

    for (let r = 0; r < 8; r++) {
      for (let f = 0; f < 8; f++) {
        const pc = g[r][f];
        if (!isMine(pc)) continue;
        const t = pc.toLowerCase();
        if (t === "p") {
          const dir = isW ? 1 : -1;
          const startRank = isW ? 1 : 6;
          const promoRank = isW ? 7 : 0;
          const nr = r + dir;
          if (nr >= 0 && nr < 8 && !g[nr][f]) {
            if (nr === promoRank) {
              for (const pr of ["q", "r", "b", "n"]) push(r, f, nr, f, { promo: pr });
            } else {
              push(r, f, nr, f);
              if (r === startRank && !g[r + 2 * dir][f]) push(r, f, r + 2 * dir, f, { epPush: true });
            }
          }
          for (const df of [-1, 1]) {
            const nf = f + df;
            if (nf < 0 || nf > 7 || nr < 0 || nr > 7) continue;
            if (isEnemy(g[nr][nf])) {
              if (nr === promoRank) {
                for (const pr of ["q", "r", "b", "n"]) push(r, f, nr, nf, { cap: true, promo: pr });
              } else {
                push(r, f, nr, nf, { cap: true });
              }
            } else if (st.ep && st.ep.r === nr && st.ep.f === nf) {
              push(r, f, nr, nf, { cap: true, epCapture: true });
            }
          }
        } else if (t === "n") {
          for (const [dr, df] of [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]]) {
            const nr = r + dr, nf = f + df;
            if (nr < 0 || nr > 7 || nf < 0 || nf > 7) continue;
            if (!isMine(g[nr][nf])) push(r, f, nr, nf, { cap: isEnemy(g[nr][nf]) });
          }
        } else if (t === "k") {
          for (const [dr, df] of [[1, 1], [1, -1], [-1, 1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const nr = r + dr, nf = f + df;
            if (nr < 0 || nr > 7 || nf < 0 || nf > 7) continue;
            if (!isMine(g[nr][nf])) push(r, f, nr, nf, { cap: isEnemy(g[nr][nf]) });
          }
          if (isW && r === 0 && f === 4) {
            if (st.castling.includes("K") && !g[0][5] && !g[0][6] && g[0][7] === "R" &&
                !attacked(g, 0, 4, false) && !attacked(g, 0, 5, false) && !attacked(g, 0, 6, false)) {
              push(0, 4, 0, 6, { castle: "K" });
            }
            if (st.castling.includes("Q") && !g[0][3] && !g[0][2] && !g[0][1] && g[0][0] === "R" &&
                !attacked(g, 0, 4, false) && !attacked(g, 0, 3, false) && !attacked(g, 0, 2, false)) {
              push(0, 4, 0, 2, { castle: "Q" });
            }
          } else if (!isW && r === 7 && f === 4) {
            if (st.castling.includes("k") && !g[7][5] && !g[7][6] && g[7][7] === "r" &&
                !attacked(g, 7, 4, true) && !attacked(g, 7, 5, true) && !attacked(g, 7, 6, true)) {
              push(7, 4, 7, 6, { castle: "k" });
            }
            if (st.castling.includes("q") && !g[7][3] && !g[7][2] && !g[7][1] && g[7][0] === "r" &&
                !attacked(g, 7, 4, true) && !attacked(g, 7, 3, true) && !attacked(g, 7, 2, true)) {
              push(7, 4, 7, 2, { castle: "q" });
            }
          }
        } else {
          const dirs =
            t === "b" ? [[1, 1], [1, -1], [-1, 1], [-1, -1]] :
            t === "r" ? [[1, 0], [-1, 0], [0, 1], [0, -1]] :
            [[1, 1], [1, -1], [-1, 1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1]];
          for (const [dr, df] of dirs) {
            let nr = r + dr, nf = f + df;
            while (nr >= 0 && nr < 8 && nf >= 0 && nf < 8) {
              const dst = g[nr][nf];
              if (!dst) push(r, f, nr, nf);
              else {
                if (isEnemy(dst)) push(r, f, nr, nf, { cap: true });
                break;
              }
              nr += dr;
              nf += df;
            }
          }
        }
      }
    }
    return moves;
  }

  function applyMoveToState(st, mv) {
    const nxt = cloneState(st);
    const g = nxt.grid;
    const pc = g[mv.fr][mv.ff];
    const target = g[mv.tr][mv.tf];
    const isPawn = pc && pc.toLowerCase() === "p";

    g[mv.fr][mv.ff] = null;
    if (mv.epCapture) g[mv.fr][mv.tf] = null;
    if (mv.castle) {
      const rr = mv.fr;
      const rf = mv.tf > mv.ff ? 7 : 0;
      const nf = mv.tf > mv.ff ? 5 : 3;
      g[rr][nf] = g[rr][rf];
      g[rr][rf] = null;
    }
    g[mv.tr][mv.tf] = mv.promo ? (st.turn === "w" ? mv.promo.toUpperCase() : mv.promo) : pc;

    // Update castling rights
    let c = nxt.castling;
    if (pc === "K") c = c.replace(/[KQ]/g, "");
    else if (pc === "k") c = c.replace(/[kq]/g, "");
    if ((mv.fr === 0 && mv.ff === 7) || (mv.tr === 0 && mv.tf === 7)) c = c.replace("K", "");
    if ((mv.fr === 0 && mv.ff === 0) || (mv.tr === 0 && mv.tf === 0)) c = c.replace("Q", "");
    if ((mv.fr === 7 && mv.ff === 7) || (mv.tr === 7 && mv.tf === 7)) c = c.replace("k", "");
    if ((mv.fr === 7 && mv.ff === 0) || (mv.tr === 7 && mv.tf === 0)) c = c.replace("q", "");
    nxt.castling = c;

    nxt.ep = mv.epPush ? { r: (mv.fr + mv.tr) / 2, f: mv.ff } : null;
    nxt.halfmove = isPawn || mv.cap || target ? 0 : nxt.halfmove + 1;
    if (st.turn === "b") nxt.fullmove += 1;
    nxt.turn = st.turn === "w" ? "b" : "w";
    return nxt;
  }

  function genLegalMoves(st) {
    const myKing = st.turn === "w" ? "K" : "k";
    const oppWhite = st.turn !== "w";
    const out = [];
    for (const mv of genPseudoMoves(st)) {
      const nxt = applyMoveToState(st, mv);
      const kp = findPiece(nxt.grid, myKing);
      if (kp && !attacked(nxt.grid, kp.r, kp.f, oppWhite)) out.push(mv);
    }
    return out;
  }

  function moveToSan(st, mv, legalMoves, withCheck = true) {
    if (mv.castle) {
      const base = mv.tf > mv.ff ? "O-O" : "O-O-O";
      if (!withCheck) return base;
      const nxt = applyMoveToState(st, mv);
      const kp = findPiece(nxt.grid, nxt.turn === "w" ? "K" : "k");
      if (kp && attacked(nxt.grid, kp.r, kp.f, nxt.turn !== "w")) {
        return base + (genLegalMoves(nxt).length === 0 ? "#" : "+");
      }
      return base;
    }
    const pc = st.grid[mv.fr]?.[mv.ff];
    if (!pc) return mv.uci || "";
    const t = pc.toLowerCase();
    const dest = sqName(mv.tr, mv.tf);
    let sanStr = "";
    if (t === "p") {
      sanStr = (mv.cap ? String.fromCharCode(97 + mv.ff) + "x" : "") + dest + (mv.promo ? "=" + mv.promo.toUpperCase() : "");
    } else {
      const peers = (legalMoves || genLegalMoves(st)).filter(
        (m) => (m.fr !== mv.fr || m.ff !== mv.ff) && m.tr === mv.tr && m.tf === mv.tf && st.grid[m.fr][m.ff] === pc
      );
      let dis = "";
      if (peers.length) {
        const sameFile = peers.some((m) => m.ff === mv.ff);
        const sameRank = peers.some((m) => m.fr === mv.fr);
        if (!sameFile) dis = String.fromCharCode(97 + mv.ff);
        else if (!sameRank) dis = String(mv.fr + 1);
        else dis = sqName(mv.fr, mv.ff);
      }
      sanStr = t.toUpperCase() + dis + (mv.cap ? "x" : "") + dest;
    }
    if (withCheck) {
      const nxt = applyMoveToState(st, mv);
      const kp = findPiece(nxt.grid, nxt.turn === "w" ? "K" : "k");
      if (kp && attacked(nxt.grid, kp.r, kp.f, nxt.turn !== "w")) {
        sanStr += genLegalMoves(nxt).length === 0 ? "#" : "+";
      }
    }
    return sanStr;
  }

  function parseSanMove(st, raw) {
    if (!raw) return null;
    const clean = raw
      .trim()
      .replace(/[+#!?]+$/g, "")
      .replace(/0-0-0/g, "O-O-O")
      .replace(/0-0/g, "O-O");
    if (!clean) return null;
    const legal = genLegalMoves(st);
    for (const mv of legal) {
      if (mv.uci === clean.toLowerCase()) return mv;
      const candidate = moveToSan(st, mv, legal, false);
      if (candidate === clean) return mv;
      if (candidate.replace("=", "") === clean.replace("=", "")) return mv;
    }
    return null;
  }

  function parsePgn(pgnText) {
    let body = String(pgnText || "")
      .replace(/\[[^\]]*\]/g, " ")
      .replace(/;[^\n]*/g, " ")
      .replace(/\{[^}]*\}/g, " ");
    // Strip nested variations
    let prev = "";
    while (body !== prev) {
      prev = body;
      body = body.replace(/\([^()]*\)/g, " ");
    }
    body = body.replace(/\$\d+/g, " ");
    const tokens = body.trim().split(/\s+/);
    let st = startState();
    const plies = [];
    for (const tok of tokens) {
      if (!tok || /^\d+\.*$/.test(tok) || tok === "..." || /^(1-0|0-1|1\/2-1\/2|\*)$/.test(tok)) continue;
      const stripped = tok.replace(/^\d+\.+/, "");
      if (!stripped) continue;
      const mv = parseSanMove(st, stripped);
      if (!mv) break;
      const sanText = moveToSan(st, mv);
      const fenBefore = stateToFen(st);
      const nxt = applyMoveToState(st, mv);
      const fenAfter = stateToFen(nxt);
      const oppLegal = genLegalMoves(nxt);
      const kp = findPiece(nxt.grid, nxt.turn === "w" ? "K" : "k");
      const inCheck = !!(kp && attacked(nxt.grid, kp.r, kp.f, nxt.turn !== "w"));
      plies.push({
        ply: plies.length + 1,
        turn: st.turn,
        uci: mv.uci,
        san: sanText,
        mv,
        cap: !!mv.cap,
        fenBefore,
        fenAfter,
        placementAfter: placementOf(nxt.grid),
        isCheckmate: inCheck && oppLegal.length === 0,
        isStalemate: !inCheck && oppLegal.length === 0,
        stBefore: st,
        stAfter: nxt,
      });
      st = nxt;
    }
    return plies;
  }

  // ---------- evaluation & classification helpers ----------

  function lineCp(line) {
    if (!line) return 0;
    if (line.type === "mate") {
      return line.value >= 0 ? 10000 - Math.abs(line.value) * 10 : -10000 + Math.abs(line.value) * 10;
    }
    return line.value || 0;
  }

  function toWhiteCp(line, turn) {
    const cp = lineCp(line);
    return turn === "w" ? cp : -cp;
  }

  function winProbWhite(cpWhite) {
    const clamped = Math.max(-3500, Math.min(3500, cpWhite));
    return 1 / (1 + Math.exp(-0.00368208 * clamped));
  }

  function materialFor(grid, side) {
    let sum = 0;
    const isW = side === "w";
    for (let r = 0; r < 8; r++) {
      for (let f = 0; f < 8; f++) {
        const pc = grid[r][f];
        if (!pc) continue;
        if ((pc === pc.toUpperCase()) === isW) sum += PIECE_VAL[pc.toLowerCase()] || 0;
      }
    }
    return sum;
  }

  // Heuristic: was the moved piece placed onto an undefended or enemy-controlled square at a material cost?
  function isSacrificeMove(ply) {
    if (!ply.stBefore || !ply.stAfter) return false;
    const mover = ply.turn;
    const opp = mover === "w" ? "b" : "w";
    const diffBefore = materialFor(ply.stBefore.grid, mover) - materialFor(ply.stBefore.grid, opp);
    const diffAfter = materialFor(ply.stAfter.grid, mover) - materialFor(ply.stAfter.grid, opp);
    const destPc = ply.stAfter.grid[ply.mv.tr][ply.mv.tf];
    if (!destPc) return false;
    const destVal = PIECE_VAL[destPc.toLowerCase()] || 0;
    if (destVal < 3) return false; // ignore pawn sacs for brilliant detection unless piece hanging
    const oppAttacksDest = attacked(ply.stAfter.grid, ply.mv.tr, ply.mv.tf, opp === "w");
    const myDefendsDest = attacked(ply.stAfter.grid, ply.mv.tr, ply.mv.tf, mover === "w");
    const netGainOnMove = diffAfter - diffBefore; // positive if captured something
    return oppAttacksDest && (!myDefendsDest || destVal > 3) && netGainOnMove < destVal - 1;
  }

  function formatWhiteEval(cpWhite, mateObj) {
    if (mateObj && mateObj.type === "mate") {
      const sideSign = mateObj.turn === "w" ? 1 : -1;
      const v = mateObj.value * sideSign;
      return (v > 0 ? "+M" : "-M") + Math.abs(v);
    }
    const v = cpWhite / 100;
    return (v > 0 ? "+" : "") + v.toFixed(2);
  }

  function computeReviewReport(plies, posLines, maxLossClamp = 1000) {
    const counts = {
      w: { brilliant: 0, great: 0, best: 0, excellent: 0, good: 0, book: 0, inaccuracy: 0, mistake: 0, blunder: 0 },
      b: { brilliant: 0, great: 0, best: 0, excellent: 0, good: 0, book: 0, inaccuracy: 0, mistake: 0, blunder: 0 },
    };
    const stats = { w: { acc: [], cpLoss: [] }, b: { acc: [], cpLoss: [] } };
    const evalGraph = []; // cpWhite clamped to [-1000, 1000] at each ply 0..N

    // Ply 0 eval
    const startRes = posLines[0] || [];
    evalGraph.push(startRes[0] ? Math.max(-1000, Math.min(1000, toWhiteCp(startRes[0], "w"))) : 0);

    let inBook = true;
    const reviewedPlies = plies.map((ply, idx) => {
      const beforeLines = posLines[idx] || [];
      const afterLines = posLines[idx + 1] || [];
      const mover = ply.turn;
      const opp = mover === "w" ? "b" : "w";

      const bestLine = beforeLines[0] || null;
      const secondLine = beforeLines[1] || null;
      const bestUci = bestLine?.pv?.[0] || ply.uci;
      const playedBest = bestUci === ply.uci;

      const beforeCpW = bestLine ? toWhiteCp(bestLine, mover) : 0;
      let afterCpW = 0;
      let afterMate = null;
      if (ply.isCheckmate) {
        afterCpW = mover === "w" ? 10000 : -10000;
      } else if (ply.isStalemate) {
        afterCpW = 0;
      } else if (afterLines[0]) {
        afterCpW = toWhiteCp(afterLines[0], opp);
        if (afterLines[0].type === "mate") afterMate = { ...afterLines[0], turn: opp };
      }

      evalGraph.push(Math.max(-1000, Math.min(1000, afterCpW)));

      const wpWBefore = winProbWhite(beforeCpW);
      const wpWAfter = winProbWhite(afterCpW);
      const wpBefore = mover === "w" ? wpWBefore : 1 - wpWBefore;
      const wpAfter = mover === "w" ? wpWAfter : 1 - wpWAfter;
      const wpLoss = Math.max(0, wpBefore - wpAfter);

      const beforeMoverCp = mover === "w" ? beforeCpW : -beforeCpW;
      const afterMoverCp = mover === "w" ? afterCpW : -afterCpW;
      const cpLossRaw = Math.max(0, beforeMoverCp - afterMoverCp);
      const cpLoss = Math.min(maxLossClamp, cpLossRaw);

      let wpGapBestSecond = 0;
      if (secondLine) {
        const secondCpW = toWhiteCp(secondLine, mover);
        const wpSecond = mover === "w" ? winProbWhite(secondCpW) : 1 - winProbWhite(secondCpW);
        wpGapBestSecond = Math.max(0, wpBefore - wpSecond);
      }

      const moveAcc = Math.max(0, Math.min(100, 103.1668 * Math.exp(-4.354 * wpLoss) - 3.1669));

      let cls = "good";
      if (
        inBook &&
        ply.ply <= 8 &&
        wpLoss < 0.025 &&
        Math.abs(beforeMoverCp) < 110 &&
        (!secondLine || wpGapBestSecond < 0.08)
      ) {
        cls = "book";
      } else {
        inBook = false;
        if (playedBest || wpLoss <= 0.005) {
          if (
            isSacrificeMove(ply) &&
            wpAfter >= 0.45 &&
            beforeMoverCp < 550 &&
            (!secondLine || wpGapBestSecond >= 0.05)
          ) {
            cls = "brilliant";
          } else if (secondLine && wpGapBestSecond >= 0.085 && wpAfter >= 0.35 && beforeMoverCp < 550) {
            cls = "great";
          } else {
            cls = "best";
          }
        } else if (wpLoss <= 0.022) {
          cls = "excellent";
        } else if (wpLoss <= 0.055) {
          cls = "good";
        } else if (wpLoss <= 0.11) {
          cls = wpBefore <= 0.04 ? "good" : "inaccuracy";
        } else if (wpLoss <= 0.21) {
          cls = wpAfter >= 0.90 || wpBefore <= 0.04 ? "inaccuracy" : "mistake";
        } else {
          cls = wpAfter >= 0.94 ? "inaccuracy" : wpAfter >= 0.88 || wpBefore <= 0.05 ? "mistake" : "blunder";
        }
      }

      counts[mover][cls]++;
      if (cls !== "book") {
        stats[mover].acc.push(moveAcc);
        stats[mover].cpLoss.push(cpLoss);
      } else {
        stats[mover].acc.push(Math.max(96, moveAcc));
        stats[mover].cpLoss.push(Math.min(10, cpLoss));
      }

      const bestMv = ply.stBefore ? genLegalMoves(ply.stBefore).find((m) => m.uci === bestUci) : null;
      const bestSan = bestMv ? moveToSan(ply.stBefore, bestMv) : bestUci;

      return {
        ...ply,
        cls,
        meta: CLASS_META[cls],
        bestUci,
        bestSan,
        playedBest,
        beforeCpW,
        afterCpW,
        afterEvalText: formatWhiteEval(afterCpW, afterMate),
        bestEvalText: formatWhiteEval(beforeCpW, bestLine?.type === "mate" ? { ...bestLine, turn: mover } : null),
        wpLoss,
        cpLoss,
        moveAcc,
      };
    });

    const summarize = (side) => {
      const arr = stats[side].acc;
      const losses = stats[side].cpLoss;
      const accuracy = arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 100;
      const acpl = losses.length ? losses.reduce((a, b) => a + b, 0) / losses.length : 0;
      const elo = Math.round(
        Math.max(400, Math.min(2950, 3100 * Math.pow(accuracy / 100, 2.2) - acpl * 3.5))
      );
      return { accuracy, acpl, elo, counts: counts[side] };
    };

    return {
      plies: reviewedPlies,
      evalGraph,
      white: summarize("w"),
      black: summarize("b"),
    };
  }

  // ---------- opening & gambit book (precomputed by board placement) ----------

  const OPENINGS = [
    ["e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 c2c3 g8f6 d2d4", "Italian Game: Giuoco Piano"],
    ["e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 b2b4", "Italian Game: Evans Gambit"],
    ["e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 f3g5 d7d5 e4d5 f6d5 g5f7", "Italian Game: Fried Liver Attack"],
    ["e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 f3g5 d7d5 e4d5 c6a5", "Two Knights Defense: Polerio"],
    ["e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 b1c3 f6e4", "Four Knights: Halloween / Fork Trick"],
    ["e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 d2d3", "Italian Game: Two Knights Defense"],
    ["e2e4 e7e5 g1f3 b8c6 f1c4 f8c5", "Italian Game: Giuoco Piano"],
    ["e2e4 e7e5 g1f3 b8c6 f1c4", "Italian Game"],
    ["e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5a4 g8f6 e1g1 f8e7 f1e1 b7b5 a4b3 d7d6 c2c3 e8g8", "Ruy Lopez: Closed Mainline"],
    ["e2e4 e7e5 g1f3 b8c6 f1b5 a7a6 b5c6", "Ruy Lopez: Exchange Variation"],
    ["e2e4 e7e5 g1f3 b8c6 f1b5 g8f6", "Ruy Lopez: Berlin Defense"],
    ["e2e4 e7e5 g1f3 b8c6 f1b5 a7a6", "Ruy Lopez: Morphy Defense"],
    ["e2e4 e7e5 g1f3 b8c6 f1b5", "Ruy Lopez (Spanish Game)"],
    ["e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f3d4", "Scotch Game"],
    ["e2e4 e7e5 g1f3 b8c6 d2d4 e5d4 f1c4", "Scotch Gambit"],
    ["e2e4 e7e5 g1f3 g8f6 f3e5 b8c6", "Stafford Gambit"],
    ["e2e4 e7e5 g1f3 g8f6", "Petrov's Defense"],
    ["e2e4 e7e5 g1f3 d7d6", "Philidor Defense"],
    ["e2e4 e7e5 b1c3 g8f6 f2f4", "Vienna Gambit"],
    ["e2e4 e7e5 b1c3", "Vienna Game"],
    ["e2e4 e7e5 f2f4 e5f4", "King's Gambit Accepted"],
    ["e2e4 e7e5 f2f4", "King's Gambit"],
    ["e2e4 e7e5 d2d4 e5d4 d1d4", "Center Game"],
    ["e2e4 e7e5 f1c4", "Bishop's Opening"],
    ["e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6", "Sicilian Defense: Najdorf"],
    ["e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 g7g6", "Sicilian Defense: Dragon"],
    ["e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 b8c6", "Sicilian Defense: Classical"],
    ["e2e4 c7c5 g1f3 b8c6 d2d4 c5d4 f3d4 e7e5", "Sicilian Defense: Sveshnikov"],
    ["e2e4 c7c5 g1f3 b8c6 f1b5", "Sicilian Defense: Rossolimo"],
    ["e2e4 c7c5 g1f3 d7d6 f1b5", "Sicilian Defense: Moscow Variation"],
    ["e2e4 c7c5 g1f3 e7e6 d2d4 c5d4 f3d4 a7a6", "Sicilian Defense: Kan"],
    ["e2e4 c7c5 c2c3", "Sicilian Defense: Alapin"],
    ["e2e4 c7c5 d2d4 c5d4 c2c3", "Sicilian: Smith-Morra Gambit"],
    ["e2e4 c7c5 b1c3", "Closed Sicilian"],
    ["e2e4 c7c5", "Sicilian Defense"],
    ["e2e4 e7e6 d2d4 d7d5 b1c3 f8b4", "French Defense: Winawer"],
    ["e2e4 e7e6 d2d4 d7d5 b1c3 g8f6", "French Defense: Classical"],
    ["e2e4 e7e6 d2d4 d7d5 b1d2", "French Defense: Tarrasch"],
    ["e2e4 e7e6 d2d4 d7d5 e4e5", "French Defense: Advance"],
    ["e2e4 e7e6 d2d4 d7d5 e4d5", "French Defense: Exchange"],
    ["e2e4 e7e6", "French Defense"],
    ["e2e4 c7c6 d2d4 d7d5 e4e5", "Caro-Kann: Advance Variation"],
    ["e2e4 c7c6 d2d4 d7d5 b1c3 d5e4 c3e4", "Caro-Kann: Classical"],
    ["e2e4 c7c6 d2d4 d7d5 e4d5 c6d5 c2c4", "Caro-Kann: Panov Attack"],
    ["e2e4 c7c6 d2d4 d7d5 e4d5", "Caro-Kann: Exchange"],
    ["e2e4 c7c6", "Caro-Kann Defense"],
    ["e2e4 d7d5 e4d5 d8d5", "Scandinavian Defense: Qa5/Qd6"],
    ["e2e4 d7d5 e4d5 g8f6", "Scandinavian: Modern"],
    ["e2e4 d7d5", "Scandinavian Defense"],
    ["e2e4 d7d6 d2d4 g8f6 b1c3 g7g6", "Pirc Defense"],
    ["e2e4 g7g6 d2d4 f8g7", "Modern Defense"],
    ["e2e4 g8f6", "Alekhine's Defense"],
    ["e2e4 b8c6", "Nimzowitsch Defense"],
    ["d2d4 d7d5 c2c4 e7e6 b1c3 g8f6", "Queen's Gambit Declined"],
    ["d2d4 d7d5 c2c4 c7c6", "Slav Defense"],
    ["d2d4 d7d5 c2c4 e7e6 b1c3 c7c6", "Semi-Slav Defense"],
    ["d2d4 d7d5 c2c4 d5c4", "Queen's Gambit Accepted"],
    ["d2d4 d7d5 c2c4 e7e5", "Albin Countergambit"],
    ["d2d4 d7d5 c2c4", "Queen's Gambit"],
    ["d2d4 d7d5 c1f4", "London System"],
    ["d2d4 d7d5 g1f3 g8f6 c1f4", "London System"],
    ["d2d4 g8f6 c2c4 g7g6 b1c3 f8g7 e2e4 d7d6", "King's Indian Defense"],
    ["d2d4 g8f6 c2c4 g7g6 b1c3 d7d5", "Grünfeld Defense"],
    ["d2d4 g8f6 c2c4 e7e6 b1c3 f8b4", "Nimzo-Indian Defense"],
    ["d2d4 g8f6 c2c4 e7e6 g1f3 b7b6", "Queen's Indian Defense"],
    ["d2d4 g8f6 c2c4 e7e6 g2g3", "Catalan Opening"],
    ["d2d4 g8f6 c2c4 c7c5 d4d5 b7b5", "Benko Gambit"],
    ["d2d4 g8f6 c2c4 c7c5 d4d5 e7e6", "Benoni Defense"],
    ["d2d4 g8f6 c2c4 e7e5", "Budapest Gambit"],
    ["d2d4 g8f6 c1f4", "London System (vs Nf6)"],
    ["d2d4 g8f6 c1g5", "Trompowsky Attack"],
    ["d2d4 e7e5 d4e5", "Englund Gambit"],
    ["d2d4 f7f5", "Dutch Defense"],
    ["c2c4 e7e5", "English Opening: Reversed Sicilian"],
    ["c2c4 c7c5", "English Opening: Symmetrical"],
    ["c2c4", "English Opening"],
    ["g1f3 d7d5 c2c4", "Réti Opening"],
    ["g1f3 d7d5", "Zukertort / Réti Opening"],
    ["b2b3", "Nimzo-Larsen Attack"],
    ["f2f4", "Bird's Opening"],
  ];

  const OPENING_BY_PLACEMENT = new Map();
  (function buildOpeningBook() {
    for (const [seq, name] of OPENINGS) {
      let st = startState();
      let ok = true;
      const ucis = seq.split(" ");
      for (const uci of ucis) {
        const mv = genLegalMoves(st).find((m) => m.uci === uci);
        if (!mv) {
          ok = false;
          break;
        }
        st = applyMoveToState(st, mv);
      }
      if (ok) {
        const pl = placementOf(st.grid);
        if (!OPENING_BY_PLACEMENT.has(pl)) {
          OPENING_BY_PLACEMENT.set(pl, { name, ply: ucis.length });
        }
      }
    }
  })();

  function detectOpeningByPlacement(placement) {
    return OPENING_BY_PLACEMENT.get(placement) || null;
  }

  // Opening Repertoire / Trap Mode book: maps trapKey -> Map<placement, { uci, label }>
  const TRAP_SEQUENCES = {
    vienna: {
      side: "w",
      label: "Vienna Gambit",
      lines: [
        "e2e4 e7e5 b1c3 g8f6 f2f4 d7d5 f4e5 f6e4",
        "e2e4 e7e5 b1c3 b8c6 f1c4 g8f6 d2d3",
        "e2e4 e7e5 b1c3 f8c5 f2f4",
      ],
    },
    evans: {
      side: "w",
      label: "Evans Gambit",
      lines: ["e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 b2b4 c5b4 c2c3 b4a5 d2d4"],
    },
    fried_liver: {
      side: "w",
      label: "Fried Liver",
      lines: ["e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 f3g5 d7d5 e4d5 f6d5 g5f7 e8f7 d1f3"],
    },
    london: {
      side: "w",
      label: "London System",
      lines: [
        "d2d4 d7d5 c1f4 g8f6 e2e3 e7e6 g1f3 c7c5 c2c3",
        "d2d4 g8f6 c1f4 d7d5 e2e3 c7c5 c2c3",
      ],
    },
    stafford: {
      side: "b",
      label: "Stafford Gambit",
      lines: ["e2e4 e7e5 g1f3 g8f6 f3e5 b8c6 e5c6 d7c6 d2d3 f8c5"],
    },
    englund: {
      side: "b",
      label: "Englund Gambit",
      lines: ["d2d4 e7e5 d4e5 b8c6 g1f3 d8e7 c1f4 e7b4"],
    },
    danish: {
      side: "w",
      label: "Danish Gambit",
      lines: ["e2e4 e7e5 d2d4 e5d4 c2c3 d4c3 f1c4 c3b2 c1b2"],
    },
    smith_morra: {
      side: "w",
      label: "Smith-Morra Gambit",
      lines: ["e2e4 c7c5 d2d4 c5d4 c2c3 d4c3 b1c3 b8c6 g1f3"],
    },
    kings_gambit: {
      side: "w",
      label: "King's Gambit",
      lines: ["e2e4 e7e5 f2f4 e5f4 g1f3 g7g5 f1c4"],
    },
    alien_gambit: {
      side: "w",
      label: "Caro-Kann Alien Gambit",
      lines: ["e2e4 c7c6 d2d4 d7d5 b1c3 d5e4 c3e4 g8f6 e4g5 h7h6 g5f7"],
    },
    halosar: {
      side: "w",
      label: "Halosar Trap",
      lines: ["d2d4 d7d5 e2e4 d5e4 b1c3 g8f6 f2f3 e4f3 d1f3 d8d4 c1e3"],
    },
    traxler: {
      side: "b",
      label: "Traxler Counterattack",
      lines: ["e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 f3g5 f8c5 g5f7 c5f2"],
    },
    rousseau: {
      side: "b",
      label: "Rousseau Gambit",
      lines: ["e2e4 e7e5 g1f3 b8c6 f1c4 f7f5 d2d3 g8f6"],
    },
    albin: {
      side: "b",
      label: "Albin Countergambit",
      lines: ["d2d4 d7d5 c2c4 e7e5 d4e5 d5d4 g1f3 b8c6"],
    },
    blackburne: {
      side: "b",
      label: "Blackburne Shilling",
      lines: ["e2e4 e7e5 g1f3 b8c6 f1c4 c6d4 f3e5 d8g5 e5f7 g5g2"],
    },
    fishing_pole: {
      side: "b",
      label: "Fishing Pole Trap",
      lines: ["e2e4 e7e5 g1f3 b8c6 f1b5 g8f6 e1g1 f6g4 h2h3 h7h5"],
    },
  };

  const TRAP_BOOK = new Map();
  (function buildTrapBook() {
    for (const [key, cfg] of Object.entries(TRAP_SEQUENCES)) {
      const m = new Map();
      for (const seq of cfg.lines) {
        let st = startState();
        for (const uci of seq.split(" ")) {
          const mv = genLegalMoves(st).find((x) => x.uci === uci);
          if (!mv) break;
          if (st.turn === cfg.side) {
            const pl = placementOf(st.grid);
            if (!m.has(pl)) m.set(pl, { uci, label: cfg.label });
          }
          st = applyMoveToState(st, mv);
        }
      }
      TRAP_BOOK.set(key, { side: cfg.side, label: cfg.label, map: m });
    }
  })();

  let customTrapCacheSrc = "";
  let customTrapMap = new Map();

  function getTrapMove(trapKey, placement, turn, customPgnText = "") {
    if (!trapKey || trapKey === "none") return null;
    if (trapKey === "custom") {
      if (customPgnText !== customTrapCacheSrc) {
        customTrapCacheSrc = customPgnText;
        customTrapMap = new Map();
        const plies = parsePgn(customPgnText || "");
        for (const p of plies) {
          const pl = p.fenBefore.split(" ")[0];
          const k = `${pl} ${p.turn}`;
          if (!customTrapMap.has(k)) customTrapMap.set(k, { uci: p.uci, label: "Custom Book" });
        }
      }
      return customTrapMap.get(`${placement} ${turn}`) || null;
    }
    const entry = TRAP_BOOK.get(trapKey);
    if (!entry || entry.side !== turn) return null;
    return entry.map.get(placement) || null;
  }

  function buildArrowMarkup(id, uci, color, width, alpha, headSize, flipped, dashed = false) {
    if (!uci || uci.length < 4) return { def: "", body: "" };
    const f1 = uci.charCodeAt(0) - 97, r1 = +uci[1] - 1;
    const f2 = uci.charCodeAt(2) - 97, r2 = +uci[3] - 1;
    const pt = (f, r) => (flipped ? [(7 - f) * 100 + 50, r * 100 + 50] : [f * 100 + 50, (7 - r) * 100 + 50]);
    const [x1, y1] = pt(f1, r1);
    const [x2, y2] = pt(f2, r2);
    const len = Math.hypot(x2 - x1, y2 - y1);
    if (len < 1) return { def: "", body: "" };

    const def = `<marker id="${id}" viewBox="0 0 10 10" refX="4.5" refY="5" markerWidth="${headSize}" markerHeight="${headSize}" orient="auto">
      <path d="M0,1.2 L9.2,5 L0,8.8 L2.2,5 z" fill="${color}"/></marker>`;
    const dashAttr = dashed ? ` stroke-dasharray="16 12"` : "";

    const df = Math.abs(f2 - f1), dr = Math.abs(r2 - r1);
    if ((df === 1 && dr === 2) || (df === 2 && dr === 1)) {
      const mx = df === 2 ? x2 : x1;
      const my = dr === 2 ? y2 : y1;
      const u1x = Math.sign(mx - x1), u1y = Math.sign(my - y1);
      const u2x = Math.sign(x2 - mx), u2y = Math.sign(y2 - my);
      const R = 28;
      const sx = x1 + u1x * 22, sy = y1 + u1y * 22;
      const c1x = mx - u1x * R, c1y = my - u1y * R;
      const c2x = mx + u2x * R, c2y = my + u2y * R;
      const ex = x2 - u2x * 28, ey = y2 - u2y * 28;
      const d = `M ${sx} ${sy} L ${c1x} ${c1y} Q ${mx} ${my} ${c2x} ${c2y} L ${ex} ${ey}`;
      const body = `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"${dashAttr} opacity="${alpha}" marker-end="url(#${id})"/>`;
      return { def, body };
    }

    const ux = (x2 - x1) / len, uy = (y2 - y1) / len;
    const sx = x1 + ux * 22, sy = y1 + uy * 22;
    const ex = x2 - ux * 28, ey = y2 - uy * 28;
    const body = `<line x1="${sx}" y1="${sy}" x2="${ex}" y2="${ey}" stroke="${color}" stroke-width="${width}"
      stroke-linecap="round"${dashAttr} opacity="${alpha}" marker-end="url(#${id})"/>`;
    return { def, body };
  }

  function playGrid(g, uci) {
    const n = g.map((row) => row.slice());
    if (!uci || uci.length < 4) return n;
    const ff = uci.charCodeAt(0) - 97, fr = +uci[1] - 1, tf = uci.charCodeAt(2) - 97, tr = +uci[3] - 1, promo = uci[4];
    const pc = n[fr]?.[ff];
    if (!pc) return n;
    n[fr][ff] = null;
    if (pc.toLowerCase() === "p" && ff !== tf && !n[tr][tf]) n[fr][tf] = null;
    if (pc.toLowerCase() === "k" && Math.abs(tf - ff) === 2) {
      const rf = tf > ff ? 7 : 0, nf = tf > ff ? 5 : 3;
      n[fr][nf] = n[fr][rf];
      n[fr][rf] = null;
    }
    n[tr][tf] = promo ? (pc === pc.toUpperCase() ? promo.toUpperCase() : promo) : pc;
    return n;
  }

  function pieceAttacksSquare(g, fr, ff, t, tr, tf, isWhite) {
    const dr = tr - fr, df = tf - ff;
    const adr = Math.abs(dr), adf = Math.abs(df);
    if (adr === 0 && adf === 0) return false;
    if (t === "p") return dr === (isWhite ? 1 : -1) && adf === 1;
    if (t === "n") return (adr === 1 && adf === 2) || (adr === 2 && adf === 1);
    if (t === "k") return adr <= 1 && adf <= 1;
    const diag = adr === adf;
    const ortho = adr === 0 || adf === 0;
    if (t === "b" && !diag) return false;
    if (t === "r" && !ortho) return false;
    if (t === "q" && !diag && !ortho) return false;
    const sr = Math.sign(dr), sf = Math.sign(df);
    let r = fr + sr, f = ff + sf;
    while (r !== tr || f !== tf) {
      if (g[r][f]) return false;
      r += sr;
      f += sf;
    }
    return true;
  }

  function detectMotif(grid, turn, line) {
    if (!line || !line.pv || !line.pv[0]) return null;
    if (line.type === "mate" && line.value > 0) return { label: "MATE", color: "#ff4d6d" };
    const mv = line.pv[0];
    if (mv.length < 4) return null;
    const ff = mv.charCodeAt(0) - 97, fr = +mv[1] - 1, tf = mv.charCodeAt(2) - 97, tr = +mv[3] - 1, promo = mv[4];
    const pc = grid[fr]?.[ff];
    if (!pc) return null;
    const t = pc.toLowerCase();
    const captured = grid[tr]?.[tf];
    const capVal = captured ? (PIECE_VAL[captured.toLowerCase()] || 0) : (t === "p" && ff !== tf ? 1 : 0);
    const movedVal = PIECE_VAL[t] || 0;

    const afterGrid = playGrid(grid, mv);
    const opp = turn === "w" ? "b" : "w";
    const oppWhite = opp === "w";
    const oppKing = findPiece(afterGrid, oppWhite ? "K" : "k");
    const givesCheck = !!(oppKing && attacked(afterGrid, oppKing.r, oppKing.f, turn === "w"));
    const destAttackedByOpp = attacked(afterGrid, tr, tf, oppWhite);
    const destDefendedByMe = attacked(afterGrid, tr, tf, turn === "w");

    if (capVal >= 3 && (!destAttackedByOpp || movedVal + 2 <= capVal)) {
      return { label: "FREE PIECE", color: "#00f59b" };
    }

    let forkTargets = 0;
    for (let er = 0; er < 8; er++) {
      for (let ef = 0; ef < 8; ef++) {
        const epc = afterGrid[er][ef];
        if (!epc || (epc === epc.toUpperCase()) !== oppWhite) continue;
        if (!pieceAttacksSquare(afterGrid, tr, tf, promo || t, er, ef, turn === "w")) continue;
        const et = epc.toLowerCase();
        const evalT = et === "k" ? 10 : (PIECE_VAL[et] || 0);
        if (evalT >= 3 && (evalT === 10 || evalT > movedVal || !attacked(afterGrid, er, ef, oppWhite))) {
          forkTargets++;
        }
      }
    }
    if (forkTargets >= 2) return { label: "FORK", color: "#00d4ff" };

    if (movedVal >= 3 && capVal < movedVal && destAttackedByOpp && lineCp(line) >= 80 && (!destDefendedByMe || movedVal >= 5)) {
      return { label: "SAC", color: "#1baca6" };
    }
    if (promo) return { label: "PROMO", color: "#c47aff" };
    if (givesCheck) return { label: "CHECK", color: "#ffb454" };
    if (t === "k" && Math.abs(tf - ff) === 2) return { label: "CASTLE", color: "#7cc0ff" };
    return null;
  }

  function scoreMoveStyle(grid, turn, uci, style, bestCp) {
    if (!uci || uci.length < 4 || style === "balanced") return 0;
    const ff = uci.charCodeAt(0) - 97, fr = +uci[1] - 1, tf = uci.charCodeAt(2) - 97, tr = +uci[3] - 1;
    const pc = grid[fr]?.[ff];
    if (!pc) return 0;
    const t = pc.toLowerCase();
    const captured = grid[tr]?.[tf];
    const capVal = captured ? (PIECE_VAL[captured.toLowerCase()] || 0) : 0;

    const afterGrid = playGrid(grid, uci);
    const opp = turn === "w" ? "b" : "w";
    const oppWhite = opp === "w";
    const oppKing = findPiece(afterGrid, oppWhite ? "K" : "k");
    const givesCheck = !!(oppKing && attacked(afterGrid, oppKing.r, oppKing.f, turn === "w"));
    const destAttacked = attacked(afterGrid, tr, tf, oppWhite);
    const destDefended = attacked(afterGrid, tr, tf, turn === "w");

    let score = 0;
    if (style === "aggro") {
      if (captured) score += 25 + capVal * 6;
      if (givesCheck) score += 35;
      if (turn === "w" ? tr >= 4 : tr <= 3) score += 15;
      if (oppKing && Math.max(Math.abs(tr - oppKing.r), Math.abs(tf - oppKing.f)) <= 2) score += 18;
    } else if (style === "solid") {
      if (t === "k" && Math.abs(tf - ff) === 2) score += 45;
      if (t === "q" && captured?.toLowerCase() === "q" && bestCp >= 100) score += 40;
      if (destDefended && !destAttacked) score += 22;
      if ((t === "n" || t === "b") && fr === (turn === "w" ? 0 : 7) && tr !== fr) score += 16;
      if (destAttacked && !destDefended) score -= 25;
    }
    return score;
  }

  function buildAnnotatedPgn(report) {
    if (!report || !report.plies) return "";
    const nagMap = { brilliant: "!!", great: "!", inaccuracy: "?!", mistake: "?", blunder: "??" };
    const headers = [
      `[Event "EXM Game Review"]`,
      `[WhiteAccuracy "${report.white.accuracy.toFixed(1)}%"]`,
      `[BlackAccuracy "${report.black.accuracy.toFixed(1)}%"]`,
      `[WhiteEloEst "${report.white.elo}"]`,
      `[BlackEloEst "${report.black.elo}"]`,
    ];
    const body = report.plies.map((p) => {
      const nag = nagMap[p.cls] || "";
      const prefix = p.turn === "w" ? `${Math.ceil(p.ply / 2)}. ` : (p.ply === 1 ? "1... " : "");
      const alt = !p.playedBest && p.cls !== "book" ? ` · Best: ${p.bestSan} (${p.bestEvalText})` : "";
      const comment = `{ ${p.afterEvalText} | ${p.meta.label}${alt} }`;
      return `${prefix}${p.san}${nag} ${comment}`;
    });
    return headers.join("\n") + "\n\n" + body.join(" ");
  }

  function mapFigurine(ch) {
    const map = { "♘": "N", "♞": "N", "♗": "B", "♝": "B", "♖": "R", "♜": "R", "♕": "Q", "♛": "Q", "♔": "K", "♚": "K" };
    if (map[ch]) return map[ch];
    if (/^[NBRQK]$/.test(ch)) return ch;
    return "";
  }

  function extractMoveText(node) {
    if (!node) return "";
    const rootEl = node.querySelector?.('.node-highlight-content, [class*="highlight-content"], [class*="move-text"]') || node;
    let out = "";
    const clsPieceMap = { knight: "N", bishop: "B", rook: "R", queen: "Q", king: "K" };
    const walk = (el) => {
      if (el.nodeType === 3) {
        out += el.nodeValue || "";
        return;
      }
      if (el.nodeType !== 1) return;
      const cls = typeof el.className === "string" ? el.className : "";
      if (/\b(time|clock|eval|score|classification|timestamp|move-number|glyph)\b/i.test(cls)) return;
      const fig = el.getAttribute?.("data-figurine");
      if (fig) {
        out += mapFigurine(fig);
        return;
      }
      if (/\b(icon-font-chess|piece-icon|figurine)\b/i.test(cls)) {
        const cm = cls.match(/\b(knight|bishop|rook|queen|king)\b/i);
        if (cm) out += clsPieceMap[cm[1].toLowerCase()] || "";
        return;
      }
      for (const ch of el.childNodes || []) walk(ch);
    };
    walk(rootEl);
    return out
      .replace(/[\uE000-\uF8FF\u200B-\u200F\uFEFF]/g, "")
      .replace(/\s+/g, "")
      .replace(/^\d+\.+/, "")
      .replace(/[!?]+$/g, "");
  }

  // Export pure helpers when loaded inside Node for verification tests.
  if (typeof window === "undefined") {
    if (typeof module !== "undefined" && module.exports) {
      module.exports = {
        START_FEN,
        CLASS_META,
        OPENINGS,
        OPENING_BY_PLACEMENT,
        detectOpeningByPlacement,
        buildArrowMarkup,
        playGrid,
        detectMotif,
        scoreMoveStyle,
        buildAnnotatedPgn,
        extractMoveText,
        fenToState,
        startState,
        stateToFen,
        genLegalMoves,
        applyMoveToState,
        moveToSan,
        parseSanMove,
        parsePgn,
        lineCp,
        toWhiteCp,
        winProbWhite,
        computeReviewReport,
      };
    }
    return;
  }

  // ---------- browser content script ----------

  if (window.__exmLoaded) return;
  window.__exmLoaded = true;

  const S = {
    enabled: true,
    arrows: true,
    evalBar: true,
    panelVisible: true,
    onlyMyTurn: false,
    depth: 20,
    panelPos: null,
    humanize: true,
    blunderRate: 20,
    maxCpLoss: 60,
    threatArrow: true,
    holdToPeek: false,
    reviewDepth: 12,
    theme: "obsidian",
    autoTurbo: true,
    style: "balanced",
    openingTrap: "none",
    openingTrapWhite: "none",
    openingTrapBlack: "none",
    customTrapPgn: "",
    soundPack: "wood",
    panelOpacity: 92,
    customAccent: "",
    autoReviewOnEnd: false,
    showTelemetry: true,
    multiPv: 3,
    spaceToPlay: true,
    tiltBrake: true,
    colorblind: false,
    smartResign: false,
    assistMode: "full",
    delayedArrows: false,
    skipOpeningMoves: false,
    tacticPing: true,
    limitElo: false,
    targetElo: 1800,
    autoPlay: false,
    autoBrain: true,
    timeFix: true,
    autoPlayHumanMouse: true,
    autoPremove: false,
    autoQueue: false,
    autoAcceptDraw: false,
    autoPlayPaceSync: true,
    autoPlayDelayMin: 500,
    autoPlayDelayMax: 1800,
    autoPlayMinDepth: 14,
    soundFx: true,
    miniHud: false,
    hashMb: 128,
    ponder: false,
    tablebase: true,
    threatOnlyTactical: false,
    drawAcceptCp: -300,
    safeAssistMode: false,
    sessionStats: { wins: 0, losses: 0, draws: 0, lossStreak: 0 },
    openingStats: {},
  };

  const THEMES = {
    obsidian: {
      name: "Obsidian Neon",
      bg: "rgba(12, 14, 20, 0.90)",
      hd: "rgba(19, 22, 32, 0.95)",
      card: "rgba(22, 26, 38, 0.88)",
      border: "rgba(255, 255, 255, 0.09)",
      accent: "#00f59b",
      accent2: "#00d4ff",
      third: "#ffb454",
      threat: "#ff4d6d",
      text: "#f1f4f9",
      muted: "#8b93a6",
    },
    gold: {
      name: "Midnight Gold",
      bg: "rgba(13, 12, 10, 0.92)",
      hd: "rgba(23, 20, 16, 0.96)",
      card: "rgba(27, 24, 18, 0.90)",
      border: "rgba(245, 196, 81, 0.16)",
      accent: "#f5c451",
      accent2: "#ffe08a",
      third: "#d98a4e",
      threat: "#ff5c6c",
      text: "#faf5e8",
      muted: "#a69c86",
    },
    cyber: {
      name: "Cyber Violet",
      bg: "rgba(16, 11, 26, 0.90)",
      hd: "rgba(26, 18, 43, 0.95)",
      card: "rgba(30, 22, 50, 0.88)",
      border: "rgba(196, 122, 255, 0.18)",
      accent: "#c47aff",
      accent2: "#00e5ff",
      third: "#ff66b2",
      threat: "#ff3d71",
      text: "#f3eeff",
      muted: "#9e91ba",
    },
    blood: {
      name: "Blood Moon",
      bg: "rgba(18, 10, 12, 0.91)",
      hd: "rgba(30, 16, 19, 0.95)",
      card: "rgba(34, 19, 23, 0.88)",
      border: "rgba(255, 56, 92, 0.18)",
      accent: "#ff385c",
      accent2: "#ff9e2c",
      third: "#ffd166",
      threat: "#00e5ff",
      text: "#faf0f2",
      muted: "#b09096",
    },
    stealth: {
      name: "Chess.com Stealth",
      bg: "rgba(33, 31, 28, 0.96)",
      hd: "rgba(38, 36, 33, 0.98)",
      card: "rgba(45, 43, 40, 0.94)",
      border: "rgba(255, 255, 255, 0.08)",
      accent: "#81b64c",
      accent2: "#95bb4a",
      third: "#e6912c",
      threat: "#ca3431",
      text: "#e2e0dd",
      muted: "#989693",
    },
  };
  const THEME_KEYS = Object.keys(THEMES);
  const GLYPH = { K: "♔", Q: "♕", R: "♖", B: "♗", N: "♘", P: "", k: "♚", q: "♛", r: "♜", b: "♝", n: "♞", p: "" };

  let board = null;
  let observer = null;
  let resizeObs = null;
  let scanTimer = null;
  let paceInterval = null;
  let boardInterval = null;
  let contextDead = false;
  let lastKey = "";
  let reqId = 0;
  let latestId = 0;
  let ctx = null; // { grid, turn, flipped, fen, hi }
  let lastLines = null;
  let manualFlipFor = null;
  let activeTab = "live"; // "live" | "review"
  let peeking = false;
  let bossHidden = false;
  let autoQueueTimer = null;
  let hoveredLineIdx = null;
  let lastDetectedOpening = "";
  let lastEvalCpWhite = 0;
  let lastEvalMateObj = null;
  let liveAccSamples = [];
  let lastMyEvalCpW = null;
  let turnStartedAt = Date.now();
  let lastPlacementForTimer = "";
  let prevWhiteEval = null; // { placement, cpW }
  let activePaceTarget = { min: 3.5, max: 7.5, label: "normal pace" };

  // Caches & live recording for instant Game Review
  const evalCache = new Map(); // `${placement} ${turn}` -> { depth, lines }
  let liveHistory = []; // recorded plies when DOM move list isn't readable
  let liveState = startState();

  // Auto-Play state
  let autoPlayTimer = null;
  let autoPlayCountdownInterval = null;
  let autoPlayTargetAt = 0;
  let autoPlayPendingUci = null;
  let autoPlayPendingSan = "";
  let autoPlayIsPremove = false;
  let autoPlayedPlacement = "";
  let autoPremovedPlacement = "";
  let lastCursorPt = null;

  // Game Review state
  let reviewIdSeq = 0;
  let activeReview = null; // { id, plies, posResults, total, doneCount, running, report, filterMistakes, selectedPly }

  const turnCache = new Map();

  const IS_LICHESS = location.hostname.includes("lichess.org");
  const isPuzzlePage = () => /\/(puzzles|training|storm|streak)\b/i.test(location.pathname);

  // (visibilitychange handled below with engine stop + tab-return re-orienting delay)

  // ---------- board reading (chess.com + lichess.org) ----------

  function isBoardFlipped(b) {
    if (!b) return false;
    if (IS_LICHESS || b.tagName === "CG-BOARD") {
      return !!b.closest?.(".cg-wrap")?.classList.contains("orientation-black");
    }
    return b.classList.contains("flipped");
  }

  function findBoard() {
    if (IS_LICHESS) {
      const cands = [...document.querySelectorAll("cg-board")].filter((b) => b.querySelector("piece"));
      if (!cands.length) return null;
      return cands.reduce((a, b) => (b.getBoundingClientRect().width > a.getBoundingClientRect().width ? b : a));
    }
    const cands = queryAllDeep("wc-chess-board, chess-board").filter(
      (b) => b.querySelector(".piece") || b.shadowRoot?.querySelector(".piece")
    );
    if (!cands.length) return null;
    return cands.reduce((a, b) => (b.getBoundingClientRect().width > a.getBoundingClientRect().width ? b : a));
  }

  const squareOf = (el) => {
    const m = typeof el.className === "string" && el.className.match(/\bsquare-(\d)(\d)\b/);
    return m ? { f: +m[1] - 1, r: +m[2] - 1 } : null;
  };

  function lichessSquareOf(el, boardRect, flipped) {
    const er = el.getBoundingClientRect();
    if (boardRect.width < 20 || boardRect.height < 20) return null;
    const sqW = boardRect.width / 8;
    const sqH = boardRect.height / 8;
    const col = Math.round((er.left - boardRect.left) / sqW);
    const row = Math.round((er.top - boardRect.top) / sqH);
    if (col < 0 || col > 7 || row < 0 || row > 7) return null;
    return {
      f: flipped ? 7 - col : col,
      r: flipped ? row : 7 - row,
    };
  }

  function readGrid(b) {
    const grid = Array.from({ length: 8 }, () => Array(8).fill(null));
    let wk = 0, bk = 0;

    if (IS_LICHESS || b.tagName === "CG-BOARD") {
      const br = b.getBoundingClientRect();
      const flipped = isBoardFlipped(b);
      const roleMap = { pawn: "p", knight: "n", bishop: "b", rook: "r", queen: "q", king: "k" };
      for (const el of b.querySelectorAll("piece")) {
        const cls = el.className || "";
        if (cls.includes("ghost")) continue;
        const isW = cls.includes("white");
        const isB = cls.includes("black");
        const rm = cls.match(/\b(pawn|knight|bishop|rook|queen|king)\b/);
        if ((!isW && !isB) || !rm) continue;
        const sq = lichessSquareOf(el, br, flipped);
        if (!sq) continue;
        const pc = isW ? roleMap[rm[1]].toUpperCase() : roleMap[rm[1]];
        grid[sq.r][sq.f] = pc;
        if (pc === "K") wk++;
        if (pc === "k") bk++;
      }
    } else {
      for (const el of (b.shadowRoot ? b.shadowRoot.querySelectorAll(".piece") : b.querySelectorAll(".piece"))) {
        const p = typeof el.className === "string" && el.className.match(/\b([wb])([pnbrqk])\b/);
        const sq = squareOf(el);
        if (!p || !sq) continue;
        const pc = p[1] === "w" ? p[2].toUpperCase() : p[2];
        grid[sq.r][sq.f] = pc;
        if (pc === "K") wk++;
        if (pc === "k") bk++;
      }
    }

    if (wk !== 1 || bk !== 1) return null;
    for (let f = 0; f < 8; f++) {
      if ((grid[0][f] || "").toLowerCase() === "p" || (grid[7][f] || "").toLowerCase() === "p") return null;
    }
    return grid;
  }

  function highlightInfo(b, g) {
    let hl = [];
    if (IS_LICHESS || b.tagName === "CG-BOARD") {
      const br = b.getBoundingClientRect();
      const flipped = isBoardFlipped(b);
      hl = [...b.querySelectorAll("square.last-move")].map((el) => lichessSquareOf(el, br, flipped)).filter(Boolean);
    } else {
      const root = b.shadowRoot || b;
      hl = [...root.querySelectorAll(".highlight")].map(squareOf).filter(Boolean);
    }
    if (hl.length !== 2) return null;
    for (const s of hl) {
      const pc = g[s.r][s.f];
      if (pc) return { turn: pc === pc.toUpperCase() ? "b" : "w", squares: hl, moved: s, piece: pc };
    }
    return null;
  }

  function castling(g) {
    let c = "";
    if (g[0][4] === "K") {
      if (g[0][7] === "R") c += "K";
      if (g[0][0] === "R") c += "Q";
    }
    if (g[7][4] === "k") {
      if (g[7][7] === "r") c += "k";
      if (g[7][0] === "r") c += "q";
    }
    return c || "-";
  }

  function enPassant(hi, turn) {
    if (!hi || hi.piece.toLowerCase() !== "p") return "-";
    const [a, b] = hi.squares;
    if (a.f !== b.f || Math.abs(a.r - b.r) !== 2) return "-";
    if (turn === "w" && hi.piece === "p" && hi.moved.r === 4) return String.fromCharCode(97 + a.f) + "6";
    if (turn === "b" && hi.piece === "P" && hi.moved.r === 3) return String.fromCharCode(97 + a.f) + "3";
    return "-";
  }

  // ---------- move formatting ----------

  function play(g, uci) {
    const n = g.map((row) => row.slice());
    const ff = uci.charCodeAt(0) - 97, fr = +uci[1] - 1, tf = uci.charCodeAt(2) - 97, tr = +uci[3] - 1, promo = uci[4];
    const pc = n[fr]?.[ff];
    if (!pc) return n;
    n[fr][ff] = null;
    if (pc.toLowerCase() === "p" && ff !== tf && !n[tr][tf]) n[fr][tf] = null;
    if (pc.toLowerCase() === "k" && Math.abs(tf - ff) === 2) {
      const rf = tf > ff ? 7 : 0, nf = tf > ff ? 5 : 3;
      n[fr][nf] = n[fr][rf];
      n[fr][rf] = null;
    }
    n[tr][tf] = promo ? (pc === pc.toUpperCase() ? promo.toUpperCase() : promo) : pc;
    return n;
  }

  function san(g, uci) {
    const ff = uci.charCodeAt(0) - 97, fr = +uci[1] - 1, tf = uci.charCodeAt(2) - 97, tr = +uci[3] - 1, promo = uci[4];
    const pc = g[fr]?.[ff];
    if (!pc) return uci;
    const t = pc.toLowerCase();
    const cap = !!g[tr][tf] || (t === "p" && ff !== tf);
    const dest = uci.slice(2, 4);
    if (t === "k" && Math.abs(tf - ff) === 2) return tf > ff ? "O-O" : "O-O-O";
    if (t === "p") return (cap ? uci[0] + "x" : "") + dest + (promo ? "=" + promo.toUpperCase() : "");
    return t.toUpperCase() + (cap ? "x" : "") + dest;
  }

  function pvText(g, pv, max = 7) {
    const out = [];
    let cur = g;
    for (const mv of pv.slice(0, max)) {
      out.push(san(cur, mv));
      cur = play(cur, mv);
    }
    return out.join(" ");
  }

  function evalText(line) {
    if (line.type === "mate") return (line.value < 0 ? "-M" : "M") + Math.abs(line.value);
    const v = line.value / 100;
    return (v > 0 ? "+" : "") + v.toFixed(2);
  }

  // ---------- closed shadow DOM panel + stealth SVG board overlay ----------

  const host = document.createElement("div"); // no id/class on page host for DOM stealth
  const root = host.attachShadow({ mode: "closed" });
  root.innerHTML = `
    <style>
      :host{
        --bg:rgba(12,14,20,.90);--hd:rgba(19,22,32,.95);--card:rgba(22,26,38,.88);
        --border:rgba(255,255,255,.09);--accent:#00f59b;--accent2:#00d4ff;--third:#ffb454;--threat:#ff4d6d;
        --text:#f1f4f9;--muted:#8b93a6;
      }
      *{box-sizing:border-box}
      .ov{position:fixed;pointer-events:none;z-index:2147483645;display:none}
      .eb{position:fixed;width:18px;z-index:2147483645;display:none;background:#12151c;border:1px solid var(--border);
        border-radius:6px;overflow:hidden;pointer-events:none;box-shadow:0 6px 18px rgba(0,0,0,.55)}
      .eb::after{content:"";position:absolute;left:0;right:0;top:50%;height:1px;background:rgba(128,128,128,.35);z-index:1}
      .eb-w{position:absolute;left:0;right:0;bottom:0;height:50%;background:linear-gradient(180deg,#ffffff 0%,#dfe5ee 100%);
        transition:height .3s cubic-bezier(.22,1,.36,1)}
      .eb-txt{position:absolute;left:0;right:0;text-align:center;font:800 8px/1 "Inter","Segoe UI",system-ui,sans-serif;
        letter-spacing:-.3px;padding:4px 0;z-index:2}
      .panel{position:fixed;width:328px;z-index:2147483647;background:var(--bg);color:var(--text);
        backdrop-filter:blur(18px) saturate(140%);-webkit-backdrop-filter:blur(18px) saturate(140%);
        font:12.5px/1.4 "Inter","Segoe UI",system-ui,-apple-system,sans-serif;border:1px solid var(--border);border-radius:14px;
        box-shadow:0 20px 50px rgba(0,0,0,.68),inset 0 1px 0 rgba(255,255,255,.06);overflow:hidden;user-select:none;
        -webkit-font-smoothing:antialiased}
      .hd{display:flex;align-items:center;gap:6px;padding:9px 11px;background:var(--hd);cursor:move;border-bottom:1px solid var(--border)}
      .logo{font-weight:900;letter-spacing:3px;color:var(--accent);font-size:13px;
        text-shadow:0 0 14px color-mix(in srgb,var(--accent) 45%,transparent)}
      .dot{width:7px;height:7px;border-radius:50%;background:#555;flex:none}
      .dot.think{background:#f2c94c;animation:p 1s infinite}
      .dot.done{background:var(--accent);box-shadow:0 0 8px var(--accent)}
      .dot.err{background:var(--threat)}
      @keyframes p{50%{opacity:.3}}
      .st{flex:1;color:var(--muted);font-size:10.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:500}
      .auto-pill{all:unset;cursor:pointer;display:inline-flex;align-items:center;gap:4px;padding:3px 7px;border-radius:99px;
        font-size:9.5px;font-weight:800;letter-spacing:.6px;color:var(--muted);background:rgba(255,255,255,.05);
        border:1px solid var(--border);transition:all .16s ease}
      .auto-pill:hover{color:var(--text);background:rgba(255,255,255,.1)}
      .auto-pill .ap-dot{width:5px;height:5px;border-radius:50%;background:currentColor;opacity:.6}
      .auto-pill.on{color:#0b0e13;background:var(--accent);border-color:var(--accent);
        box-shadow:0 0 12px color-mix(in srgb,var(--accent) 40%,transparent)}
      .auto-pill.on .ap-dot{opacity:1;animation:p .9s infinite}
      button.ic{all:unset;cursor:pointer;color:var(--muted);width:22px;height:22px;display:grid;place-items:center;
        border-radius:6px;transition:all .14s ease}
      button.ic:hover{color:var(--text);background:rgba(255,255,255,.08)}
      button.ic.on{color:var(--accent);background:color-mix(in srgb,var(--accent) 16%,transparent)}
      .tabs{display:grid;grid-template-columns:1fr 1fr;gap:4px;padding:6px 10px 0;background:rgba(0,0,0,.16)}
      .tab{text-align:center;padding:6px 0;font-size:10.5px;font-weight:800;letter-spacing:.8px;color:var(--muted);
        cursor:pointer;border-radius:8px 8px 0 0;border-bottom:2px solid transparent;transition:all .15s ease}
      .tab:hover{color:var(--text)}
      .tab.active{color:var(--accent);border-bottom-color:var(--accent);background:rgba(255,255,255,.035)}
      .opening{padding:5px 11px;font-size:11px;color:var(--accent2);background:rgba(0,0,0,.22);border-bottom:1px solid var(--border);
        white-space:nowrap;overflow:hidden;text-overflow:ellipsis;display:none;font-weight:600;letter-spacing:.1px}
      .opening.show{display:block}
      .bd{padding:9px 11px 11px}
      .turn{font-size:11px;color:var(--muted);display:flex;justify-content:space-between;align-items:center}
      .turn .who{font-weight:700;color:var(--text);font-size:11.5px}
      .ap-bar{display:none;margin-top:6px;padding:6px 9px;border-radius:8px;
        background:color-mix(in srgb,var(--accent) 13%,var(--card));border:1px solid color-mix(in srgb,var(--accent) 38%,transparent);
        align-items:center;justify-content:space-between;gap:8px;font-size:11px;font-weight:700;color:var(--accent)}
      .ap-bar.show{display:flex}
      .ap-cancel{all:unset;cursor:pointer;font-size:10px;font-weight:800;padding:2px 7px;border-radius:5px;
        background:rgba(255,255,255,.1);color:var(--text);transition:.14s}
      .ap-cancel:hover{background:var(--threat);color:#fff}
      .pace{margin-top:6px;background:var(--card);border-radius:8px;padding:6px 9px;border:1px solid var(--border)}
      .pace-top{display:flex;justify-content:space-between;font-size:10.5px;color:var(--muted);font-weight:600}
      .pace-bar{height:4px;border-radius:99px;background:rgba(255,255,255,.08);margin-top:5px;overflow:hidden}
      .pace-fill{height:100%;width:0%;background:var(--accent);border-radius:99px;transition:width .18s linear,background .2s}
      .alert{margin-top:6px;padding:6px 9px;border-radius:8px;background:color-mix(in srgb,var(--threat) 16%,transparent);
        border:1px solid color-mix(in srgb,var(--threat) 45%,transparent);color:#ff9eb0;font-size:11px;font-weight:600;display:none}
      .alert.show{display:block}
      .lines-wrap{position:relative}
      .lines-wrap.masked .lines{filter:blur(7px);opacity:.25}
      .peek-tip{display:none;position:absolute;inset:0;place-items:center;font-size:12px;font-weight:700;color:var(--text);pointer-events:none}
      .lines-wrap.masked .peek-tip{display:grid}
      .row{display:grid;grid-template-columns:22px 1fr auto;gap:2px 8px;align-items:center;
        padding:7px 9px;border-radius:9px;background:var(--card);margin-top:6px;border:1px solid var(--border);
        border-left:3px solid transparent;transition:all .15s ease;cursor:pointer}
      .row:hover{border-color:rgba(255,255,255,.18);transform:translateY(-1px);background:color-mix(in srgb,var(--card) 85%,#fff 5%)}
      .row.sel{border-color:color-mix(in srgb,var(--accent) 42%,transparent);
        box-shadow:0 4px 16px color-mix(in srgb,var(--accent) 14%,transparent)}
      .rk{width:20px;height:20px;border-radius:6px;display:grid;place-items:center;font-weight:900;color:#0b0e13;font-size:11px}
      .mv{font-size:14.5px;font-weight:800;display:flex;align-items:center;flex-wrap:wrap;letter-spacing:.1px}
      .sq{font-size:10.5px;color:var(--muted);font-weight:500;margin-left:5px}
      .badge{font-size:8.5px;font-weight:800;padding:1.5px 5px;border-radius:4px;margin-left:5px;letter-spacing:.4px}
      .ev{font-variant-numeric:tabular-nums;font-weight:800;font-size:12.5px;padding:2px 6px;border-radius:6px;background:rgba(255,255,255,.05)}
      .pv{grid-column:2/4;font-size:10.5px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .empty{color:var(--muted);font-size:11.5px;padding:12px 2px 4px;text-align:center}
      .collapsed .tabs,.collapsed .opening,.collapsed .bd{display:none}
      .hidden{display:none!important}

      /* Review tab */
      .rev-actions{display:flex;gap:6px;margin-bottom:7px}
      .btn-main{all:unset;cursor:pointer;flex:1;background:var(--accent);color:#0b0e13;font-weight:800;font-size:11.5px;
        padding:7px 10px;border-radius:8px;text-align:center;transition:filter .15s}
      .btn-main:hover{filter:brightness(1.08)}
      .btn-main.danger{background:var(--threat);color:#fff}
      .btn-sub{all:unset;cursor:pointer;background:var(--card);color:var(--text);font-size:11px;font-weight:600;
        padding:6px 10px;border-radius:8px;border:1px solid var(--border);transition:border-color .15s}
      .btn-sub:hover{border-color:var(--accent)}
      .pgn-box{display:none;margin-bottom:7px}
      .pgn-box.show{display:block}
      .pgn-box textarea{width:100%;height:58px;background:rgba(0,0,0,.35);color:var(--text);border:1px solid var(--border);
        border-radius:8px;padding:7px;font:11px/1.35 monospace;resize:vertical;outline:none}
      .prog{display:none;margin:6px 0;background:var(--card);padding:7px 9px;border-radius:8px;border:1px solid var(--border)}
      .prog.show{display:block}
      .prog-bar{height:5px;background:rgba(255,255,255,.1);border-radius:99px;overflow:hidden;margin-top:5px}
      .prog-fill{height:100%;width:0%;background:var(--accent);transition:width .12s}
      .acc-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:8px}
      .acc-card{position:relative;overflow:hidden;background:linear-gradient(155deg,color-mix(in srgb,var(--accent) 8%,var(--card)) 0%,var(--card) 100%);
        border:1px solid var(--border);border-radius:11px;padding:9px 8px;display:flex;align-items:center;gap:8px}
      .acc-ring{position:relative;width:44px;height:44px;flex:none}
      .acc-ring svg{width:44px;height:44px;transform:rotate(-90deg)}
      .acc-ring-val{position:absolute;inset:0;display:grid;place-items:center;font-size:11px;font-weight:900;color:var(--text);font-variant-numeric:tabular-nums}
      .acc-meta{display:flex;flex-direction:column;min-width:0;text-align:left}
      .acc-card .side{font-size:9.5px;color:var(--muted);text-transform:uppercase;letter-spacing:.7px;font-weight:800}
      .acc-card .elo{font-size:12px;color:var(--accent);font-weight:800;margin-top:1px;font-variant-numeric:tabular-nums}
      .acc-card .acpl{font-size:9.5px;color:var(--muted);font-variant-numeric:tabular-nums}
      .graph-wrap{position:relative;background:rgba(0,0,0,.38);border:1px solid var(--border);border-radius:10px;padding:5px;margin-bottom:8px}
      .graph-svg{width:100%;height:54px;display:block;cursor:pointer;border-radius:6px}
      .verdict{background:linear-gradient(135deg,color-mix(in srgb,var(--card) 92%,transparent) 0%,rgba(0,0,0,.22) 100%);
        border:1px solid var(--border);border-left:3.5px solid var(--accent);border-radius:10px;padding:8px 10px;margin-bottom:8px}
      .verdict-top{display:flex;justify-content:space-between;align-items:center;font-weight:800;font-size:12px;gap:6px}
      .verdict-badge{display:inline-flex;align-items:center;gap:4px;font-size:10px;font-weight:800;padding:1.5px 6px;border-radius:99px;color:#0b0e13}
      .verdict-sub{font-size:10.5px;color:var(--muted);margin-top:3px;line-height:1.35}
      .rev-nav{display:grid;grid-template-columns:repeat(4,1fr) auto;gap:4px;margin-bottom:8px}
      .rev-nav button{all:unset;cursor:pointer;text-align:center;padding:5px 6px;border-radius:7px;background:var(--card);
        border:1px solid var(--border);font-size:11px;font-weight:700;color:var(--text);transition:.14s}
      .rev-nav button:hover{border-color:var(--accent);color:var(--accent)}
      .counts{display:grid;grid-template-columns:repeat(4,1fr);gap:4px;margin-bottom:8px;font-size:10px}
      .cnt{background:var(--card);border:1px solid var(--border);border-radius:7px;padding:4px 6px;display:flex;justify-content:space-between;align-items:center;font-variant-numeric:tabular-nums}
      .rev-filter{display:flex;justify-content:space-between;align-items:center;font-size:10.5px;color:var(--muted);margin-bottom:5px;gap:4px}
      .rev-list{max-height:178px;overflow-y:auto;display:flex;flex-direction:column;gap:4px;padding-right:2px}
      .rev-list::-webkit-scrollbar{width:4px}
      .rev-list::-webkit-scrollbar-thumb{background:rgba(255,255,255,.16);border-radius:99px}
      .rev-row{display:grid;grid-template-columns:28px 1fr auto auto;gap:6px;align-items:center;padding:5.5px 8px;
        border-radius:8px;background:var(--card);font-size:11px;cursor:pointer;border:1px solid transparent;transition:.12s}
      .rev-row:hover{border-color:rgba(255,255,255,.16);background:rgba(255,255,255,.04)}
      .rev-row.cur{border-color:var(--accent);background:color-mix(in srgb,var(--accent) 14%,var(--card));box-shadow:0 0 12px color-mix(in srgb,var(--accent) 16%,transparent)}
      .rev-sym{font-weight:900;font-size:10px;padding:2px 6px;border-radius:5px;color:#0b0e13;text-align:center;min-width:22px}
      .stats-strip{display:flex;align-items:center;justify-content:space-between;padding:5px 11px;font-size:10.5px;
        background:rgba(0,0,0,.22);border-top:1px solid var(--border);color:var(--muted)}
      .stats-vals{display:flex;gap:8px;font-variant-numeric:tabular-nums;font-weight:700}
      .stats-w{color:var(--accent)}
      .stats-l{color:var(--threat)}
      .stats-d{color:var(--third)}
      .stats-rst{all:unset;cursor:pointer;font-size:9.5px;color:var(--muted);padding:1px 5px;border-radius:4px;border:1px solid var(--border)}
      .stats-rst:hover{color:var(--text);border-color:var(--accent)}
      .wdl{display:flex;height:4px;border-radius:99px;overflow:hidden;margin-top:5px;background:rgba(255,255,255,.08);gap:1px}
      .wdl-w{background:#eef1f6;transition:width .25s ease}
      .wdl-d{background:#6e7688;transition:width .25s ease}
      .wdl-b{background:#232834;transition:width .25s ease}
      .panel.mini{width:236px}
      .panel.mini .tabs,.panel.mini .opening,.panel.mini .pace,.panel.mini .alert,.panel.mini .stats-strip,.panel.mini .row:not(:first-child),.panel.mini .pv{display:none!important}
      .panel.pulse{box-shadow:0 0 0 1px var(--accent),0 20px 50px color-mix(in srgb,var(--accent) 28%,transparent)}
      .panel.pulse-threat,.eb.pulse-threat{box-shadow:0 0 0 2px var(--threat),0 0 28px color-mix(in srgb,var(--threat) 45%,transparent)!important}
    </style>
    <svg class="ov" viewBox="0 0 800 800"></svg>
    <div class="eb"><div class="eb-w"></div><span class="eb-txt">0.0</span></div>
    <div class="panel">
      <div class="hd">
        <span class="logo">EXM</span><span class="dot"></span><span class="st">looking for a board…</span>
        <button class="auto-pill" title="Toggle Auto-Play (Alt+A)"><span class="ap-dot"></span>AUTO</button>
        <button class="ic theme-btn" title="Switch theme">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 0 0 18c1.5 0 2.5-1 2.5-2.2 0-.6-.2-1.1-.6-1.5-.4-.4-.6-.9-.6-1.5 0-1.1.9-2 2-2h2.2c2 0 3.5-1.6 3.5-3.6C21 6.3 17 3 12 3z"/></svg>
        </button>
        <button class="ic peek" title="Hold Alt or V to peek">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/></svg>
        </button>
        <button class="ic flip" title="Wrong side to move? Flip it">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 16V4m0 0L3 8m4-4l4 4M17 8v12m0 0l4-4m-4 4l-4-4"/></svg>
        </button>
        <button class="ic mini-btn" title="Compact Mini HUD">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="3" width="18" height="18" rx="3"/><line x1="9" y1="3" x2="9" y2="21"/></svg>
        </button>
        <button class="ic min" title="Collapse">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="5" y1="12" x2="19" y2="12"/></svg>
        </button>
        <button class="ic close" title="Hide (Alt+X)">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></svg>
        </button>
      </div>
      <div class="tabs">
        <div class="tab active" data-tab="live">LIVE</div>
        <div class="tab" data-tab="review">REVIEW</div>
      </div>
      <div class="opening"></div>
      <div class="bd" id="view-live">
        <div class="turn"><span class="who"></span><span class="hint">click any move to play</span></div>
        <div class="wdl" title="Win / Draw / Loss probability"><div class="wdl-w" style="width:34%"></div><div class="wdl-d" style="width:32%"></div><div class="wdl-b" style="width:34%"></div></div>
        <div class="ap-bar">
          <span class="ap-status">Auto-playing…</span>
          <button class="ap-cancel" title="Cancel queued move (Esc)">Cancel</button>
        </div>
        <div class="pace">
          <div class="pace-top"><span class="pace-elapsed">0.0s</span><span class="pace-target">normal (3.5–7.5s)</span></div>
          <div class="pace-bar"><div class="pace-fill"></div></div>
        </div>
        <div class="alert"></div>
        <div class="lines-wrap">
          <div class="lines"><div class="empty">open a game or analysis board</div></div>
          <div class="peek-tip">Hold Alt or V to peek</div>
        </div>
      </div>
      <div class="bd hidden" id="view-review">
        <div class="rev-actions">
          <button class="btn-main rev-run">Review This Game</button>
          <button class="btn-sub pgn-toggle" title="Paste custom PGN">PGN</button>
        </div>
        <div class="pgn-box">
          <textarea placeholder="Optional: paste PGN here if chess.com move list isn't visible…"></textarea>
        </div>
        <div class="prog">
          <div style="display:flex;justify-content:space-between;font-size:11px"><span class="prog-txt">Preparing…</span><span class="prog-pct">0%</span></div>
          <div class="prog-bar"><div class="prog-fill"></div></div>
        </div>
        <div class="rev-body"><div class="empty">Click "Review This Game" for an instant, ad-free Stockfish 19 review right inside EXM.</div></div>
      </div>
      <div class="stats-strip">
        <div class="stats-vals">
          <span class="stats-w">W 0</span>
          <span class="stats-l">L 0</span>
          <span class="stats-d">D 0</span>
          <span class="stats-pct">0%</span>
        </div>
        <button class="stats-rst" title="Reset session stats">Reset</button>
      </div>
    </div>`;

  const $ = (s) => root.querySelector(s);
  const panel = $(".panel");
  const ov = $(".ov");
  const eb = $(".eb");
  const ebFill = $(".eb-w");
  const ebTxt = $(".eb-txt");

  function curTheme() {
    return THEMES[S.theme] || THEMES.obsidian;
  }

  function applyTheme() {
    const t = curTheme();
    const accent = S.customAccent && /^#[0-9a-f]{6}$/i.test(S.customAccent) ? S.customAccent : t.accent;
    const op = Math.max(0.6, Math.min(1, (Number(S.panelOpacity) || 92) / 100));
    panel.style.opacity = String(op);
    for (const el of [panel, eb]) {
      el.style.setProperty("--bg", t.bg);
      el.style.setProperty("--hd", t.hd);
      el.style.setProperty("--card", t.card);
      el.style.setProperty("--border", t.border);
      el.style.setProperty("--accent", accent);
      el.style.setProperty("--accent2", t.accent2);
      el.style.setProperty("--third", t.third);
      el.style.setProperty("--threat", t.threat);
      el.style.setProperty("--text", t.text);
      el.style.setProperty("--muted", t.muted);
    }
    $(".theme-btn").title = `Theme: ${t.name} (click to switch)`;
  }

  function syncOverlayRect() {
    const peekHidden = S.holdToPeek && !peeking && activeTab === "live";
    const visibleBoard = board && board.isConnected && S.enabled && !bossHidden && !peekHidden;
    if (!visibleBoard) {
      ov.style.display = "none";
      eb.style.display = "none";
      return;
    }
    const r = board.getBoundingClientRect();
    if (r.width < 20 || r.height < 20) {
      ov.style.display = "none";
      eb.style.display = "none";
      return;
    }
    if (S.arrows) {
      ov.style.display = "block";
      ov.style.left = r.left + "px";
      ov.style.top = r.top + "px";
      ov.style.width = r.width + "px";
      ov.style.height = r.height + "px";
    } else {
      ov.style.display = "none";
    }
    if (S.evalBar) {
      eb.style.display = "block";
      eb.style.top = r.top + "px";
      eb.style.height = r.height + "px";
      eb.style.left = (r.left >= 22 ? r.left - 20 : r.right + 4) + "px";
    } else {
      eb.style.display = "none";
    }
  }

  function updateEvalBar(cpWhite, mateObj) {
    lastEvalCpWhite = cpWhite;
    lastEvalMateObj = mateObj || null;
    const wpW = winProbWhite(cpWhite);
    const flipped = !!ctx?.flipped;
    const pct = Math.max(2, Math.min(98, wpW * 100));

    if (!flipped) {
      ebFill.style.top = "auto";
      ebFill.style.bottom = "0";
      ebFill.style.height = pct.toFixed(1) + "%";
    } else {
      ebFill.style.bottom = "auto";
      ebFill.style.top = "0";
      ebFill.style.height = pct.toFixed(1) + "%";
    }

    let txt = "0.0";
    if (mateObj && mateObj.type === "mate") {
      const sideSign = mateObj.turn === "w" ? 1 : -1;
      const v = mateObj.value * sideSign;
      txt = (v > 0 ? "M" : "-M") + Math.abs(v);
    } else {
      const v = cpWhite / 100;
      txt = Math.abs(v) >= 10 ? Math.round(v) + "" : (v > 0 ? "+" : "") + v.toFixed(1);
    }
    ebTxt.textContent = txt;

    const whiteDominates = wpW >= 0.5;
    const putBottom = flipped ? !whiteDominates : whiteDominates;
    ebTxt.style.bottom = putBottom ? "2px" : "auto";
    ebTxt.style.top = putBottom ? "auto" : "2px";
    ebTxt.style.color = whiteDominates ? "#111" : "#eef1f6";

    // Update WDL probability bar
    const drawP = Math.max(0.04, 0.36 * Math.exp(-Math.pow(cpWhite / 220, 2)));
    const wP = Math.max(0.02, Math.min(0.96, wpW * (1 - drawP * 0.5)));
    const bP = Math.max(0.02, 1 - wP - drawP);
    const wEl = $(".wdl-w"), dEl = $(".wdl-d"), bEl = $(".wdl-b");
    if (wEl && dEl && bEl) {
      wEl.style.width = (wP * 100).toFixed(1) + "%";
      dEl.style.width = (drawP * 100).toFixed(1) + "%";
      bEl.style.width = (bP * 100).toFixed(1) + "%";
    }
  }

  function placePanel() {
    const pos = S.panelPos || { x: window.innerWidth - 325, y: 90 };
    const x = Math.min(Math.max(0, pos.x), window.innerWidth - 60);
    const y = Math.min(Math.max(0, pos.y), window.innerHeight - 40);
    panel.style.left = x + "px";
    panel.style.top = y + "px";
  }

  (function dragging() {
    let dx = 0, dy = 0, on = false;
    $(".hd").addEventListener("mousedown", (e) => {
      if (e.target.closest("button")) return;
      on = true;
      const r = panel.getBoundingClientRect();
      dx = e.clientX - r.left;
      dy = e.clientY - r.top;
      e.preventDefault();
    });
    window.addEventListener("mousemove", (e) => {
      if (!on) return;
      panel.style.left = e.clientX - dx + "px";
      panel.style.top = e.clientY - dy + "px";
    });
    window.addEventListener("mouseup", () => {
      if (!on) return;
      on = false;
      const r = panel.getBoundingClientRect();
      save({ panelPos: { x: Math.round(r.left), y: Math.round(r.top) } });
    });
  })();

  $(".min").addEventListener("click", () => panel.classList.toggle("collapsed"));
  $(".mini-btn").addEventListener("click", () => save({ miniHud: !S.miniHud }));
  $(".close").addEventListener("click", () => save({ panelVisible: false }));

  let audioCtx = null;
  let audioUnlocked = false;
  const unlockAudio = (e) => {
    if (!e || e.isTrusted) {
      audioUnlocked = true;
      if (audioCtx && audioCtx.state === "suspended") {
        audioCtx.resume().catch(() => {});
      }
      window.removeEventListener("pointerdown", unlockAudio, true);
      window.removeEventListener("keydown", unlockAudio, true);
    }
  };
  window.addEventListener("pointerdown", unlockAudio, { capture: true, passive: true });
  window.addEventListener("keydown", unlockAudio, { capture: true, passive: true });

  function playMoveSound(kind = "move") {
    if (!S.soundFx || !audioUnlocked || S.soundPack === "silent") return;
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === "suspended") {
        audioCtx.resume().catch(() => {});
        return;
      }
      const now = audioCtx.currentTime;
      const pack = S.soundPack || "wood";
      const mult = pack === "crisp" ? 1.35 : pack === "minimal" ? 0.85 : 1.0;
      const playWood = (freq, dur, vol = 0.08, delay = 0) => {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = kind === "check" ? "triangle" : pack === "crisp" ? "triangle" : "sine";
        osc.frequency.setValueAtTime(freq * mult, now + delay);
        osc.frequency.exponentialRampToValueAtTime(Math.max(60, freq * mult * 0.45), now + delay + dur);
        gain.gain.setValueAtTime(pack === "minimal" ? vol * 0.55 : vol, now + delay);
        gain.gain.exponentialRampToValueAtTime(0.001, now + delay + dur);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now + delay);
        osc.stop(now + delay + dur);
      };
      if (kind === "capture") {
        playWood(240, 0.055, 0.11, 0);
        playWood(150, 0.045, 0.07, 0.015);
      } else if (kind === "check") {
        playWood(660, 0.06, 0.08, 0);
        playWood(880, 0.07, 0.07, 0.06);
      } else {
        playWood(190, 0.045, 0.08, 0);
      }
    } catch {}
  }

  function pulsePanel() {
    panel.classList.add("pulse");
    setTimeout(() => panel.classList.remove("pulse"), 320);
  }

  function flashThreat() {
    panel.classList.add("pulse-threat");
    eb.classList.add("pulse-threat");
    setTimeout(() => {
      panel.classList.remove("pulse-threat");
      eb.classList.remove("pulse-threat");
    }, 650);
  }
  $(".peek").addEventListener("click", () => save({ holdToPeek: !S.holdToPeek }));
  $(".auto-pill").addEventListener("click", () => {
    const next = !S.autoPlay;
    if (!next) cancelAutoPlay();
    save({ autoPlay: next });
  });
  $(".ap-cancel").addEventListener("click", () => cancelAutoPlay());
  $(".stats-rst").addEventListener("click", () => {
    save({ sessionStats: { wins: 0, losses: 0, draws: 0 } });
  });

  let recordedResultKey = "";

  function renderSessionStats() {
    const st = S.sessionStats || { wins: 0, losses: 0, draws: 0 };
    const total = (st.wins || 0) + (st.losses || 0) + (st.draws || 0);
    const pct = total ? Math.round(((st.wins + st.draws * 0.5) / total) * 100) : 0;
    const wEl = $(".stats-w"), lEl = $(".stats-l"), dEl = $(".stats-d"), pEl = $(".stats-pct");
    if (wEl) wEl.textContent = `W ${st.wins || 0}`;
    if (lEl) lEl.textContent = `L ${st.losses || 0}`;
    if (dEl) dEl.textContent = `D ${st.draws || 0}`;
    if (pEl) pEl.textContent = `${pct}%`;
  }

  function findNewGameButton() {
    const isVisible = (el) => el && !el.disabled && (el.offsetParent !== null || el.getClientRects().length > 0);
    if (IS_LICHESS) {
      const direct = document.querySelector(".follow-up a.button, .follow-up button.button, .rcontrols a.rematch, .rcontrols button.rematch");
      if (isVisible(direct)) return direct;
      return [...document.querySelectorAll(".rcontrols a, .rcontrols button, .follow-up a, .follow-up button")].find(
        (el) => isVisible(el) && /new opponent|rematch|play again/i.test(el.textContent || "")
      );
    }
    const selectors = [
      '[data-cy="game-over-modal-new-game-button"]',
      '[data-cy="new-game-index-play"]',
      ".game-over-modal-buttons button",
      ".game-over-buttons-component button",
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (isVisible(el)) return el;
    }
    return [...document.querySelectorAll("button, a")].find((el) => {
      if (!isVisible(el)) return false;
      const txt = ((el.innerText || el.textContent || "") + " " + (el.getAttribute("aria-label") || "")).trim();
      return /^(new\s*\d+\s*min|new game|play again|rematch)$/i.test(txt) || /\bnew\s+\d+\s*min\b/i.test(txt);
    });
  }

  function clickElement(el) {
    if (!el) return;
    try {
      el.focus?.();
      el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, view: window }));
      el.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, cancelable: true, view: window }));
      el.click();
    } catch {}
  }

  function scheduleAutoQueue(retries = 8) {
    if (!S.enabled || !S.autoPlay || !S.autoQueue || bossHidden || autoQueueTimer) return;
    const delayMs = 1600 + Math.floor(Math.random() * 1200);
    autoQueueTimer = setTimeout(() => {
      autoQueueTimer = null;
      if (!S.enabled || !S.autoPlay || !S.autoQueue || bossHidden) return;
      const btn = findNewGameButton();
      if (btn) {
        clickElement(btn);
      } else if (retries > 0) {
        scheduleAutoQueue(retries - 1);
      }
    }, delayMs);
  }

  function recordGameResult(outcome, key) {
    if (!outcome || recordedResultKey === key) return;
    recordedResultKey = key;
    const cur = { wins: 0, losses: 0, draws: 0, lossStreak: 0, ...(S.sessionStats || {}) };
    if (outcome === "win") {
      cur.wins++;
      cur.lossStreak = 0;
    } else if (outcome === "loss") {
      cur.losses++;
      cur.lossStreak = (cur.lossStreak || 0) + 1;
    } else if (outcome === "draw") {
      cur.draws++;
    }
    save({ sessionStats: cur });
    scheduleAutoQueue();
  }

  function checkAndRecordGameResult(placement, flipped) {
    if (placement === START_PLACEMENT) {
      recordedResultKey = "";
      return;
    }
    const mine = flipped ? "b" : "w";
    const last = liveHistory[liveHistory.length - 1];
    if (last && last.placementAfter === placement) {
      if (last.isCheckmate) {
        recordGameResult(last.turn === mine ? "win" : "loss", `mate:${placement}`);
        return;
      }
      if (last.isStalemate) {
        recordGameResult("draw", `stale:${placement}`);
        return;
      }
    }
    if (IS_LICHESS) {
      const statusEl = document.querySelector(".rcontrols .status");
      const txt = (statusEl?.textContent || "").toLowerCase();
      if (txt.includes("white is victorious")) recordGameResult(mine === "w" ? "win" : "loss", `li:${placement}:${txt}`);
      else if (txt.includes("black is victorious")) recordGameResult(mine === "b" ? "win" : "loss", `li:${placement}:${txt}`);
      else if (txt.includes("draw") || txt.includes("stalemate")) recordGameResult("draw", `li:${placement}:${txt}`);
    } else {
      const modal = document.querySelector(".game-over-modal-content, .board-modal-container-container");
      const txt = (modal?.textContent || "").toLowerCase();
      if (txt.includes("you won") || (mine === "w" && txt.includes("white won")) || (mine === "b" && txt.includes("black won"))) {
        recordGameResult("win", `cc:${placement}:win`);
      } else if (txt.includes("you lost") || (mine === "w" && txt.includes("black won")) || (mine === "b" && txt.includes("white won"))) {
        recordGameResult("loss", `cc:${placement}:loss`);
      } else if (txt.includes("draw")) {
        recordGameResult("draw", `cc:${placement}:draw`);
      }
    }
  }
  $(".theme-btn").addEventListener("click", () => {
    const idx = THEME_KEYS.indexOf(S.theme);
    const next = THEME_KEYS[(idx + 1) % THEME_KEYS.length];
    save({ theme: next });
  });
  $(".flip").addEventListener("click", () => {
    if (!ctx) return;
    const placement = ctx.fen.split(" ")[0];
    manualFlipFor = manualFlipFor === placement ? null : placement;
    lastKey = "";
    scan();
  });

  root.querySelectorAll(".tab").forEach((t) =>
    t.addEventListener("click", () => switchTab(t.dataset.tab))
  );

  function switchTab(tab) {
    activeTab = tab;
    hoveredLineIdx = null;
    root.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.tab === tab));
    $("#view-live").classList.toggle("hidden", tab !== "live");
    $("#view-review").classList.toggle("hidden", tab !== "review");
    redrawCurrentOverlay();
  }

  // Smart manual takeover: if the user clicks/drags on the board themselves, cancel any queued auto-play move
  window.addEventListener(
    "pointerdown",
    (e) => {
      if (e.isTrusted && autoPlayTimer && board && board.contains(e.target)) {
        cancelAutoPlay();
      }
    },
    true
  );

  // Hold-to-peek, boss key, auto-play & panel toggle keys
  window.addEventListener("keydown", (e) => {
    if (e.altKey && e.key.toLowerCase() === "h") {
      e.preventDefault();
      bossHidden = !bossHidden;
      if (bossHidden) {
        cancelAutoPlay();
        if (autoQueueTimer) {
          clearTimeout(autoQueueTimer);
          autoQueueTimer = null;
        }
      }
      apply();
      return;
    }
    if (e.altKey && e.key.toLowerCase() === "x") {
      save({ panelVisible: !S.panelVisible });
      return;
    }
    if (e.altKey && e.key.toLowerCase() === "a") {
      e.preventDefault();
      const next = !S.autoPlay;
      if (!next) cancelAutoPlay();
      save({ autoPlay: next });
      return;
    }
    if (e.key === "Escape" && (autoPlayTimer || S.autoPlay)) {
      cancelAutoPlay();
      return;
    }
    const tag = (e.target?.tagName || "").toLowerCase();
    if (tag !== "input" && tag !== "textarea" && !e.altKey && !e.ctrlKey && !e.metaKey) {
      if ((e.key === "1" || e.key === "2" || e.key === "3") && S.enabled && !bossHidden && activeTab === "live" && lastLines?.length && ctx) {
        const idx = +e.key - 1;
        const uci = lastLines[idx]?.pv?.[0];
        if (uci) {
          e.preventDefault();
          cancelAutoPlay();
          autoPlayedPlacement = ctx.fen.split(" ")[0];
          executeUciMove(uci);
          return;
        }
      }
    }
    // Spacebar to execute Stockfish's top move on demand (Move-Confirm mode)
    if (S.spaceToPlay && e.code === "Space" && !e.altKey && !e.ctrlKey && !e.metaKey && tag !== "input" && tag !== "textarea" && activeTab === "live" && lastLines?.length && ctx && !bossHidden) {
      const mine = ctx.flipped ? "b" : "w";
      if (ctx.turn === mine) {
        const sel = getActiveMoveSelection(lastLines);
        const uci = (lastLines[sel.idx] || lastLines[0])?.pv?.[0];
        if (uci) {
          e.preventDefault();
          cancelAutoPlay();
          autoPlayedPlacement = ctx.fen.split(" ")[0];
          executeUciMove(uci);
          return;
        }
      }
    }
    if (!S.holdToPeek) return;
    if (tag === "input" || tag === "textarea") return;
    if (e.key === "Alt" || e.key.toLowerCase() === "v") {
      if (!peeking) {
        peeking = true;
        updatePeekVisuals();
      }
    }
  });

  window.addEventListener("keyup", (e) => {
    // Spacebar to execute Stockfish's top move on demand (Move-Confirm mode)
    if (S.spaceToPlay && e.code === "Space" && !e.altKey && !e.ctrlKey && !e.metaKey && tag !== "input" && tag !== "textarea" && activeTab === "live" && lastLines?.length && ctx && !bossHidden) {
      const mine = ctx.flipped ? "b" : "w";
      if (ctx.turn === mine) {
        const sel = getActiveMoveSelection(lastLines);
        const uci = (lastLines[sel.idx] || lastLines[0])?.pv?.[0];
        if (uci) {
          e.preventDefault();
          cancelAutoPlay();
          autoPlayedPlacement = ctx.fen.split(" ")[0];
          executeUciMove(uci);
          return;
        }
      }
    }
    if (!S.holdToPeek) return;
    if (e.key === "Alt" || e.key.toLowerCase() === "v") {
      if (peeking) {
        peeking = false;
        updatePeekVisuals();
      }
    }
  });

  window.addEventListener("blur", () => {
    if (peeking) {
      peeking = false;
      updatePeekVisuals();
    }
  });

  window.addEventListener("resize", () => {
    placePanel();
    syncOverlayRect();
  });
  window.addEventListener("scroll", syncOverlayRect, true);

  function updatePeekVisuals() {
    $(".peek").classList.toggle("on", !!S.holdToPeek);
    const masked = !!(S.holdToPeek && !peeking);
    $(".lines-wrap").classList.toggle("masked", masked);
    redrawCurrentOverlay();
  }

  function setStatus(text, state) {
    $(".st").textContent = text;
    $(".dot").className = "dot" + (state ? " " + state : "");
  }

  function setEmpty(text) {
    $(".lines").innerHTML = `<div class="empty">${text}</div>`;
  }

  // ---------- clock reader, eval-gap guarded humanizer, playstyle & pace ----------

  function parseClockText(txt, el) {
    const m = txt.match(/(?:(\d+):)?(\d{1,2}):(\d{2}(?:\.\d+)?)/);
    if (m) return (+(m[1] || 0)) * 3600 + (+m[2]) * 60 + parseFloat(m[3]);
    const sub = txt.match(/^(\d{1,2}\.\d+)$/);
    if (sub && (!el || el.closest?.('[class*="clock"]') || el.tagName === "WC-CLOCK")) return parseFloat(sub[1]);
    return null;
  }

  function readClockPair() {
    if (IS_LICHESS) {
      const myEl = document.querySelector(".rclock-bottom .time");
      const oppEl = document.querySelector(".rclock-top .time");
      return {
        my: myEl ? parseClockText((myEl.textContent || "").trim(), myEl) : null,
        opp: oppEl ? parseClockText((oppEl.textContent || "").trim(), oppEl) : null,
      };
    }
    const cands = queryAllDeep('wc-clock, .clock-component, [data-cy="clock-time"], [class*="clock-time"]');
    let topY = Infinity, topSec = null;
    let botY = -1, botSec = null;
    for (const el of cands) {
      const r = el.getBoundingClientRect();
      if (r.width < 10 || r.height < 10) continue;
      const secs = parseClockText((el.textContent || "").trim(), el);
      if (secs == null) continue;
      if (r.top < topY) { topY = r.top; topSec = secs; }
      if (r.top > botY) { botY = r.top; botSec = secs; }
    }
    // Require two distinct vertically separated clocks so we never compare a clock against itself
    if (botY - topY < 80) return { my: botSec, opp: null };
    return { my: botSec, opp: topSec };
  }

  function readMyClockSeconds() {
    return readClockPair().my;
  }

  function readOpponentClockSeconds() {
    return readClockPair().opp;
  }

  function hashString(str) {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      hash = ((hash << 5) - hash) + str.charCodeAt(i);
      hash |= 0;
    }
    return Math.abs(hash);
  }

  function getActiveMoveSelection(lines) {
    if (!ctx || lines.length <= 1) return { idx: 0, reason: "best" };
    const bestCp = lineCp(lines[0]);
    const secondCp = lineCp(lines[1]);

    // Guard 1: never throw away an obvious forced "only move" or mating tactic
    if ((lines[0].type === "mate" && lines[0].value > 0 && lines[1].type !== "mate") || bestCp - secondCp >= 140) {
      return { idx: 0, reason: "only" };
    }

    // Anti-Tilt / Lose-Streak Guard: after 2+ losses in a row, lock #1 to stop the bleeding
    if ((S.sessionStats?.lossStreak || 0) >= 2) {
      return { idx: 0, reason: "tilt" };
    }

    // Auto Brain smart limiter: lock #1 in critical/defensive spots so we never throw the game
    if (S.autoBrain) {
      if (bestCp <= -45 || bestCp - secondCp >= 105 || (lines[0].type === "mate" && lines[0].value > 0)) {
        return { idx: 0, reason: "clutch" };
      }
    }

    const effBlunderRate = S.limitElo
      ? Math.round(Math.max(6, Math.min(55, 52 - (S.targetElo - 1000) * 0.026)))
      : S.blunderRate;
    const effMaxLoss = S.limitElo
      ? Math.round(Math.max(25, Math.min(130, 125 - (S.targetElo - 1000) * 0.055)))
      : (S.maxCpLoss || 60);

    if (S.humanize) {
      const seed = hashString(ctx.fen);
      if (seed % 100 < effBlunderRate) {
        const order = lines.length >= 3 && seed % 2 === 0 ? [2, 1] : [1];
        for (const c of order) {
          if (!lines[c]) continue;
          const candCp = lineCp(lines[c]);
          if (candCp <= -3000) continue; // never walk into mate
          const limit = bestCp >= 250 && candCp >= 175 ? Math.max(110, effMaxLoss) : effMaxLoss;
          if (bestCp - candCp <= limit) {
            return { idx: c, reason: "human" };
          }
        }
      }
    }

    if (S.style && S.style !== "balanced") {
      const styleGap = bestCp >= 220 ? 80 : 45;
      let bestIdx = 0;
      let bestStyleScore = -9999;
      for (let i = 0; i < Math.min(3, lines.length); i++) {
        const candCp = lineCp(lines[i]);
        if (candCp <= -3000 || bestCp - candCp > styleGap) continue;
        const sc = scoreMoveStyle(ctx.grid, ctx.turn, lines[i].pv[0], S.style, bestCp);
        if (sc > bestStyleScore) {
          bestStyleScore = sc;
          bestIdx = i;
        }
      }
      if (bestIdx > 0 || bestStyleScore >= 25) {
        return { idx: bestIdx, reason: S.style };
      }
    }

    return { idx: 0, reason: "best" };
  }

  // ---------- auto-play, premoves & human-like move execution ----------
  let animToken = 0;
  let gameDragBias = Math.random() < 0.65 ? 0.85 : 0.2;
  let sessionGameCount = 0;

  // Track real user cursor passively so synthetic paths start from the actual pointer
  document.addEventListener(
    "pointermove",
    (e) => {
      if (e.isTrusted) lastCursorPt = { x: e.clientX, y: e.clientY };
    },
    { passive: true, capture: true }
  );

  // Stop background engine work when tab is hidden; track tab return for natural re-orienting delay
  let tabReturnedAt = 0;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") {
      cancelAutoPlay();
      if (isContextAlive()) {
        chrome.runtime.sendMessage({ type: "exm-stop" }).catch(() => {});
      }
    } else {
      tabReturnedAt = Date.now();
      lastKey = "";
      scheduleScan();
    }
  });

  // Keyboard navigation in Game Review (ArrowLeft / ArrowRight, Shift for key moments)
  document.addEventListener("keydown", (e) => {
    if (activeTab !== "review" || !activeReview?.report || e.target?.matches?.("input,textarea,select")) return;
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const plies = activeReview.report.plies;
    if (!plies.length) return;
    const cur = resolveCurrentReviewPly();
    const dir = e.key === "ArrowRight" ? 1 : -1;
    let next = cur + dir;
    if (e.shiftKey) {
      const keyClasses = new Set(["inaccuracy", "mistake", "blunder", "brilliant", "great"]);
      while (next >= 1 && next <= plies.length && !keyClasses.has(plies[next - 1].cls)) {
        next += dir;
      }
    }
    next = Math.max(1, Math.min(plies.length, next));
    if (next !== cur) {
      e.preventDefault();
      jumpToReviewPly(next);
    }
  });

  // Organic bell-curved random in [0, 1]
  function humanRand() {
    return (Math.random() + Math.random() + Math.random()) / 3;
  }

  // Right-skewed log-normal-like random in [0, 1] (lots of quick moves, occasional long tanks)
  function humanSkewRand() {
    const u = Math.max(0.001, Math.random());
    const v = Math.random();
    const z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    const val = Math.exp(z * 0.45 - 0.35);
    return Math.max(0, Math.min(1, val / 2.2));
  }

  function squareToClientPoint(sq, flipped) {
    if (!board || !sq || sq.length < 2) return null;
    const r = board.getBoundingClientRect();
    if (r.width < 20 || r.height < 20) return null;
    const f = sq.charCodeAt(0) - 97;
    const rank = +sq[1] - 1;
    if (f < 0 || f > 7 || rank < 0 || rank > 7) return null;
    const col = flipped ? 7 - f : f;
    const row = flipped ? rank : 7 - rank;
    const sqW = r.width / 8;
    const sqH = r.height / 8;
    // Slight human-like random offset inside the central area of the square
    const jx = (humanRand() - 0.5) * sqW * 0.34;
    const jy = (humanRand() - 0.5) * sqH * 0.34;
    return {
      x: r.left + (col + 0.5) * sqW + jx,
      y: r.top + (row + 0.5) * sqH + jy,
    };
  }

  function dispatchPointer(type, x, y, buttons = 0) {
    const target = document.elementFromPoint(x, y) || board;
    if (!target) return;
    const base = {
      bubbles: true,
      cancelable: true,
      composed: true,
      clientX: x,
      clientY: y,
      button: 0,
      buttons,
      view: window,
    };
    if (type.startsWith("pointer")) {
      try {
        target.dispatchEvent(new PointerEvent(type, { ...base, pointerId: 1, pointerType: "mouse", isPrimary: true }));
      } catch {}
    } else {
      target.dispatchEvent(new MouseEvent(type, base));
    }
    lastCursorPt = { x, y };
  }

  function dispatchBoardClick(x, y) {
    dispatchPointer("pointerdown", x, y, 1);
    dispatchPointer("mousedown", x, y, 1);
    dispatchPointer("pointerup", x, y, 0);
    dispatchPointer("mouseup", x, y, 0);
    dispatchPointer("click", x, y, 0);
  }

  function animateHumanPath(fromPt, toPt, durationMs, dragging, onDone, token = animToken) {
    const steps = Math.max(6, Math.min(24, Math.round(durationMs / 13)));
    const dx = toPt.x - fromPt.x;
    const dy = toPt.y - fromPt.y;
    const dist = Math.hypot(dx, dy) || 1;
    // Cubic Bezier with two independent perpendicular control offsets for organic hand arc
    const bow1 = (Math.random() - 0.5) * Math.min(58, dist * 0.25);
    const bow2 = (Math.random() - 0.5) * Math.min(48, dist * 0.2);
    const c1x = fromPt.x + dx * 0.33 - (dy / dist) * bow1;
    const c1y = fromPt.y + dy * 0.33 + (dx / dist) * bow1;
    const c2x = fromPt.x + dx * 0.67 - (dy / dist) * bow2;
    const c2y = fromPt.y + dy * 0.67 + (dx / dist) * bow2;
    // Occasional slight overshoot (18% chance on longer moves)
    const overshoot = !dragging && dist > 90 && Math.random() < 0.18 ? 4 + Math.random() * 6 : 0;
    const endX = toPt.x + (overshoot ? (dx / dist) * overshoot : 0);
    const endY = toPt.y + (overshoot ? (dy / dist) * overshoot : 0);

    let step = 0;
    const baseStepMs = durationMs / steps;
    const tick = () => {
      if (token !== animToken || !board || !board.isConnected) return;
      step++;
      const t = Math.min(1, step / steps);
      // Smooth ease-in-out cubic
      const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      const inv = 1 - e;
      const jx = step < steps ? (Math.random() - 0.5) * 1.4 : 0;
      const jy = step < steps ? (Math.random() - 0.5) * 1.4 : 0;
      const x =
        inv * inv * inv * fromPt.x +
        3 * inv * inv * e * c1x +
        3 * inv * e * e * c2x +
        e * e * e * endX +
        jx;
      const y =
        inv * inv * inv * fromPt.y +
        3 * inv * inv * e * c1y +
        3 * inv * e * e * c2y +
        e * e * e * endY +
        jy;
      const btns = dragging ? 1 : 0;
      dispatchPointer("pointermove", x, y, btns);
      dispatchPointer("mousemove", x, y, btns);
      if (step < steps) {
        const jitterMs = Math.max(6, baseStepMs * (0.82 + Math.random() * 0.36));
        setTimeout(tick, jitterMs);
      } else if (overshoot) {
        setTimeout(() => {
          if (token !== animToken || !board || !board.isConnected) return;
          dispatchPointer("pointermove", toPt.x, toPt.y, btns);
          dispatchPointer("mousemove", toPt.x, toPt.y, btns);
          onDone();
        }, 18 + Math.floor(Math.random() * 24));
      } else {
        onDone();
      }
    };
    tick();
  }

  function handlePromotionClick(promo, side, placementBefore = "") {
    if (!promo) return;
    const cls = (side === "b" ? "b" : "w") + promo.toLowerCase();
    const roleMap = { q: "queen", r: "rook", b: "bishop", n: "knight" };
    let tries = 0;
    const poll = () => {
      // Stop polling early if auto-queen already completed the move
      if (placementBefore && board) {
        const curGrid = readGrid(board);
        if (curGrid && placementOf(curGrid) !== placementBefore) return;
      }
      let promoEl = null;
      if (IS_LICHESS) {
        const role = roleMap[promo.toLowerCase()] || "queen";
        promoEl = document.querySelector(`#promotion-choice piece.${role}`);
      } else {
        promoEl =
          document.querySelector(`.promotion-piece.${cls}`) ||
          board?.querySelector(`.promotion-piece.${cls}`) ||
          document.querySelector(`[class*="promotion-piece"][class*="${cls}"]`);
      }
      if (promoEl) {
        const pr = promoEl.getBoundingClientRect();
        dispatchBoardClick(pr.left + pr.width / 2, pr.top + pr.height / 2);
      } else if (++tries < 14) {
        setTimeout(poll, 30);
      }
    };
    setTimeout(poll, 25);
  }

  // Reliable human-like execution: curved approach -> click source -> curved move -> click target
  // (Click-move-click is 100% reliable on Chess.com shadowRoot wc-chess-board and Lichess; never gets stuck mid-drag)
  function executeUciMove(uci) {
    if (S.safeAssistMode) return false;
    if (!board || !ctx || !uci || uci.length < 4) return false;
    const expectedPlacement = ctx.fen.split(" ")[0];
    const token = ++animToken;
    const fromSq = uci.slice(0, 2);
    const toSq = uci.slice(2, 4);
    const promo = uci[4] || "";
    const p1 = squareToClientPoint(fromSq, ctx.flipped);
    const p2 = squareToClientPoint(toSq, ctx.flipped);
    if (!p1 || !p2) return false;
    const mySide = ctx.flipped ? "b" : "w";

    const scheduleVerifyFallback = () => {
      setTimeout(() => {
        if (token !== animToken || !board || !board.isConnected || !S.enabled) return;
        const curG = readGrid(board);
        if (curG && placementOf(curG) === expectedPlacement) {
          // Clean direct click fallback if first attempt was absorbed by site UI
          const fp1 = squareToClientPoint(fromSq, ctx.flipped);
          const fp2 = squareToClientPoint(toSq, ctx.flipped);
          if (fp1 && fp2) {
            dispatchBoardClick(fp1.x, fp1.y);
            setTimeout(() => {
              if (token !== animToken || !board || !board.isConnected) return;
              dispatchBoardClick(fp2.x, fp2.y);
              handlePromotionClick(promo, mySide, expectedPlacement);
            }, 90);
          }
        }
      }, 1150);
    };

    if (!S.autoPlayHumanMouse) {
      dispatchBoardClick(p1.x, p1.y);
      const gapMs = 60 + Math.floor(Math.random() * 65);
      setTimeout(() => {
        if (token !== animToken || !board || !board.isConnected) return;
        if (ctx?.fen.split(" ")[0] !== expectedPlacement) return;
        dispatchBoardClick(p2.x, p2.y);
        handlePromotionClick(promo, mySide, expectedPlacement);
        scheduleVerifyFallback();
      }, gapMs);
      return true;
    }

    // Fitts's Law distance-scaled mouse speed + click-move-click (or occasional drag on Lichess)
    const startPt = lastCursorPt || {
      x: p1.x + (Math.random() - 0.5) * 90,
      y: p1.y + (Math.random() - 0.5) * 90,
    };
    const approachDist = Math.hypot(p1.x - startPt.x, p1.y - startPt.y);
    const moveDist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const approachMs = Math.round(50 + Math.log2(approachDist + 16) * 12 + humanRand() * 45);
    const moveMs = Math.round(65 + Math.log2(moveDist + 16) * 16 + humanRand() * 60);
    const useDrag = IS_LICHESS && Math.random() < gameDragBias;

    animateHumanPath(startPt, p1, approachMs, false, () => {
      const hoverPause = 24 + Math.floor(Math.random() * 52);
      setTimeout(() => {
        if (token !== animToken || !board || !board.isConnected) return;
        if (ctx?.fen.split(" ")[0] !== expectedPlacement) return;
        if (useDrag) {
          dispatchPointer("pointerdown", p1.x, p1.y, 1);
          dispatchPointer("mousedown", p1.x, p1.y, 1);
          animateHumanPath(p1, p2, moveMs, true, () => {
            if (token !== animToken || !board || !board.isConnected) return;
            if (ctx?.fen.split(" ")[0] !== expectedPlacement) return;
            dispatchPointer("pointerup", p2.x, p2.y, 0);
            dispatchPointer("mouseup", p2.x, p2.y, 0);
            dispatchPointer("click", p2.x, p2.y, 0);
            handlePromotionClick(promo, mySide, expectedPlacement);
            scheduleVerifyFallback();
          }, token);
        } else {
          dispatchBoardClick(p1.x, p1.y);
          animateHumanPath(p1, p2, moveMs, false, () => {
            const settlePause = 18 + Math.floor(Math.random() * 40);
            setTimeout(() => {
              if (token !== animToken || !board || !board.isConnected) return;
              if (ctx?.fen.split(" ")[0] !== expectedPlacement) return;
              dispatchBoardClick(p2.x, p2.y);
              handlePromotionClick(promo, mySide, expectedPlacement);
              scheduleVerifyFallback();
            }, settlePause);
          }, token);
        }
      }, hoverPause);
    }, token);
    return true;
  }

  function updateAutoPlayBar() {
    const bar = $(".ap-bar");
    if (!bar) return;
    if (!autoPlayTimer || !autoPlayPendingUci) {
      bar.classList.remove("show");
      return;
    }
    const rem = Math.max(0, (autoPlayTargetAt - Date.now()) / 1000);
    const verb = autoPlayIsPremove ? "Premoving" : "Auto-playing";
    $(".ap-status").textContent = `${verb} ${autoPlayPendingSan || autoPlayPendingUci} in ${rem.toFixed(1)}s`;
    bar.classList.add("show");
  }

  function cancelAutoPlay() {
    animToken++;
    if (autoPlayTimer) {
      clearTimeout(autoPlayTimer);
      autoPlayTimer = null;
    }
    if (autoPlayCountdownInterval) {
      clearInterval(autoPlayCountdownInterval);
      autoPlayCountdownInterval = null;
    }
    autoPlayPendingUci = null;
    autoPlayPendingSan = "";
    autoPlayIsPremove = false;
    autoPlayTargetAt = 0;
    updateAutoPlayBar();
  }

  function computeAutoBrainPlan(lines, hi, grid) {
    const myClock = readMyClockSeconds();
    let pieceCount = 0;
    if (grid) {
      for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) if (grid[r][f]) pieceCount++;
    }
    const estMovesLeft = pieceCount >= 26 ? 34 : pieceCount >= 14 ? 22 : 13;

    // Emergency clock protection — never flag
    if (myClock != null && myClock < 6) {
      return { min: 0.12, max: 0.3, label: "🧠 panic (<6s)" };
    }
    if (myClock != null && myClock < 15) {
      return { min: 0.25, max: 0.72, label: "🧠 bullet (<15s)" };
    }
    if (myClock != null && myClock < 30) {
      return { min: 0.45, max: 1.45, label: "🧠 time-save (<30s)" };
    }

    const baseBudget = myClock != null ? Math.max(0.8, Math.min(7.5, myClock / estMovesLeft)) : 3.6;
    const hardCap = myClock != null ? Math.min(10.5, myClock * 0.13) : 9.0;

    if (!lines || !lines.length) {
      return { min: +(baseBudget * 0.6).toFixed(1), max: +(baseBudget * 1.2).toFixed(1), label: "🧠 auto brain" };
    }

    const best = lines[0];
    const second = lines[1];
    const bestCp = lineCp(best);
    const secondCp = second ? lineCp(second) : bestCp - 999;
    const gap = bestCp - secondCp;

    const mv = best.pv[0];
    const tf = mv.charCodeAt(2) - 97;
    const tr = +mv[3] - 1;
    const isRecapture = hi?.moved && hi.moved.f === tf && hi.moved.r === tr && gap > 90;

    if (lines.length === 1 || isRecapture) {
      const lo = Math.max(0.35, Math.min(1.1, baseBudget * 0.3));
      const hiSec = Math.max(lo + 0.35, Math.min(2.1, baseBudget * 0.65));
      return { min: +lo.toFixed(1), max: +hiSec.toFixed(1), label: "🧠 snap" };
    }

    if (pieceCount >= 28 && lastDetectedOpening) {
      const lo = Math.max(0.5, Math.min(1.5, baseBudget * 0.35));
      const hiSec = Math.max(lo + 0.5, Math.min(2.8, baseBudget * 0.75));
      return { min: +lo.toFixed(1), max: +hiSec.toFixed(1), label: "🧠 book" };
    }

    if (bestCp <= -45 || gap >= 105 || (best.type === "mate" && best.value > 0)) {
      const lo = Math.max(0.9, Math.min(hardCap * 0.65, baseBudget * 0.95));
      const hiSec = Math.max(lo + 0.7, Math.min(hardCap, baseBudget * 1.75));
      return { min: +lo.toFixed(1), max: +hiSec.toFixed(1), label: "🧠 clutch" };
    }

    if (gap <= 30 && pieceCount >= 12) {
      const lo = Math.max(1.1, Math.min(hardCap * 0.65, baseBudget * 1.05));
      const hiSec = Math.max(lo + 0.9, Math.min(hardCap, baseBudget * 1.9));
      return applyTimeFix({ min: +lo.toFixed(1), max: +hiSec.toFixed(1), label: "🧠 deep think" }, myClock);
    }

    const lo = Math.max(0.6, Math.min(hardCap * 0.55, baseBudget * 0.65));
    const hiSec = Math.max(lo + 0.6, Math.min(hardCap, baseBudget * 1.25));
    return applyTimeFix({ min: +lo.toFixed(1), max: +hiSec.toFixed(1), label: "🧠 cruise" }, myClock);
  }

  function applyTimeFix(plan, myClock) {
    // Never burn time if under 60s, or if opponent clock is unreadable/low, or if we aren't clearly ahead
    if (!S.timeFix || myClock == null || myClock < 60) return plan;
    const oppClock = readOpponentClockSeconds();
    if (oppClock == null || oppClock < 15) return plan;
    const lead = myClock - oppClock;
    if (lead < 20 || myClock < oppClock * 1.15) return plan;
    // Gentle, strictly capped burn: max +2.8s extra, never exceeding 6% of remaining clock or 6.5s total
    const maxAllowed = Math.min(6.5, myClock * 0.06);
    const extra = Math.min(2.8, lead * 0.08, Math.max(0, maxAllowed - plan.max));
    if (extra < 0.4) return plan;
    const nextMin = Math.min(maxAllowed * 0.75, plan.min + extra * 0.45);
    const nextMax = Math.min(maxAllowed, plan.max + extra);
    return {
      min: +nextMin.toFixed(1),
      max: +Math.max(nextMin + 0.3, nextMax).toFixed(1),
      label: "⏱ time fix",
    };
  }

  function computeAutoPlayDelayMs(isPremove = false) {
    const myClock = readMyClockSeconds();
    if (isPremove) {
      if (myClock != null && myClock < 15) {
        return Math.round(280 + humanRand() * 380);
      }
      return Math.round(950 + humanRand() * 1350);
    }
    const elapsedMs = Math.max(0, Date.now() - turnStartedAt);
    if (S.autoBrain || S.autoPlayPaceSync) {
      const target = S.autoBrain ? computeAutoBrainPlan(lastLines, ctx?.hi, ctx?.grid) : activePaceTarget;
      const spread = Math.max(0.2, target.max - target.min);
      // Right-skewed timing + slight session fatigue variance after 10+ games
      const fatigueScale = 1 + Math.min(0.15, Math.max(0, sessionGameCount - 8) * 0.012);
      let targetSec = (target.min + humanSkewRand() * spread) * fatigueScale;
      if (S.autoPlayHumanMouse && target.max > 1.5 && Math.random() < 0.1) {
        targetSec += 0.35 + humanRand() * 0.75;
      }
      // Hard safety clamp against remaining clock so Auto Brain can NEVER flag you
      if (myClock != null) {
        if (myClock < 6) targetSec = Math.min(targetSec, 0.25);
        else if (myClock < 15) targetSec = Math.min(targetSec, 0.65);
        else if (myClock < 30) targetSec = Math.min(targetSec, 1.35);
        else targetSec = Math.min(targetSec, Math.min(8.0, myClock * 0.08));
      }
      return Math.max(140, Math.round(targetSec * 1000 - elapsedMs));
    }
    const lo = Math.max(120, Number(S.autoPlayDelayMin) || 500);
    const hi = Math.max(lo, Number(S.autoPlayDelayMax) || 1800);
    let ms = Math.round(lo + humanRand() * (hi - lo));
    if (myClock != null && myClock < 15) ms = Math.min(ms, 600);
    return ms;
  }

  function maybeScheduleAutoPlay(lines, depth, done) {
    if (!S.enabled || !S.autoPlay || !ctx || !board || activeTab !== "live" || activeReview?.running) return;
    if (document.visibilityState !== "visible") return;
    if (!lines || !lines.length) return;
    const mine = ctx.flipped ? "b" : "w";
    const placement = ctx.fen.split(" ")[0];
    const targetMinDepth = Math.min(S.depth || 20, S.autoPlayMinDepth || 14);

    // Opponent's turn -> optional Auto-Premove (or zero-flagging <3s lock) using predicted reply pv[1]
    if (ctx.turn !== mine) {
      const myClock = readMyClockSeconds();
      const emergencyFlagLock = myClock != null && myClock < 3;
      if (!S.autoPremove && !emergencyFlagLock) return;
      if (autoPremovedPlacement === placement || autoPlayTimer) return;
      if (!done && !emergencyFlagLock && depth < Math.max(10, targetMinDepth - 2)) return;

      const oppMove = lines[0]?.pv?.[0];
      const replyUci = lines[0]?.pv?.[1];
      if (!oppMove || !replyUci || replyUci.length < 4) return;

      // Don't robotically premove every single move; favor recaptures/obvious replies or ~45% of turns
      const isRecapturePremove = oppMove.slice(2, 4) === replyUci.slice(2, 4);
      if (!emergencyFlagLock && !isRecapturePremove && (myClock == null || myClock >= 15) && hashString(placement + "pm") % 100 >= 45) {
        autoPremovedPlacement = placement;
        return;
      }

      const afterOppGrid = play(ctx.grid, oppMove);
      const replySan = san(afterOppGrid, replyUci);
      const delayMs = computeAutoPlayDelayMs(true);

      autoPlayPendingUci = replyUci;
      autoPlayPendingSan = replySan;
      autoPlayIsPremove = true;
      autoPlayTargetAt = Date.now() + delayMs;
      const expectedPlacement = placement;

      autoPlayTimer = setTimeout(() => {
        autoPlayTimer = null;
        if (autoPlayCountdownInterval) {
          clearInterval(autoPlayCountdownInterval);
          autoPlayCountdownInterval = null;
        }
        if (!S.enabled || !S.autoPlay || !S.autoPremove || !ctx || ctx.fen.split(" ")[0] !== expectedPlacement) {
          updateAutoPlayBar();
          return;
        }
        const moveToPlay = autoPlayPendingUci;
        autoPlayPendingUci = null;
        autoPlayPendingSan = "";
        autoPlayIsPremove = false;
        autoPremovedPlacement = expectedPlacement;
        updateAutoPlayBar();
        executeUciMove(moveToPlay);
      }, delayMs);

      updateAutoPlayBar();
      autoPlayCountdownInterval = setInterval(updateAutoPlayBar, 100);
      return;
    }

    // Our turn -> Auto-Play (check color-specific or global Opening Trap Mode first!)
    if (autoPlayedPlacement === placement || autoPlayTimer || bossHidden) return;
    const activeTrapKey =
      (ctx.turn === "w" ? S.openingTrapWhite : S.openingTrapBlack) !== "none"
        ? ctx.turn === "w"
          ? S.openingTrapWhite
          : S.openingTrapBlack
        : S.openingTrap;
    const trap = getTrapMove(activeTrapKey, placement, ctx.turn, S.customTrapPgn);
    if (!trap && !done && depth < targetMinDepth) return;

    const sel = getActiveMoveSelection(lines);
    const chosen = lines[sel.idx] || lines[0];
    const uci = trap ? trap.uci : chosen?.pv?.[0];
    if (!uci) return;

    let delayMs = computeAutoPlayDelayMs(false);
    // Natural pre-game delay on move 1 as White
    if (placement === START_PLACEMENT && ctx.turn === "w") {
      delayMs = Math.max(delayMs, Math.round(800 + humanRand() * 1600));
    }
    // Natural re-orienting pause when returning from another tab
    if (tabReturnedAt && Date.now() - tabReturnedAt < 1800) {
      delayMs = Math.max(delayMs, Math.round(650 + humanRand() * 750));
    }
    autoPlayPendingUci = uci;
    autoPlayPendingSan = san(ctx.grid, uci);
    autoPlayIsPremove = false;
    autoPlayTargetAt = Date.now() + delayMs;
    const expectedPlacement = placement;

    autoPlayTimer = setTimeout(() => {
      autoPlayTimer = null;
      if (autoPlayCountdownInterval) {
        clearInterval(autoPlayCountdownInterval);
        autoPlayCountdownInterval = null;
      }
      if (!S.enabled || !S.autoPlay || !ctx || ctx.fen.split(" ")[0] !== expectedPlacement) {
        updateAutoPlayBar();
        return;
      }
      const moveToPlay = autoPlayPendingUci;
      autoPlayPendingUci = null;
      autoPlayPendingSan = "";
      autoPlayIsPremove = false;
      autoPlayedPlacement = expectedPlacement;
      updateAutoPlayBar();
      const tf = moveToPlay.charCodeAt(2) - 97, tr = +moveToPlay[3] - 1;
      const isCap = !!ctx.grid[tr]?.[tf];
      const afterG = play(ctx.grid, moveToPlay);
      const oppK = findPiece(afterG, ctx.turn === "w" ? "k" : "K");
      const isChk = !!(oppK && attacked(afterG, oppK.r, oppK.f, ctx.turn === "w"));
      playMoveSound(isChk ? "check" : isCap ? "capture" : "move");
      pulsePanel();
      executeUciMove(moveToPlay);
    }, delayMs);

    updateAutoPlayBar();
    autoPlayCountdownInterval = setInterval(updateAutoPlayBar, 100);
  }

  // ---------- think-time pace hint ----------

  function computePaceTarget(lines, hi, grid) {
    if (S.autoBrain) {
      return computeAutoBrainPlan(lines, hi, grid);
    }
    const myClock = S.autoTurbo ? readMyClockSeconds() : null;
    if (myClock != null && myClock < 10) return { min: 0.2, max: 0.9, label: "⚡ turbo (<10s)" };
    if (myClock != null && myClock < 25) return { min: 0.5, max: 1.8, label: "⚡ fast (<25s)" };

    if (!lines || !lines.length) return { min: 3.5, max: 7.5, label: "normal pace" };
    const best = lines[0];
    const second = lines[1];
    const bestCp = lineCp(best);
    const secondCp = second ? lineCp(second) : bestCp - 999;
    const gap = bestCp - secondCp;

    const mv = best.pv[0];
    const tf = mv.charCodeAt(2) - 97;
    const tr = +mv[3] - 1;
    const isRecapture = hi?.moved && hi.moved.f === tf && hi.moved.r === tr && gap > 100;
    if (lines.length === 1 || isRecapture) {
      return { min: 0.8, max: 2.2, label: "snap move" };
    }
    let pieceCount = 0;
    for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) if (grid[r][f]) pieceCount++;
    if (pieceCount >= 28 || gap > 100) {
      return { min: 2.0, max: 4.5, label: "quick move" };
    }
    if (gap <= 35 && pieceCount >= 12) {
      return { min: 7.5, max: 14.0, label: "tank (sharp)" };
    }
    return { min: 3.5, max: 7.5, label: "normal pace" };
  }

  function updatePaceBar() {
    if (activeTab !== "live" || !S.enabled || !S.panelVisible) return;
    const elapsed = Math.max(0, (Date.now() - turnStartedAt) / 1000);
    const { min, max, label } = activePaceTarget;
    const t = curTheme();
    $(".pace-elapsed").textContent = elapsed.toFixed(1) + "s";
    $(".pace-target").textContent = `${label} (${min}–${max}s)`;
    const fill = $(".pace-fill");
    const pct = Math.min(100, (elapsed / max) * 100);
    fill.style.width = pct + "%";
    fill.style.background = elapsed < min ? t.accent2 : elapsed <= max ? t.accent : t.third;
  }
  paceInterval = setInterval(updatePaceBar, 200);

  // ---------- live rendering & arrows ----------

  function renderLines(lines) {
    if (!ctx) return;
    if (!lines.length) {
      setEmpty("no legal moves — game over");
      clearArrows();
      return;
    }
    const t = curTheme();
    const cols = [t.accent, t.accent2, t.third];
    const sel = getActiveMoveSelection(lines);
    $(".lines").innerHTML = lines
      .slice(0, 3)
      .map((l, i) => {
        const mv = l.pv[0];
        const pc = ctx.grid[+mv[1] - 1][mv.charCodeAt(0) - 97] || "";
        const isChosen = i === sel.idx;
        let badge = "";
        if (i === sel.idx && (S.humanize || sel.reason === "aggro" || sel.reason === "solid" || sel.reason === "only" || sel.reason === "clutch" || sel.reason === "tilt")) {
          if (sel.reason === "only") {
            badge = `<span class="badge" style="background:color-mix(in srgb,${t.accent2} 22%,transparent);color:${t.accent2}">ONLY</span>`;
          } else if (sel.reason === "tilt") {
            badge = `<span class="badge" style="background:color-mix(in srgb,${t.threat} 22%,transparent);color:${t.threat}">TILT GUARD</span>`;
          } else if (sel.reason === "clutch") {
            badge = `<span class="badge" style="background:color-mix(in srgb,${t.accent} 24%,transparent);color:${t.accent}">CLUTCH</span>`;
          } else if (sel.reason === "human") {
            badge = `<span class="badge" style="background:color-mix(in srgb,${t.third} 22%,transparent);color:${t.third}">HUMAN</span>`;
          } else if (sel.reason === "aggro") {
            badge = `<span class="badge" style="background:color-mix(in srgb,${t.threat} 22%,transparent);color:${t.threat}">AGGRO</span>`;
          } else if (sel.reason === "solid") {
            badge = `<span class="badge" style="background:color-mix(in srgb,${t.accent2} 22%,transparent);color:${t.accent2}">SOLID</span>`;
          } else if (S.humanize) {
            badge = `<span class="badge" style="background:color-mix(in srgb,${t.accent} 22%,transparent);color:${t.accent}">BEST</span>`;
          }
        }
        const motif = detectMotif(ctx.grid, ctx.turn, l);
        const motifBadge = motif
          ? `<span class="badge" style="background:color-mix(in srgb,${motif.color} 20%,transparent);color:${motif.color}">${motif.label}</span>`
          : "";
        return `<div class="row${isChosen ? " sel" : ""}" data-idx="${i}" style="border-left-color:${cols[i]}">
          <span class="rk" style="background:${cols[i]}">${i + 1}</span>
          <span class="mv">${GLYPH[pc] || ""} ${san(ctx.grid, mv)}<span class="sq">${mv.slice(0, 2)}→${mv.slice(2, 4)}</span>${badge}${motifBadge}</span>
          <span class="ev">${evalText(l)}</span>
          <span class="pv">${pvText(ctx.grid, l.pv)}</span>
        </div>`;
      })
      .join("");

    root.querySelectorAll(".row[data-idx]").forEach((row) => {
      row.addEventListener("mouseenter", () => {
        hoveredLineIdx = +row.dataset.idx;
        redrawCurrentOverlay();
      });
      row.addEventListener("mouseleave", () => {
        if (hoveredLineIdx === +row.dataset.idx) {
          hoveredLineIdx = null;
          redrawCurrentOverlay();
        }
      });
      row.addEventListener("click", () => {
        const idx = +row.dataset.idx;
        const uci = lines[idx]?.pv?.[0];
        if (!uci || !ctx) return;
        cancelAutoPlay();
        autoPlayedPlacement = ctx.fen.split(" ")[0];
        executeUciMove(uci);
      });
    });

    redrawCurrentOverlay();
  }

  function center(sq, flipped) {
    const f = sq.charCodeAt(0) - 97, r = +sq[1] - 1;
    return flipped ? [(7 - f) * 100 + 50, r * 100 + 50] : [f * 100 + 50, (7 - r) * 100 + 50];
  }

  function buildArrow(id, uci, color, width, alpha, headSize, flipped, dashed = false) {
    return buildArrowMarkup(id, uci, color, width, alpha, headSize, flipped, dashed);
  }

  const GLOW_DEF = `<filter id="exm-glow" x="-30%" y="-30%" width="160%" height="160%">
    <feDropShadow dx="0" dy="1" stdDeviation="3.5" flood-color="#000" flood-opacity="0.55"/></filter>`;

  let delayedArrowTimer = null;

  function drawLiveArrows(lines) {
    clearTimeout(delayedArrowTimer);
    if (!S.arrows || !S.enabled || !board || !ctx || (S.holdToPeek && !peeking)) return clearArrows();
    if (S.skipOpeningMoves && liveHistory.length < 6) return clearArrows();
    if (S.assistMode === "eval") return clearArrows();

    // Delayed Arrow Reveal: wait 1.4s after opponent moves so you don't insta-play tactics
    if (S.delayedArrows && hoveredLineIdx == null) {
      const elapsed = Date.now() - turnStartedAt;
      if (elapsed < 1400) {
        clearArrows();
        delayedArrowTimer = setTimeout(() => {
          if (lastLines && activeTab === "live") drawLiveArrows(lastLines);
        }, 1450 - elapsed);
        return;
      }
    }

    const t = curTheme();
    const cols = [t.accent, t.accent2, t.third];

    // Hover-a-line future chain preview (up to 4 plies with numbered badges)
    if (hoveredLineIdx != null && lines[hoveredLineIdx]?.pv?.length > 1) {
      const chain = lines[hoveredLineIdx].pv.slice(0, 4);
      let defs = GLOW_DEF, body = "";
      const widths = [18, 12, 10, 8], alphas = [0.95, 0.85, 0.78, 0.7];
      chain.forEach((mv, k) => {
        const isMine = k % 2 === 0;
        const col = isMine ? t.accent : t.threat;
        const a = buildArrow(`m-pv${k}`, mv, col, widths[k], alphas[k], isMine ? 3.2 : 3.8, ctx.flipped, !isMine);
        defs += a.def;
        body += a.body;
      });
      // Step badges drawn on top
      const seenSq = new Map();
      chain.forEach((mv, k) => {
        const dst = mv.slice(2, 4);
        const count = seenSq.get(dst) || 0;
        seenSq.set(dst, count + 1);
        const [cx, cy] = center(dst, ctx.flipped);
        const offsets = [[24, -24], [-24, 24], [-24, -24], [24, 24]];
        const [ox, oy] = offsets[(k + count) % 4];
        const bx = Math.max(20, Math.min(780, cx + ox));
        const by = Math.max(20, Math.min(780, cy + oy));
        const col = k % 2 === 0 ? t.accent : t.threat;
        body += `<circle cx="${bx}" cy="${by}" r="14" fill="${col}" stroke="#111" stroke-width="2"/>
          <text x="${bx}" y="${by + 4.5}" text-anchor="middle" fill="#111" font-family="Segoe UI,sans-serif" font-weight="900" font-size="13">${k + 1}</text>`;
      });
      ov.innerHTML = `<defs>${defs}</defs><g filter="url(#exm-glow)">${body}</g>`;
      syncOverlayRect();
      return;
    }

    const sel = getActiveMoveSelection(lines);
    let widths = [20, 11, 8];
    let alphas = [0.92, 0.55, 0.38];
    if (sel.idx > 0) {
      widths = [10, 11, 11];
      widths[sel.idx] = 20;
      alphas[sel.idx] = 0.94;
      alphas[0] = 0.48;
    }

    let defs = GLOW_DEF, body = "";
    if (S.threatArrow && lines[sel.idx]?.pv?.[1]) {
      const oppReply = lines[sel.idx].pv[1];
      const th = buildArrow("m-th", oppReply, t.threat, 7, 0.78, 4.4, ctx.flipped, true);
      defs += th.def;
      body += th.body;
      if (oppReply.length >= 4) {
        const [tx, ty] = center(oppReply.slice(2, 4), ctx.flipped);
        body += `<rect x="${tx - 46}" y="${ty - 46}" width="92" height="92" rx="10" fill="${t.threat}" fill-opacity="0.14" stroke="${t.threat}" stroke-width="2.5" stroke-dasharray="10 6" opacity="0.85"/>`;
      }
    }

    if (S.assistMode === "threat") {
      ov.innerHTML = `<defs>${defs}</defs><g filter="url(#exm-glow)">${body}</g>`;
      syncOverlayRect();
      return;
    }

    if (S.assistMode === "piece") {
      const uci = lines[sel.idx]?.pv?.[0] || lines[0]?.pv?.[0];
      if (uci && uci.length >= 2) {
        const [sx, sy] = center(uci.slice(0, 2), ctx.flipped);
        body += `<circle cx="${sx}" cy="${sy}" r="38" fill="${t.accent}" fill-opacity="0.14" stroke="${t.accent}" stroke-width="4" stroke-dasharray="10 6"/>`;
      }
      ov.innerHTML = `<defs>${defs}</defs><g filter="url(#exm-glow)">${body}</g>`;
      syncOverlayRect();
      return;
    }

    if (S.assistMode === "cloud") {
      lines.slice(0, 3).forEach((l, i) => {
        const a = buildArrow(`m-c${i}`, l.pv[0], t.accent2, 13, 0.58, 3.6, ctx.flipped, false);
        defs += a.def;
        body += a.body;
      });
      ov.innerHTML = `<defs>${defs}</defs><g filter="url(#exm-glow)">${body}</g>`;
      syncOverlayRect();
      return;
    }

    lines.slice(0, 3).reverse().forEach((l, ri) => {
      const i = Math.min(lines.length, 3) - 1 - ri;
      const head = [2.6, 4, 4.6][i];
      const a = buildArrow(`m-h${i}`, l.pv[0], cols[i], widths[i], alphas[i], head, ctx.flipped, false);
      defs += a.def;
      body += a.body;
    });
    ov.innerHTML = `<defs>${defs}</defs><g filter="url(#exm-glow)">${body}</g>`;
    syncOverlayRect();
  }

  function drawReviewOverlay(plyItem) {
    if (!S.arrows || !S.enabled || !board || !ctx || !plyItem) return clearArrows();
    const t = curTheme();
    let defs = GLOW_DEF, body = "";
    if (!plyItem.playedBest && plyItem.bestUci) {
      const b = buildArrow("m-rb", plyItem.bestUci, t.accent, 16, 0.85, 3.1, ctx.flipped, false);
      defs += b.def;
      body += b.body;
    }
    const p = buildArrow("m-rp", plyItem.uci, plyItem.meta.color, 18, 0.9, 3.0, ctx.flipped, false);
    defs += p.def;
    body += p.body;

    // Classification badge on top-right corner of destination square
    const [cx, cy] = center(plyItem.uci.slice(2, 4), ctx.flipped);
    const bx = Math.min(776, cx + 28), by = Math.max(24, cy - 28);
    body += `<circle cx="${bx}" cy="${by}" r="18" fill="${plyItem.meta.color}" stroke="#111" stroke-width="2.5"/>
      <text x="${bx}" y="${by + 5}" text-anchor="middle" fill="#111" font-family="Segoe UI,sans-serif" font-weight="900" font-size="16">${plyItem.meta.sym}</text>`;

    ov.innerHTML = `<defs>${defs}</defs><g filter="url(#exm-glow)">${body}</g>`;
    syncOverlayRect();
  }

  function clearArrows() {
    ov.innerHTML = "";
    syncOverlayRect();
  }

  function redrawCurrentOverlay() {
    if (activeTab === "review" && activeReview?.report) {
      const plyIdx = resolveCurrentReviewPly();
      if (plyIdx > 0 && activeReview.report.plies[plyIdx - 1]) {
        drawReviewOverlay(activeReview.report.plies[plyIdx - 1]);
        renderCurrentVerdict(plyIdx);
        return;
      }
    }
    if (lastLines && activeTab === "live") drawLiveArrows(lastLines);
    else clearArrows();
  }

  // ---------- main live loop ----------

  function scheduleScan() {
    clearTimeout(scanTimer);
    scanTimer = setTimeout(scan, 120);
  }

  function attach(b) {
    observer?.disconnect();
    resizeObs?.disconnect();
    board = b;
    lastKey = "";
    if (!b) {
      ctx = null;
      clearArrows();
      setStatus("looking for a board…", "");
      setEmpty("open a game or analysis board");
      return;
    }
    observer = new MutationObserver(() => scheduleScan());
    observer.observe(b.shadowRoot || b, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "style"] });
    if (typeof ResizeObserver === "function") {
      resizeObs = new ResizeObserver(syncOverlayRect);
      resizeObs.observe(b);
    }
    syncOverlayRect();
    scan();
  }

  function pushLivePly(st, mv, nxt, legal) {
    const sanText = moveToSan(st, mv, legal);
    const oppLegal = genLegalMoves(nxt);
    const kp = findPiece(nxt.grid, nxt.turn === "w" ? "K" : "k");
    const inCheck = !!(kp && attacked(nxt.grid, kp.r, kp.f, nxt.turn !== "w"));
    liveHistory.push({
      ply: liveHistory.length + 1,
      turn: st.turn,
      uci: mv.uci,
      san: sanText,
      mv,
      cap: !!mv.cap,
      fenBefore: stateToFen(st),
      fenAfter: stateToFen(nxt),
      placementAfter: placementOf(nxt.grid),
      isCheckmate: inCheck && oppLegal.length === 0,
      isStalemate: !inCheck && oppLegal.length === 0,
      stBefore: st,
      stAfter: nxt,
    });
  }

  function recordLiveTransition(placement) {
    if (placement === START_PLACEMENT) {
      if (liveHistory.length > 0) {
        sessionGameCount++;
        gameDragBias = Math.random() < 0.65 ? 0.85 : 0.2;
        turnCache.clear();
        if (isContextAlive()) {
          chrome.runtime.sendMessage({ type: "exm-new-game" }).catch(() => {});
        }
      }
      liveState = startState();
      liveHistory = [];
      return;
    }
    if (liveState && placement === placementOf(liveState.grid)) return;
    if (liveState) {
      const legal1 = genLegalMoves(liveState);
      for (const mv1 of legal1) {
        const nxt1 = applyMoveToState(liveState, mv1);
        if (placementOf(nxt1.grid) === placement) {
          pushLivePly(liveState, mv1, nxt1, legal1);
          liveState = nxt1;
          return;
        }
      }
      // Instant bot/premove reply can advance 2 plies inside the 120ms scan debounce
      for (const mv1 of legal1) {
        const nxt1 = applyMoveToState(liveState, mv1);
        const legal2 = genLegalMoves(nxt1);
        for (const mv2 of legal2) {
          const nxt2 = applyMoveToState(nxt1, mv2);
          if (placementOf(nxt2.grid) === placement) {
            pushLivePly(liveState, mv1, nxt1, legal1);
            pushLivePly(nxt1, mv2, nxt2, legal2);
            liveState = nxt2;
            return;
          }
        }
      }
    }
    // Fallback: resync liveState from DOM move list (handles mid-game reload or 3+ ply jumps)
    const domPlies = scrapeGameFromDom();
    if (domPlies && domPlies.length) {
      const lastDom = domPlies[domPlies.length - 1];
      if (lastDom.placementAfter === placement) {
        liveHistory = domPlies;
        liveState = lastDom.stAfter;
      }
    }
  }

  function scan() {
    try {
      if (!S.enabled || !board) return;
      if (/\/(variants|4-player-chess|bughouse|atomic|crazyhouse)/i.test(location.pathname)) {
        clearArrows();
        setStatus("variant paused", "");
        return;
      }
      const grid = readGrid(board);
    if (!grid) return;
    const flipped = isBoardFlipped(board);
    const placement = placementOf(grid);
    const hi = highlightInfo(board, grid);

    recordLiveTransition(placement);
    checkAndRecordGameResult(placement, flipped);

    let turn = hi?.turn || turnCache.get(placement) || (placement === START_PLACEMENT ? "w" : flipped ? "b" : "w");
    const wk = findPiece(grid, "K"), bk = findPiece(grid, "k");
    const wChk = attacked(grid, wk.r, wk.f, false);
    const bChk = attacked(grid, bk.r, bk.f, true);
    if (wChk && bChk) return setStatus("can't read this position", "err");
    if (turn === "w" && bChk) turn = "b";
    if (turn === "b" && wChk) turn = "w";
    turnCache.set(placement, turn);
    if (manualFlipFor && manualFlipFor !== placement) manualFlipFor = null;
    if (manualFlipFor === placement) {
      const flippedTurn = turn === "w" ? "b" : "w";
      if (!(flippedTurn === "w" ? bChk : wChk)) turn = flippedTurn;
    }

    const liveSynced = !!(liveState && placementOf(liveState.grid) === placement && liveState.turn === turn);
    const castlingStr = liveSynced ? liveState.castling || "-" : castling(grid);
    const epStr = liveSynced ? liveState.ep || "-" : enPassant(hi, turn);
    const halfmove = liveSynced ? liveState.half : 0;
    const fullmove = liveSynced ? liveState.full : 1;
    const fen = `${placement} ${turn} ${castlingStr} ${epStr} ${halfmove} ${fullmove}`;
    const moveHistory = liveSynced && liveHistory.length ? liveHistory.map((p) => p.uci) : null;
    const is960 = /chess960|960/i.test(location.href);
    const myClock = S.autoTurbo ? readMyClockSeconds() : null;
    let effDepth = S.depth;
    if (S.limitElo) {
      effDepth = Math.min(effDepth, Math.max(6, Math.round(6 + (S.targetElo - 1000) / 140)));
    }
    let pieceCount = 0;
    for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) if (grid[r][f]) pieceCount++;
    if (pieceCount <= 7 && (myClock == null || myClock >= 25)) {
      effDepth = Math.min(30, effDepth + 4); // Endgame Mate-Finder Boost
    }
    let movetime = null;
    let emitMs = 350;
    let minEmitDepth = 10;
    const isPuzzleRush = /\/puzzles\/(rush|storm|battle)|\/storm|\/racer/i.test(location.pathname);
    if (isPuzzleRush) {
      effDepth = Math.min(effDepth, 12);
      movetime = 320;
      emitMs = 60;
      minEmitDepth = 6;
    } else if (myClock != null && myClock < 10) {
      effDepth = Math.min(effDepth, 9);
      movetime = Math.max(180, Math.round(myClock * 45));
      emitMs = 95;
      minEmitDepth = 6;
    } else if (myClock != null && myClock < 25) {
      effDepth = Math.min(effDepth, 12);
      movetime = 650;
      emitMs = 150;
      minEmitDepth = 8;
    }

    const effElo = S.limitElo ? S.targetElo : null;
    const key = `${fen}|${flipped}|${effDepth}|${effElo}|${S.onlyMyTurn}|${S.humanize}|${S.blunderRate}|${S.style}|${S.threatArrow}`;
    if (key === lastKey) {
      syncOverlayRect();
      if (activeTab === "review" && activeReview?.report) redrawCurrentOverlay();
      return;
    }
    lastKey = key;
    hoveredLineIdx = null;
    ctx = { grid, turn, flipped, fen, hi };
    lastLines = null;

    if (placement === START_PLACEMENT) {
      lastDetectedOpening = "";
      liveAccSamples = [];
      lastMyEvalCpW = null;
    } else {
      const op = detectOpeningByPlacement(placement);
      if (op) lastDetectedOpening = op.name;
    }
    const opEl = $(".opening");
    opEl.textContent = lastDetectedOpening ? "📖 " + lastDetectedOpening : "";
    opEl.classList.toggle("show", !!lastDetectedOpening);

    if (placement !== lastPlacementForTimer) {
      lastPlacementForTimer = placement;
      turnStartedAt = Date.now();
      autoPlayedPlacement = "";
      autoPremovedPlacement = "";
      cancelAutoPlay();
      $(".alert").classList.remove("show");
    }

    updateEvalBar(lastEvalCpWhite, lastEvalMateObj);
    $(".who").textContent = (turn === "w" ? "White" : "Black") + " to move";

    if (activeTab === "review" && activeReview?.report) {
      redrawCurrentOverlay();
    }

    const mine = flipped ? "b" : "w";
    if (S.onlyMyTurn && turn !== mine && !(S.autoPlay && S.autoPremove)) {
      latestId = 0;
      if (activeTab === "live") clearArrows();
      setStatus("opponent's turn", "");
      setEmpty("waiting for your move…");
      return;
    }

    if (!isContextAlive()) return onDeadContext();
    if (activeReview?.running) return;
    latestId = ++reqId;
    setStatus(myClock != null && myClock < 25 ? `turbo d${effDepth}…` : "thinking…", "think");
    try {
      chrome.runtime
        .sendMessage({
          type: "exm-analyze",
          id: latestId,
          fen,
          moves: moveHistory,
          depth: effDepth,
          movetime,
          elo: effElo,
          hashMb: S.hashMb || 128,
          multiPv: S.multiPv || 3,
          is960,
          emitMs,
          minEmitDepth,
        })
        .catch(onDeadContext);
      if (S.tablebase && pieceCount <= 7 && !is960) {
        chrome.runtime.sendMessage({ type: "exm-tablebase", id: latestId, fen }).catch(() => {});
      }
    } catch (e) {
      onDeadContext(e);
    }
    } catch (err) {
      // Prevent transient DOM/board glitches from killing the scan loop
    }
  }

  function isContextAlive() {
    try {
      return !contextDead && Boolean(chrome?.runtime?.id);
    } catch {
      return false;
    }
  }

  function onDeadContext() {
    if (contextDead) return;
    contextDead = true;
    observer?.disconnect();
    resizeObs?.disconnect();
    clearTimeout(scanTimer);
    clearInterval(paceInterval);
    clearInterval(boardInterval);
    setStatus("extension updated — refresh this tab", "err");
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg) return;
    if (msg.type === "exm-update" && msg.id === latestId && S.enabled) {
      if (msg.error) return setStatus(msg.error, "err");
      lastLines = msg.lines;
      if (ctx) {
        const cacheKey = `${ctx.fen.split(" ")[0]} ${ctx.turn}`;
        const prevC = evalCache.get(cacheKey);
        if (!prevC || msg.depth >= prevC.depth) {
          evalCache.set(cacheKey, { depth: msg.depth, lines: msg.lines });
        }
        activePaceTarget = computePaceTarget(msg.lines, ctx.hi, ctx.grid);
        updatePaceBar();

        if (msg.lines[0]) {
          const curCpW = toWhiteCp(msg.lines[0], ctx.turn);
          const mateObj = msg.lines[0].type === "mate" ? { ...msg.lines[0], turn: ctx.turn } : null;
          updateEvalBar(curCpW, mateObj);

          // Live Accuracy % meter + Opponent blunder alert
          if (msg.done) {
            const placement = ctx.fen.split(" ")[0];
            const mine = ctx.flipped ? "b" : "w";
            if (ctx.turn === mine) {
              if (lastMyEvalCpW != null && prevWhiteEval && prevWhiteEval.placement !== placement) {
                const wpBefore = mine === "w" ? winProbWhite(lastMyEvalCpW) : 1 - winProbWhite(lastMyEvalCpW);
                const wpAfter = mine === "w" ? winProbWhite(curCpW) : 1 - winProbWhite(curCpW);
                const wpLoss = Math.max(0, wpBefore - wpAfter);
                const acc = Math.max(0, Math.min(100, 103.1668 * Math.exp(-4.354 * wpLoss) - 3.1669));
                liveAccSamples.push(acc);
                const avgAcc = liveAccSamples.reduce((a, b) => a + b, 0) / liveAccSamples.length;
                const hintEl = $(".turn .hint");
                if (hintEl) hintEl.textContent = `Acc ${avgAcc.toFixed(0)}%`;
              }
              lastMyEvalCpW = curCpW;
            }
            if (
              prevWhiteEval &&
              prevWhiteEval.placement !== placement &&
              ctx.turn === mine
            ) {
              const swingForMe = mine === "w" ? curCpW - prevWhiteEval.cpW : prevWhiteEval.cpW - curCpW;
              const prevForMe = mine === "w" ? prevWhiteEval.cpW : -prevWhiteEval.cpW;
              if (swingForMe >= 130 && prevForMe < 600) {
                const al = $(".alert");
                al.textContent = `⚡ Opponent blundered (+${(swingForMe / 100).toFixed(2)} swing) — look for the punish`;
                al.classList.add("show");
                flashThreat();
                if (S.tacticPing) playMoveSound("check");
              }
            }
            prevWhiteEval = { placement, cpW: curCpW };
          }
        }
      }
      renderLines(msg.lines);
      maybeScheduleAutoPlay(msg.lines, msg.depth, !!msg.done);
      if (activeTab === "live") {
        const pfx = isPuzzlePage() ? "🧩 " : "";
        const sdStr = msg.seldepth ? `/${msg.seldepth}` : "";
        const npsStr = S.showTelemetry && msg.nps > 0 ? ` · ${msg.nps >= 1e6 ? (msg.nps / 1e6).toFixed(1) + "M" : Math.round(msg.nps / 1000) + "k"} nps` : "";
        setStatus(msg.done ? `${pfx}d${msg.depth}${sdStr} ✓${npsStr}` : `${pfx}d${msg.depth}${sdStr}${npsStr}`, msg.done ? "done" : "think");
      }
    } else if (msg.type === "exm-command") {
      if (msg.command === "toggle-boss-key") {
        bossHidden = !bossHidden;
        apply();
      } else if (msg.command === "toggle-autoplay") {
        save({ autoPlay: !S.autoPlay });
      }
    } else if (msg.type === "exm-review-progress" && activeReview && msg.id === activeReview.id) {
      activeReview.posResults[msg.index] = msg.lines || [];
      activeReview.doneCount++;
      updateReviewProgress(activeReview.doneCount, activeReview.total);
    } else if (msg.type === "exm-review-done" && activeReview && msg.id === activeReview.id) {
      finalizeReview();
    } else if (msg.type === "exm-review-error" && activeReview && msg.id === activeReview.id) {
      activeReview.running = false;
      $(".rev-run").textContent = "Review This Game";
      $(".rev-run").classList.remove("danger");
      $(".prog").classList.remove("show");
      setStatus(msg.error || "review failed", "err");
    }
  });

  // ---------- Game Review: DOM move-list scraping & UI ----------

  function queryAllDeep(selector) {
    const out = [...document.querySelectorAll(selector)];
    for (const hostEl of document.querySelectorAll("*")) {
      if (hostEl.shadowRoot) {
        out.push(...hostEl.shadowRoot.querySelectorAll(selector));
      }
    }
    return out;
  }

  function scrapeGameFromDom() {
    const nodeMap = new Map();
    for (const el of queryAllDeep('[data-node^="0-"]')) {
      const idx = +(el.getAttribute("data-node").split("-")[1] || -1);
      if (idx >= 0 && !nodeMap.has(idx)) nodeMap.set(idx, el);
    }

    const plyMap = new Map();
    if (nodeMap.size === 0) {
      for (const el of queryAllDeep("[data-ply]")) {
        const p = +(el.getAttribute("data-ply") || 0);
        if (p > 0 && !plyMap.has(p)) plyMap.set(p, el);
      }
    }

    let nodes = [];
    if (nodeMap.size > 0) {
      nodes = [...nodeMap.entries()].sort((a, b) => a[0] - b[0]).map((e) => e[1]);
    } else if (plyMap.size > 0) {
      nodes = [...plyMap.entries()].sort((a, b) => a[0] - b[0]).map((e) => e[1]);
    } else {
      const raw = queryAllDeep(
        'wc-move-list .node, wc-simple-move-list .node, vertical-move-list .node, .move-list .node, .main-line-ply, .move-text-component, [class*="move-list"] .node'
      );
      const filtered = raw.filter((el) => !el.closest?.(".variation"));
      nodes = filtered.filter((el) => !filtered.some((other) => other !== el && el.contains(other)));
    }

    if (!nodes.length) return null;
    let st = startState();
    const plies = [];
    for (const el of nodes) {
      const txt = extractMoveText(el);
      if (!txt || /^(1-0|0-1|1\/2-1\/2|\*)$/.test(txt)) continue;
      const mv = parseSanMove(st, txt);
      if (!mv) continue;
      const sanText = moveToSan(st, mv);
      const fenBefore = stateToFen(st);
      const nxt = applyMoveToState(st, mv);
      const fenAfter = stateToFen(nxt);
      const oppLegal = genLegalMoves(nxt);
      const kp = findPiece(nxt.grid, nxt.turn === "w" ? "K" : "k");
      const inCheck = !!(kp && attacked(nxt.grid, kp.r, kp.f, nxt.turn !== "w"));
      plies.push({
        ply: plies.length + 1,
        turn: st.turn,
        uci: mv.uci,
        san: sanText,
        mv,
        cap: !!mv.cap,
        fenBefore,
        fenAfter,
        placementAfter: placementOf(nxt.grid),
        isCheckmate: inCheck && oppLegal.length === 0,
        isStalemate: !inCheck && oppLegal.length === 0,
        stBefore: st,
        stAfter: nxt,
        domEl: el,
      });
      st = nxt;
    }
    return plies.length ? plies : null;
  }

  function resolveCurrentReviewPly() {
    if (!activeReview?.report) return 0;
    const plies = activeReview.report.plies;
    // First check if a DOM move node is currently highlighted/selected
    for (let i = 0; i < plies.length; i++) {
      const el = plies[i].domEl;
      if (el && (el.classList?.contains("selected") || el.querySelector?.(".selected") || el.getAttribute?.("aria-current"))) {
        return i + 1;
      }
    }
    // Otherwise match current board placement
    if (ctx) {
      const curPlacement = ctx.fen.split(" ")[0];
      if (activeReview.selectedPly && plies[activeReview.selectedPly - 1]?.placementAfter === curPlacement) {
        return activeReview.selectedPly;
      }
      for (let i = plies.length - 1; i >= 0; i--) {
        if (plies[i].placementAfter === curPlacement) return i + 1;
      }
    }
    return activeReview.selectedPly || 0;
  }

  function updateReviewProgress(done, total) {
    const pct = total ? Math.round((done / total) * 100) : 0;
    $(".prog-txt").textContent = `Analyzing position ${done} / ${total}…`;
    $(".prog-pct").textContent = pct + "%";
    $(".prog-fill").style.width = pct + "%";
    setStatus(`review ${done}/${total}`, "think");
  }

  function runGameReview() {
    if (!isContextAlive()) return onDeadContext();
    if (activeReview?.running) {
      chrome.runtime.sendMessage({ type: "exm-review-cancel", id: activeReview.id }).catch(() => {});
      activeReview.running = false;
      $(".rev-run").textContent = "Review This Game";
      $(".rev-run").classList.remove("danger");
      $(".prog").classList.remove("show");
      setStatus("review cancelled", "");
      lastKey = "";
      scan();
      return;
    }

    const customPgn = ($(".pgn-box textarea").value || "").trim();
    let plies = null;
    if (customPgn) {
      plies = parsePgn(customPgn);
    } else {
      const domPlies = scrapeGameFromDom() || [];
      plies = domPlies.length >= liveHistory.length ? domPlies : liveHistory.slice();
    }

    if (!plies || !plies.length) {
      $(".rev-body").innerHTML = `<div class="empty">No moves found yet. Play/open a game, or click PGN and paste moves.</div>`;
      return;
    }

    const fens = [START_FEN, ...plies.map((p) => p.fenAfter)];
    const positions = fens.map((fen, index) => {
      const parts = fen.split(" ");
      const cached = evalCache.get(`${parts[0]} ${parts[1]}`);
      return {
        ply: index,
        fen,
        cached: cached && cached.depth >= S.reviewDepth ? cached.lines : null,
      };
    });

    const id = ++reviewIdSeq;
    activeReview = {
      id,
      plies,
      posResults: Array(positions.length).fill(null),
      total: positions.length,
      doneCount: 0,
      running: true,
      report: null,
      filterMistakes: false,
      selectedPly: plies.length,
    };

    $(".rev-run").textContent = "Cancel Review";
    $(".rev-run").classList.add("danger");
    $(".prog").classList.add("show");
    updateReviewProgress(0, positions.length);

    try {
      chrome.runtime
        .sendMessage({ type: "exm-review", id, positions, depth: S.reviewDepth })
        .catch((e) => {
          if (activeReview?.id === id) activeReview.running = false;
          $(".rev-run").textContent = "Review This Game";
          $(".rev-run").classList.remove("danger");
          $(".prog").classList.remove("show");
          setStatus(String(e), "err");
        });
    } catch (e) {
      activeReview.running = false;
      $(".rev-run").textContent = "Review This Game";
      $(".rev-run").classList.remove("danger");
      $(".prog").classList.remove("show");
      onDeadContext(e);
    }
  }

  function finalizeReview() {
    if (!activeReview) return;
    activeReview.running = false;
    $(".rev-run").textContent = "Re-run Review";
    $(".rev-run").classList.remove("danger");
    $(".prog").classList.remove("show");

    activeReview.report = computeReviewReport(activeReview.plies, activeReview.posResults);
    setStatus("review complete ✓", "done");
    renderReviewReport();
    redrawCurrentOverlay();
    lastKey = "";
    scan();
  }

  function renderCurrentVerdict(plyIdx) {
    const el = root.querySelector(".verdict");
    if (!el || !activeReview?.report) return;
    const plies = activeReview.report.plies;
    const item = plies[plyIdx - 1];
    const playhead = root.querySelector(".graph-playhead");
    if (playhead && plies.length > 0) {
      const px = plies.length > 1 ? ((Math.max(0, plyIdx) / plies.length) * 270).toFixed(1) : "135";
      playhead.setAttribute("x1", px);
      playhead.setAttribute("x2", px);
    }
    if (!item) {
      el.style.borderLeftColor = "#555";
      el.innerHTML = `<div class="verdict-top"><span>Starting Position</span><span style="color:var(--muted)">0.00</span></div>
        <div class="verdict-sub">Use ← / → keys, the transport bar, or click any move below</div>`;
      return;
    }
    const mvNum = Math.ceil(item.ply / 2) + (item.turn === "w" ? ". " : "... ");
    const isBook = item.ply <= 12 && !!detectOpeningByPlacement(item.placementAfter);
    const explain = item.playedBest
      ? isBook
        ? "📖 Standard opening theory — top engine choice."
        : "Engine's top choice in this position."
      : item.cls === "blunder"
        ? `Big swing! Best was <b style="color:var(--text)">${item.bestSan}</b> (${item.bestEvalText}).`
        : item.cls === "mistake"
          ? `Missed a stronger line: <b style="color:var(--text)">${item.bestSan}</b> (${item.bestEvalText}).`
          : `Best was <b style="color:var(--text)">${item.bestSan}</b> (${item.bestEvalText}).`;
    el.style.borderLeftColor = isBook && item.playedBest ? "#a88865" : item.meta.color;
    el.innerHTML = `
      <div class="verdict-top">
        <span style="display:flex;align-items:center;gap:6px">${mvNum}${item.san} <span class="verdict-badge" style="background:${isBook && item.playedBest ? "#c9a67a" : item.meta.color}">${isBook && item.playedBest ? "📖 Book" : `${item.meta.sym} ${item.meta.label}`}</span></span>
        <span style="font-variant-numeric:tabular-nums">${item.afterEvalText}</span>
      </div>
      <div class="verdict-sub">${explain}</div>`;
    let activeRow = null;
    root.querySelectorAll(".rev-row").forEach((r) => {
      const isCur = +r.dataset.ply === plyIdx;
      r.classList.toggle("cur", isCur);
      if (isCur) activeRow = r;
    });
    if (activeRow) activeRow.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  function renderReviewReport() {
    const rpt = activeReview?.report;
    if (!rpt) return;

    const gPts = rpt.evalGraph.map((cp, i) => {
      const x = rpt.evalGraph.length > 1 ? (i / (rpt.evalGraph.length - 1)) * 270 : 135;
      const y = 27 - (Math.max(-800, Math.min(800, cp)) / 800) * 24;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    const polyPts = `0,27 ${gPts.join(" ")} 270,27`;
    const ringCirc = 2 * Math.PI * 18;
    const wDash = ((Math.max(0, Math.min(100, rpt.white.accuracy)) / 100) * ringCirc).toFixed(1);
    const bDash = ((Math.max(0, Math.min(100, rpt.black.accuracy)) / 100) * ringCirc).toFixed(1);

    const cntKeys = ["brilliant", "great", "best", "excellent", "good", "inaccuracy", "mistake", "blunder"];
    const countsHtml = cntKeys
      .map((k) => {
        const m = CLASS_META[k];
        return `<div class="cnt" title="${m.label}"><span style="color:${m.color};font-weight:900">${m.sym}</span><span>${rpt.white.counts[k]}/${rpt.black.counts[k]}</span></div>`;
      })
      .join("");

    const curPly = resolveCurrentReviewPly();
    // Compute Phase-by-Phase Accuracy (Opening / Middlegame / Endgame) & Critical Turning Point
    const phaseAcc = (fn) => {
      const arr = rpt.plies.filter(fn);
      if (!arr.length) return "—";
      const avg = arr.reduce((s, p) => s + (p.moveAcc ?? 85), 0) / arr.length;
      return avg.toFixed(0) + "%";
    };
    const opAcc = phaseAcc((p) => p.ply <= 20);
    const midAcc = phaseAcc((p) => p.ply > 20 && p.ply <= 60);
    const endAcc = phaseAcc((p) => p.ply > 60);
    let turningPly = null;
    let maxSwing = 0;
    for (let i = 1; i < rpt.evalGraph.length; i++) {
      const sw = Math.abs(rpt.evalGraph[i] - rpt.evalGraph[i - 1]);
      if (sw > maxSwing && rpt.plies[i - 1]) {
        maxSwing = sw;
        turningPly = rpt.plies[i - 1];
      }
    }
    // Post-Game Human-Likeness Score (flags overly high top-1 engine match % or flat 95%+ accuracy)
    const mySideRev = ctx?.flipped ? "b" : "w";
    const myPlies = rpt.plies.filter((p) => p.turn === mySideRev);
    const top1Rate = myPlies.length ? myPlies.filter((p) => p.playedBest).length / myPlies.length : 0;
    const myAcc = mySideRev === "w" ? rpt.white.accuracy : rpt.black.accuracy;
    let humanScore = 100;
    if (myAcc > 92) humanScore -= (myAcc - 92) * 4.5;
    if (top1Rate > 0.65) humanScore -= (top1Rate - 0.65) * 90;
    if (S.autoPlay && !S.safeAssistMode) humanScore -= 18;
    humanScore = Math.max(15, Math.min(99, Math.round(humanScore)));
    const humanColor = humanScore >= 80 ? "var(--accent)" : humanScore >= 60 ? "var(--third)" : "var(--threat)";
    const humanLabel = humanScore >= 80 ? "Human-Like" : humanScore >= 60 ? "Watchful" : "High Risk";

    const listItems = rpt.plies.filter((p) =>
      activeReview.filterMistakes
        ? ["inaccuracy", "mistake", "blunder", "brilliant", "great"].includes(p.cls)
        : true
    );

    $(".rev-body").innerHTML = `
      <div class="acc-grid">
        <div class="acc-card">
          <div class="acc-ring">
            <svg viewBox="0 0 44 44">
              <circle cx="22" cy="22" r="18" fill="none" stroke="rgba(255,255,255,.1)" stroke-width="4"/>
              <circle cx="22" cy="22" r="18" fill="none" stroke="var(--accent)" stroke-width="4" stroke-linecap="round" stroke-dasharray="${wDash} ${ringCirc.toFixed(1)}"/>
            </svg>
            <div class="acc-ring-val">${rpt.white.accuracy.toFixed(0)}%</div>
          </div>
          <div class="acc-meta">
            <div class="side">White</div>
            <div class="elo">${rpt.white.elo} Elo</div>
            <div class="acpl">${rpt.white.acpl.toFixed(0)} ACPL</div>
          </div>
        </div>
        <div class="acc-card">
          <div class="acc-ring">
            <svg viewBox="0 0 44 44">
              <circle cx="22" cy="22" r="18" fill="none" stroke="rgba(255,255,255,.1)" stroke-width="4"/>
              <circle cx="22" cy="22" r="18" fill="none" stroke="var(--accent2)" stroke-width="4" stroke-linecap="round" stroke-dasharray="${bDash} ${ringCirc.toFixed(1)}"/>
            </svg>
            <div class="acc-ring-val">${rpt.black.accuracy.toFixed(0)}%</div>
          </div>
          <div class="acc-meta">
            <div class="side">Black</div>
            <div class="elo" style="color:var(--accent2)">${rpt.black.elo} Elo</div>
            <div class="acpl">${rpt.black.acpl.toFixed(0)} ACPL</div>
          </div>
        </div>
      </div>
      <div class="cnt" style="margin-bottom:7px;border-color:color-mix(in srgb,${humanColor} 45%,transparent)">
        <span>🛡️ Human-Likeness: <b style="color:${humanColor}">${humanScore}% (${humanLabel})</b></span>
        <span style="color:var(--muted)">Top-1 ${(top1Rate * 100).toFixed(0)}%</span>
      </div>
      <div class="graph-wrap" title="Click graph to jump to move">
        <svg class="graph-svg" viewBox="0 0 270 54" preserveAspectRatio="none">
          <defs>
            <linearGradient id="exm-gfill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#f4f7fb" stop-opacity="0.95"/>
              <stop offset="100%" stop-color="#b8c4d9" stop-opacity="0.65"/>
            </linearGradient>
          </defs>
          <rect x="0" y="0" width="270" height="27" fill="#1f2430"/>
          <rect x="0" y="27" width="270" height="27" fill="#10131a"/>
          <polygon points="${polyPts}" fill="url(#exm-gfill)"/>
          <polyline points="${gPts.join(" ")}" fill="none" stroke="var(--accent)" stroke-width="1.3" opacity="0.9"/>
          <line x1="0" y1="27" x2="270" y2="27" stroke="rgba(255,255,255,.28)" stroke-width="0.7" stroke-dasharray="3 3"/>
          <line class="graph-playhead" x1="270" y1="0" x2="270" y2="54" stroke="var(--accent)" stroke-width="1.4" opacity="0.85"/>
        </svg>
      </div>
      <div class="verdict"></div>
      <div class="rev-nav">
        <button class="rn-first" title="Start">⏮</button>
        <button class="rn-prev" title="Previous move (←)">◀</button>
        <button class="rn-next" title="Next move (→)">▶</button>
        <button class="rn-last" title="End">⏭</button>
        <button class="rn-key" title="Jump to next key moment (Shift+→)">⚡ Key</button>
      </div>
      <div class="counts">${countsHtml}</div>
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:4px;margin-bottom:7px;font-size:9.5px;text-align:center">
        <div class="cnt" style="justify-content:center;gap:4px"><span style="color:var(--muted)">Open</span><b>${opAcc}</b></div>
        <div class="cnt" style="justify-content:center;gap:4px"><span style="color:var(--muted)">Mid</span><b>${midAcc}</b></div>
        <div class="cnt" style="justify-content:center;gap:4px"><span style="color:var(--muted)">End</span><b>${endAcc}</b></div>
      </div>
      ${turningPly && maxSwing >= 150 ? `<div class="cnt rev-turn" style="margin-bottom:7px;cursor:pointer;border-color:color-mix(in srgb,var(--third) 45%,transparent)" title="Jump to biggest eval swing"><span>⚡ Turning Point: <b>${Math.ceil(turningPly.ply / 2)}${turningPly.turn === "w" ? "." : "…"} ${turningPly.san}</b></span><span style="color:var(--third)">${(maxSwing / 100).toFixed(1)} swing ↗</span></div>` : ""}
      <div class="rev-filter">
        <span>Moves (${listItems.length})</span>
        <div style="display:flex;gap:4px">
          ${activeReview.url ? `<a href="${activeReview.url}" target="_blank" rel="noopener" class="btn-sub" style="padding:2px 7px;font-size:10px;text-decoration:none;color:var(--accent)">Chessigma ↗</a>` : ""}
          <button class="btn-sub rev-png" style="padding:2px 7px;font-size:10px" title="Download PNG Summary Card">PNG</button>
          <button class="btn-sub rev-lichess" style="padding:2px 7px;font-size:10px" title="Open position on Lichess">Lichess ↗</button>
          <button class="btn-sub rev-copy" style="padding:2px 7px;font-size:10px">Copy PGN</button>
          <button class="btn-sub rev-flt" style="padding:2px 7px;font-size:10px">${activeReview.filterMistakes ? "Show All" : "Key Moments"}</button>
        </div>
      </div>
      <div class="rev-list">
        ${listItems
          .map((p) => {
            const mvNum = Math.ceil(p.ply / 2) + (p.turn === "w" ? "." : "…");
            return `<div class="rev-row${p.ply === curPly ? " cur" : ""}" data-ply="${p.ply}">
              <span style="color:#8a909a">${mvNum}</span>
              <span style="font-weight:700">${p.san}${!p.playedBest && (p.cls === "mistake" || p.cls === "blunder") ? ` <small style="color:var(--accent);font-weight:500">(${p.bestSan})</small>` : ""}</span>
              <span style="color:#9aa0aa;font-variant-numeric:tabular-nums">${p.afterEvalText}</span>
              <span class="rev-sym" style="background:${p.meta.color}">${p.meta.sym}</span>
            </div>`;
          })
          .join("")}
      </div>`;

    renderCurrentVerdict(curPly);

    $(".rn-first")?.addEventListener("click", () => jumpToReviewPly(1));
    $(".rn-prev")?.addEventListener("click", () => jumpToReviewPly(Math.max(1, resolveCurrentReviewPly() - 1)));
    $(".rn-next")?.addEventListener("click", () => jumpToReviewPly(Math.min(rpt.plies.length, resolveCurrentReviewPly() + 1)));
    $(".rn-last")?.addEventListener("click", () => jumpToReviewPly(rpt.plies.length));
    $(".rn-key")?.addEventListener("click", () => {
      const keyClasses = new Set(["inaccuracy", "mistake", "blunder", "brilliant", "great"]);
      const cur = resolveCurrentReviewPly();
      const next = rpt.plies.find((p) => p.ply > cur && keyClasses.has(p.cls)) || rpt.plies.find((p) => keyClasses.has(p.cls));
      if (next) jumpToReviewPly(next.ply);
    });

    $(".rev-turn")?.addEventListener("click", () => {
      if (turningPly) jumpToReviewPly(turningPly.ply);
    });

    $(".rev-png")?.addEventListener("click", () => {
      const c = document.createElement("canvas");
      c.width = 640;
      c.height = 300;
      const g = c.getContext("2d");
      g.fillStyle = "#0c0e14";
      g.fillRect(0, 0, 640, 300);
      g.strokeStyle = "rgba(0,245,155,0.4)";
      g.lineWidth = 2;
      g.strokeRect(8, 8, 624, 284);
      g.fillStyle = "#00f59b";
      g.font = "900 24px Inter, system-ui, sans-serif";
      g.fillText("EXM v2.9 · GAME REVIEW", 28, 48);
      g.fillStyle = "#f1f4f9";
      g.font = "800 34px Inter, system-ui, sans-serif";
      g.fillText(`White ${rpt.white.accuracy.toFixed(1)}%`, 28, 118);
      g.fillStyle = "#00d4ff";
      g.fillText(`Black ${rpt.black.accuracy.toFixed(1)}%`, 340, 118);
      g.fillStyle = "#8b93a6";
      g.font = "600 16px Inter, system-ui, sans-serif";
      g.fillText(`Est. ${rpt.white.elo} Elo · ${rpt.white.acpl.toFixed(0)} ACPL`, 28, 148);
      g.fillText(`Est. ${rpt.black.elo} Elo · ${rpt.black.acpl.toFixed(0)} ACPL`, 340, 148);
      g.fillStyle = "#f1f4f9";
      g.fillText(`Opening ${opAcc}   ·   Middlegame ${midAcc}   ·   Endgame ${endAcc}`, 28, 210);
      g.fillStyle = "#00f59b";
      g.font = "700 14px Inter, system-ui, sans-serif";
      g.fillText("Stockfish 19 NNUE · Local Ad-Free Analysis", 28, 266);
      const a = document.createElement("a");
      a.href = c.toDataURL("image/png");
      a.download = "exm-game-review.png";
      a.click();
    });

    $(".rev-lichess")?.addEventListener("click", () => {
      const cur = resolveCurrentReviewPly();
      const fen = rpt.plies[cur - 1]?.fenAfter || ctx?.fen || START_FEN;
      window.open(`https://lichess.org/analysis/${encodeURIComponent(fen.replace(/ /g, "_"))}`, "_blank", "noopener");
    });

    $(".rev-flt").addEventListener("click", () => {
      activeReview.filterMistakes = !activeReview.filterMistakes;
      renderReviewReport();
    });

    $(".rev-copy").addEventListener("click", () => {
      const pgn = buildAnnotatedPgn(rpt);
      const ta = $(".pgn-box textarea");
      if (ta) ta.value = pgn;
      const btn = $(".rev-copy");
      navigator.clipboard?.writeText(pgn).catch(() => {});
      btn.textContent = "Copied ✓";
      setTimeout(() => {
        if (btn.isConnected) btn.textContent = "Copy PGN";
      }, 1500);
    });

    $(".graph-svg").addEventListener("click", (e) => {
      const rect = e.currentTarget.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const targetPly = Math.max(1, Math.round(ratio * rpt.plies.length));
      jumpToReviewPly(targetPly);
    });

    root.querySelectorAll(".rev-row").forEach((row) =>
      row.addEventListener("click", () => jumpToReviewPly(+row.dataset.ply))
    );
  }

  function jumpToReviewPly(plyNum) {
    if (!activeReview?.report) return;
    activeReview.selectedPly = plyNum;
    const item = activeReview.report.plies[plyNum - 1];
    if (item?.domEl) {
      try {
        item.domEl.click();
      } catch {}
    }
    renderCurrentVerdict(plyNum);
    if (item) drawReviewOverlay(item);
  }

  $(".rev-run").addEventListener("click", runGameReview);
  $(".pgn-toggle").addEventListener("click", () => $(".pgn-box").classList.toggle("show"));

  // ---------- settings ----------

  function save(patch) {
    Object.assign(S, patch);
    if (isContextAlive()) {
      try {
        chrome.storage.local.set(patch).catch(onDeadContext);
      } catch {
        onDeadContext();
      }
    }
    apply();
  }

  function apply() {
    applyTheme();
    renderSessionStats();
    panel.classList.toggle("hidden", !S.enabled || !S.panelVisible || bossHidden);
    panel.classList.toggle("mini", !!S.miniHud);
    $(".mini-btn")?.classList.toggle("on", !!S.miniHud);
    $(".auto-pill")?.classList.toggle("on", !!S.autoPlay && !bossHidden);
    if (!S.autoPlay || !S.enabled || bossHidden) cancelAutoPlay();
    placePanel();
    updatePeekVisuals();
    syncOverlayRect();
    if (!S.enabled) {
      clearArrows();
      latestId = 0;
      lastKey = "";
      return;
    }
    if (lastLines && activeTab === "live") {
      renderLines(lastLines);
      if (S.autoPlay) maybeScheduleAutoPlay(lastLines, S.depth, true);
    }
    if (!S.arrows) clearArrows();
    else redrawCurrentOverlay();
    scan();
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    let rescan = false;
    for (const [k, v] of Object.entries(changes)) {
      S[k] = v.newValue;
      if (
        k === "depth" ||
        k === "onlyMyTurn" ||
        k === "enabled" ||
        k === "humanize" ||
        k === "blunderRate" ||
        k === "threatArrow" ||
        k === "holdToPeek" ||
        k === "autoTurbo" ||
        k === "style" ||
        k === "limitElo" ||
        k === "targetElo"
      ) {
        rescan = true;
      }
    }
    if (rescan) lastKey = "";
    apply();
  });

  chrome.storage.local.get(S).then((v) => {
    Object.assign(S, v);
    document.documentElement.appendChild(host);
    apply();
    attach(findBoard());
    boardInterval = setInterval(() => {
      if (!isContextAlive()) return onDeadContext();
      const b = findBoard();
      if (b !== board) attach(b);
      if (board) {
        scan();
        if (ctx) {
          checkAndRecordGameResult(ctx.fen.split(" ")[0], ctx.flipped);
          // If Auto-Play fired but the board didn't change after 4.5s, allow a clean retry
          if (S.autoPlay && autoPlayedPlacement === ctx.fen.split(" ")[0] && Date.now() - turnStartedAt > 4500 && !autoPlayTimer) {
            autoPlayedPlacement = "";
            if (lastLines?.length) maybeScheduleAutoPlay(lastLines, S.depth, true);
          }
          if (S.autoAcceptDraw && !bossHidden) {
          const mine = ctx.flipped ? "b" : "w";
          const myCp = mine === "w" ? lastEvalCpWhite : -lastEvalCpWhite;
          const threshold = Number.isFinite(Number(S.drawAcceptCp)) ? Number(S.drawAcceptCp) : -300;
          if (myCp <= threshold) {
            const drawBtn = IS_LICHESS
              ? document.querySelector(".offer-draw.active, .rcontrols button.draw-yes")
              : document.querySelector('[data-cy="draw-offer-accept-button"], button[aria-label*="Accept Draw"]');
            if (drawBtn && drawBtn.offsetParent !== null) clickElement(drawBtn);
          }
        }
      }
      }
    }, 1000);
  });
})();
