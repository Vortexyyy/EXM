const DEFAULTS = {
  enabled: true,
  arrows: true,
  evalBar: true,
  threatArrow: true,
  autoTurbo: true,
  holdToPeek: false,
  panelVisible: true,
  onlyMyTurn: false,
  depth: 20,
  humanize: true,
  blunderRate: 20,
  reviewDepth: 12,
  theme: "obsidian",
  style: "balanced",
  openingTrap: "none",
  customTrapPgn: "",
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
  soundPack: "wood",
  panelOpacity: 92,
  showTelemetry: true,
  multiPv: 3,
  spaceToPlay: true,
  autoMatchElo: true,
  myElo: 1800,
  assistMode: "full",
  delayedArrows: false,
  skipOpeningMoves: false,
  hashMb: 128,
  tablebase: true,
  safeAssistMode: false,
  profilePreset: "master",
};

const PRESETS = {
  master: {
    depth: 20,
    humanize: true,
    blunderRate: 15,
    autoBrain: true,
    timeFix: true,
    autoPlayHumanMouse: true,
    autoPlayPaceSync: true,
    autoPlayMinDepth: 14,
    autoTurbo: true,
    limitElo: false,
    soundFx: true,
    theme: "obsidian",
  },
  bullet: {
    depth: 14,
    humanize: false,
    autoBrain: true,
    timeFix: false,
    autoPlayHumanMouse: true,
    autoPremove: true,
    autoPlayMinDepth: 10,
    autoTurbo: true,
  },
  rapid: {
    depth: 20,
    humanize: true,
    blunderRate: 20,
    autoBrain: true,
    timeFix: true,
    autoPlayHumanMouse: true,
    autoPlayPaceSync: true,
    autoPlayMinDepth: 14,
  },
  stealth: {
    depth: 18,
    humanize: true,
    blunderRate: 25,
    autoBrain: true,
    timeFix: true,
    autoPlayHumanMouse: true,
    holdToPeek: true,
    theme: "stealth",
  },
};

const POPUP_THEMES = {
  obsidian: {
    bg: "#0c0e14",
    hd: "#131620",
    card: "#161a26",
    accent: "#00f59b",
    accentSoft: "rgba(0, 245, 155, 0.14)",
    text: "#f1f4f9",
    muted: "#8b93a6",
  },
  gold: {
    bg: "#0d0c0a",
    hd: "#171410",
    card: "#1b1812",
    accent: "#f5c451",
    accentSoft: "rgba(245, 196, 81, 0.15)",
    text: "#faf5e8",
    muted: "#a69c86",
  },
  cyber: {
    bg: "#100b1a",
    hd: "#1a122b",
    card: "#1e1632",
    accent: "#c47aff",
    accentSoft: "rgba(196, 122, 255, 0.16)",
    text: "#f3eeff",
    muted: "#9e91ba",
  },
  blood: {
    bg: "#120a0c",
    hd: "#1e1013",
    card: "#221317",
    accent: "#ff385c",
    accentSoft: "rgba(255, 56, 92, 0.16)",
    text: "#faf0f2",
    muted: "#b09096",
  },
  stealth: {
    bg: "#211f1c",
    hd: "#262421",
    card: "#2d2b28",
    accent: "#81b64c",
    accentSoft: "rgba(129, 182, 76, 0.16)",
    text: "#e2e0dd",
    muted: "#989693",
  },
};

const toggles = [
  "enabled",
  "panelVisible",
  "arrows",
  "evalBar",
  "threatArrow",
  "autoTurbo",
  "holdToPeek",
  "onlyMyTurn",
  "humanize",
  "limitElo",
  "autoPlay",
  "autoBrain",
  "timeFix",
  "autoPlayHumanMouse",
  "autoPremove",
  "autoQueue",
  "autoAcceptDraw",
  "autoPlayPaceSync",
  "soundFx",
  "showTelemetry",
  "spaceToPlay",
  "autoMatchElo",
  "delayedArrows",
  "skipOpeningMoves",
  "tablebase",
  "safeAssistMode",
];

function applyPopupTheme(key) {
  const t = POPUP_THEMES[key] || POPUP_THEMES.obsidian;
  const r = document.documentElement.style;
  r.setProperty("--bg", t.bg);
  r.setProperty("--hd", t.hd);
  r.setProperty("--card", t.card);
  r.setProperty("--accent", t.accent);
  r.setProperty("--accent-soft", t.accentSoft);
  r.setProperty("--text", t.text);
  r.setProperty("--muted", t.muted);
}

function computeEloMatchedConfig(elo) {
  const e = Math.max(600, Math.min(2600, Math.round(Number(elo) || 1800)));
  if (e < 1000) {
    return {
      limitElo: true, targetElo: Math.max(1320, e + 150), depth: 12, humanize: true, blunderRate: 35,
      autoPlayMinDepth: 10, autoBrain: true, timeFix: false, autoPlayHumanMouse: true, autoPremove: false, multiPv: 3,
      note: `${e} Club · d12 · 35% humanize · gentle pace`,
    };
  }
  if (e < 1400) {
    return {
      limitElo: true, targetElo: Math.max(1350, e + 130), depth: 14, humanize: true, blunderRate: 28,
      autoPlayMinDepth: 11, autoBrain: true, timeFix: true, autoPlayHumanMouse: true, autoPremove: false, multiPv: 3,
      note: `${e} Intermediate · Target ~${Math.max(1350, e + 130)} · d14 · 28% humanize`,
    };
  }
  if (e < 1700) {
    return {
      limitElo: true, targetElo: e + 130, depth: 16, humanize: true, blunderRate: 22,
      autoPlayMinDepth: 12, autoBrain: true, timeFix: true, autoPlayHumanMouse: true, autoPremove: false, multiPv: 3,
      note: `${e} Advanced · Target ~${e + 130} · d16 · 22% humanize`,
    };
  }
  if (e < 2000) {
    return {
      limitElo: true, targetElo: e + 120, depth: 18, humanize: true, blunderRate: 18,
      autoPlayMinDepth: 13, autoBrain: true, timeFix: true, autoPlayHumanMouse: true, autoPremove: false, multiPv: 3,
      note: `${e} League · Target ~${e + 120} · d18 · 18% humanize (natural ~89% acc)`,
    };
  }
  if (e < 2300) {
    return {
      limitElo: true, targetElo: e + 100, depth: 20, humanize: true, blunderRate: 12,
      autoPlayMinDepth: 14, autoBrain: true, timeFix: true, autoPlayHumanMouse: true, autoPremove: true, multiPv: 3,
      note: `${e} Expert · Target ~${e + 100} · d20 · 12% humanize`,
    };
  }
  return {
    limitElo: false, targetElo: 2800, depth: 22, humanize: true, blunderRate: 8,
    autoPlayMinDepth: 15, autoBrain: true, timeFix: true, autoPlayHumanMouse: true, autoPremove: true, multiPv: 3,
    note: `${e}+ Master · Full Stockfish 19 · d22 · 8% humanize`,
  };
}

function depthNote(d) {
  if (d <= 12) return "fast, ~2500 strength — club-killer";
  if (d <= 17) return "strong, around super-GM level";
  if (d <= 22) return "well past Magnus (~3200+)";
  return "full send — slow on long positions";
}

function blunderNote(rate) {
  if (rate <= 10) return "subtle (~94–96% accuracy)";
  if (rate <= 25) return "sweet spot (~86–92% accuracy, looks natural)";
  return "heavy human mistakes (~78–85% accuracy)";
}

function eloNote(e) {
  if (e <= 1350) return "casual club / beginner (~1000–1350)";
  if (e <= 1750) return "intermediate tournament (~1400–1750)";
  if (e <= 2200) return "expert / NM strength (~1800–2200)";
  return "IM / GM strength (~2250–2800)";
}

function reviewNote(d) {
  if (d <= 11) return "very fast (~10–20s per full game)";
  if (d <= 14) return "balanced (~25–45s per full game)";
  return "deep review — slower on 50+ move games";
}

// Tab switching
document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const tab = btn.dataset.tab;
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b === btn));
    document.querySelectorAll(".pane").forEach((p) => p.classList.toggle("active", p.id === "pane-" + tab));
  });
});

chrome.storage.local.get(DEFAULTS).then((s) => {
  document.getElementById("popoutBtn")?.addEventListener("click", () => {
    chrome.windows.create({ url: chrome.runtime.getURL("popup.html"), type: "popup", width: 350, height: 640 });
  });

  const presetSel = document.getElementById("profilePreset");
  presetSel.value = s.profilePreset || "master";

  const themeSel = document.getElementById("theme");
  themeSel.value = s.theme || "obsidian";
  applyPopupTheme(themeSel.value);
  themeSel.addEventListener("change", () => {
    applyPopupTheme(themeSel.value);
    chrome.storage.local.set({ theme: themeSel.value });
  });

  const hashSel = document.getElementById("hashMb");
  if (hashSel) {
    hashSel.value = String(s.hashMb || 128);
    hashSel.addEventListener("change", () => chrome.storage.local.set({ hashMb: +hashSel.value }));
  }

  const mpvSel = document.getElementById("multiPv");
  if (mpvSel) {
    mpvSel.value = String(s.multiPv || 3);
    mpvSel.addEventListener("change", () => chrome.storage.local.set({ multiPv: +mpvSel.value }));
  }

  const soundSel = document.getElementById("soundPack");
  if (soundSel) {
    soundSel.value = s.soundPack || "wood";
    soundSel.addEventListener("change", () => chrome.storage.local.set({ soundPack: soundSel.value, soundFx: soundSel.value !== "silent" }));
  }

  const opRange = document.getElementById("panelOpacity");
  if (opRange) {
    const showOp = () => {
      document.getElementById("opV").textContent = opRange.value + "%";
    };
    opRange.value = s.panelOpacity ?? 92;
    showOp();
    opRange.addEventListener("input", showOp);
    opRange.addEventListener("change", () => chrome.storage.local.set({ panelOpacity: +opRange.value }));
  }

  const styleSel = document.getElementById("style");
  styleSel.value = s.style || "balanced";
  styleSel.addEventListener("change", () => chrome.storage.local.set({ style: styleSel.value }));

  const assistSel = document.getElementById("assistMode");
  if (assistSel) {
    assistSel.value = s.assistMode || "full";
    assistSel.addEventListener("change", () => chrome.storage.local.set({ assistMode: assistSel.value }));
  }

  const trapSel = document.getElementById("openingTrap");
  const customWrap = document.getElementById("customTrapWrap");
  const customTa = document.getElementById("customTrapPgn");
  const customStatus = document.getElementById("customTrapStatus");
  const validateCustomPgn = (txt) => {
    if (!customStatus) return;
    const clean = (txt || "").replace(/\{[^}]*\}/g, " ").replace(/\d+\.+/g, " ").trim();
    if (!clean) {
      customStatus.textContent = "Paste SAN moves (e.g. 1. e4 e5 2. Nf3 Nc6)";
      return;
    }
    const tokens = clean.split(/\s+/).filter((t) => !/^(1-0|0-1|1\/2-1\/2|\*)$/.test(t));
    const sanRe = /^(O-O-O|O-O|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](=[QRBN])?[+#]?)$/;
    const bad = tokens.filter((t) => !sanRe.test(t));
    customStatus.textContent = bad.length
      ? `Warning: unrecognized token "${bad[0]}"`
      : `Loaded ${tokens.length} half-moves ✓`;
  };
  trapSel.value = s.openingTrap || "none";
  customTa.value = s.customTrapPgn || "";
  validateCustomPgn(customTa.value);
  customWrap.style.display = trapSel.value === "custom" ? "block" : "none";
  trapSel.addEventListener("change", () => {
    customWrap.style.display = trapSel.value === "custom" ? "block" : "none";
    chrome.storage.local.set({ openingTrap: trapSel.value });
  });
  customTa.addEventListener("input", () => validateCustomPgn(customTa.value));
  customTa.addEventListener("change", () => chrome.storage.local.set({ customTrapPgn: customTa.value }));

  const syncDimStates = () => {
    const hum = document.getElementById("humanize").checked;
    const elo = document.getElementById("limitElo").checked;
    const ap = document.getElementById("autoPlay").checked;
    const pace = document.getElementById("autoPlayPaceSync").checked;
    document.getElementById("blunderGroup").style.opacity = hum ? "1" : "0.4";
    document.getElementById("eloGroup").style.opacity = elo ? "1" : "0.4";
    document.getElementById("autoPlayGroup").style.opacity = ap ? "1" : "0.45";
    document.getElementById("delayMinGroup").style.opacity = pace ? "0.45" : "1";
    document.getElementById("delayMaxGroup").style.opacity = pace ? "0.45" : "1";
  };

  for (const id of toggles) {
    const el = document.getElementById(id);
    if (!el) continue;
    el.checked = !!s[id];
    el.addEventListener("change", () => {
      chrome.storage.local.set({ [id]: el.checked });
      syncDimStates();
    });
  }

  // Auto-Play sliders
  const apMin = document.getElementById("autoPlayDelayMin");
  const apMax = document.getElementById("autoPlayDelayMax");
  const apDepth = document.getElementById("autoPlayMinDepth");

  const showApDelay = () => {
    let minV = +apMin.value;
    let maxV = +apMax.value;
    if (minV > maxV) {
      maxV = minV;
      apMax.value = maxV;
    }
    document.getElementById("apMinV").textContent = (minV / 1000).toFixed(2) + "s";
    document.getElementById("apMaxV").textContent = (maxV / 1000).toFixed(2) + "s";
    document.getElementById("apDelayNote").textContent =
      `Randomly waits ${(minV / 1000).toFixed(2)}s – ${(maxV / 1000).toFixed(2)}s when pace-sync is off`;
  };
  apMin.value = s.autoPlayDelayMin ?? 500;
  apMax.value = s.autoPlayDelayMax ?? 1800;
  showApDelay();
  apMin.addEventListener("input", showApDelay);
  apMax.addEventListener("input", showApDelay);
  apMin.addEventListener("change", () =>
    chrome.storage.local.set({ autoPlayDelayMin: +apMin.value, autoPlayDelayMax: +apMax.value })
  );
  apMax.addEventListener("change", () =>
    chrome.storage.local.set({ autoPlayDelayMin: +apMin.value, autoPlayDelayMax: +apMax.value })
  );

  const showApDepth = () => {
    document.getElementById("apDepthV").textContent = "d" + apDepth.value;
  };
  apDepth.value = s.autoPlayMinDepth ?? 14;
  showApDepth();
  apDepth.addEventListener("input", showApDepth);
  apDepth.addEventListener("change", () => chrome.storage.local.set({ autoPlayMinDepth: +apDepth.value }));

  // Humanize slider
  const bRange = document.getElementById("blunderRate");
  const showB = () => {
    document.getElementById("bv").textContent = bRange.value + "%";
    document.getElementById("bn").textContent = blunderNote(+bRange.value);
  };
  bRange.value = s.blunderRate || 20;
  showB();
  bRange.addEventListener("input", showB);
  bRange.addEventListener("change", () => chrome.storage.local.set({ blunderRate: +bRange.value }));

  // Elo slider
  const eRange = document.getElementById("targetElo");
  const showE = () => {
    document.getElementById("ev").textContent = eRange.value;
    document.getElementById("en").textContent = eloNote(+eRange.value);
  };
  eRange.value = s.targetElo || 1800;
  showE();
  eRange.addEventListener("input", showE);
  eRange.addEventListener("change", () => chrome.storage.local.set({ targetElo: +eRange.value }));

  // Depth slider
  const range = document.getElementById("depth");
  const show = () => {
    document.getElementById("dv").textContent = range.value;
    document.getElementById("dn").textContent = depthNote(+range.value);
  };
  range.value = s.depth;
  show();
  range.addEventListener("input", show);
  range.addEventListener("change", () => chrome.storage.local.set({ depth: +range.value }));

  syncDimStates();

  const hydrateControls = (cfg) => {
    if (cfg.theme) {
      themeSel.value = cfg.theme;
      applyPopupTheme(cfg.theme);
    }
    if (cfg.style) styleSel.value = cfg.style;
    if (cfg.hashMb && hashSel) hashSel.value = String(cfg.hashMb);
    for (const id of toggles) {
      if (id in cfg) {
        const el = document.getElementById(id);
        if (el) el.checked = !!cfg[id];
      }
    }
    if ("depth" in cfg) { range.value = cfg.depth; show(); }
    if ("blunderRate" in cfg) { bRange.value = cfg.blunderRate; showB(); }
    if ("targetElo" in cfg) { eRange.value = cfg.targetElo; showE(); }
    if ("autoPlayMinDepth" in cfg) { apDepth.value = cfg.autoPlayMinDepth; showApDepth(); }
    if ("autoPlayDelayMin" in cfg) { apMin.value = cfg.autoPlayDelayMin; showApDelay(); }
    if ("autoPlayDelayMax" in cfg) { apMax.value = cfg.autoPlayDelayMax; showApDelay(); }
    syncDimStates();
  };

  // Apply preset in-place without flashing/reloading the popup
  presetSel.addEventListener("change", () => {
    const p = PRESETS[presetSel.value];
    if (p) {
      const next = { ...p, profilePreset: presetSel.value };
      chrome.storage.local.set(next);
      hydrateControls(next);
    }
  });

  // Dynamic Elo Auto-Match slider
  const myEloRange = document.getElementById("myElo");
  const myEloCheck = document.getElementById("autoMatchElo");
  const applyEloMatch = (saveIt) => {
    const val = +(myEloRange?.value || 1800);
    const prof = computeEloMatchedConfig(val);
    const vEl = document.getElementById("myEloV");
    const nEl = document.getElementById("myEloNote");
    const grp = document.getElementById("myEloGroup");
    if (vEl) vEl.textContent = val + " Elo";
    if (nEl) nEl.textContent = prof.note;
    if (grp) grp.style.opacity = myEloCheck?.checked ? "1" : "0.45";
    if (saveIt && myEloCheck?.checked) {
      const { note, ...cfg } = prof;
      const patch = { ...cfg, myElo: val, autoMatchElo: true };
      chrome.storage.local.set(patch);
      hydrateControls(patch);
    } else if (saveIt) {
      chrome.storage.local.set({ myElo: val, autoMatchElo: false });
    }
  };
  if (myEloRange) {
    myEloRange.value = s.myElo ?? 1800;
    applyEloMatch(false);
    myEloRange.addEventListener("input", () => applyEloMatch(false));
    myEloRange.addEventListener("change", () => applyEloMatch(true));
  }
  myEloCheck?.addEventListener("change", () => applyEloMatch(true));

  const cfgStatus = document.getElementById("cfgStatus");
  const showCfgStatus = (msg) => {
    if (!cfgStatus) return;
    cfgStatus.textContent = msg;
    setTimeout(() => {
      if (cfgStatus.textContent === msg) cfgStatus.textContent = "";
    }, 3000);
  };

  document.getElementById("exportCfgBtn")?.addEventListener("click", async () => {
    const all = await chrome.storage.local.get(null);
    const blob = new Blob([JSON.stringify(all, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "exm-config.json";
    a.click();
    URL.revokeObjectURL(url);
    showCfgStatus("Config exported ✓");
  });

  document.getElementById("resetCfgBtn")?.addEventListener("click", async () => {
    await chrome.storage.local.set(DEFAULTS);
    hydrateControls(DEFAULTS);
    if (assistSel) assistSel.value = DEFAULTS.assistMode;
    showCfgStatus("Reset to defaults ✓");
  });

  const importInput = document.getElementById("importCfgFile");
  document.getElementById("importCfgBtn")?.addEventListener("click", () => importInput?.click());
  importInput?.addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        showCfgStatus("Invalid config file");
        return;
      }
      // Whitelist keys against DEFAULTS + safe known keys
      const allowed = new Set([...Object.keys(DEFAULTS), "panelPos", "miniHud", "sessionStats", "openingStats", "drawAcceptCp", "threatOnlyTactical"]);
      const clean = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (allowed.has(k)) clean[k] = v;
      }
      if (!Object.keys(clean).length) {
        showCfgStatus("No valid EXM settings found");
        return;
      }
      await chrome.storage.local.set(clean);
      hydrateControls(clean);
      showCfgStatus(`Imported ${Object.keys(clean).length} settings ✓`);
    } catch {
      showCfgStatus("Failed to parse JSON");
    }
  });
});
