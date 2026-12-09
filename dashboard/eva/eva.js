// Pralite EVA MAGI Command Deck — inspired by Dylan0203/herdr-layout-eva
// Draws 中央管制 title block, animated sine Signal Field, HOST process/token telemetry,
// 7-segment vector DISTRIBUTED CONTROL triad, and switch banner cards.

const esc = (s) =>
  String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// Crisp vector 7-segment display (replaces proprietary Digital-7 font cleanly)
const SEG_MAP = {
  "0": [1, 1, 1, 1, 1, 1, 0],
  "1": [0, 1, 1, 0, 0, 0, 0],
  "2": [1, 1, 0, 1, 1, 0, 1],
  "3": [1, 1, 1, 1, 0, 0, 1],
  "4": [0, 1, 1, 0, 0, 1, 1],
  "5": [1, 0, 1, 1, 0, 1, 1],
  "6": [1, 0, 1, 1, 1, 1, 1],
  "7": [1, 1, 1, 0, 0, 0, 0],
  "8": [1, 1, 1, 1, 1, 1, 1],
  "9": [1, 1, 1, 1, 0, 1, 1],
  "-": [0, 0, 0, 0, 0, 0, 1],
  " ": [0, 0, 0, 0, 0, 0, 0],
};

function renderSeg7(text, color, height = 28) {
  const chars = [...String(text)];
  const dw = 14, dh = 24, gap = 3;
  let x = 0;
  let paths = "";
  const off = "rgba(125,117,144,0.16)";
  for (const ch of chars) {
    if (ch === "." || ch === ":") {
      paths += `<rect x="${x + 1}" y="${dh - 3}" width="3" height="3" fill="${color}"/>`;
      if (ch === ":") paths += `<rect x="${x + 1}" y="6" width="3" height="3" fill="${color}"/>`;
      x += 6;
      continue;
    }
    const segs = SEG_MAP[ch] ?? SEG_MAP[" "];
    const dList = [
      `M ${x + 2} 1 L ${x + dw - 2} 1 L ${x + dw - 3.5} 3.5 L ${x + 3.5} 3.5 Z`, // a (top)
      `M ${x + dw - 1} 2 L ${x + dw - 1} ${dh / 2 - 1} L ${x + dw - 3.5} ${dh / 2 - 2.5} L ${x + dw - 3.5} 4 Z`, // b (top-right)
      `M ${x + dw - 1} ${dh / 2 + 1} L ${x + dw - 1} ${dh - 2} L ${x + dw - 3.5} ${dh - 4} L ${x + dw - 3.5} ${dh / 2 + 2.5} Z`, // c (bottom-right)
      `M ${x + 3.5} ${dh - 3.5} L ${x + dw - 3.5} ${dh - 3.5} L ${x + dw - 2} ${dh - 1} L ${x + 2} ${dh - 1} Z`, // d (bottom)
      `M ${x + 1} ${dh / 2 + 1} L ${x + 3.5} ${dh / 2 + 2.5} L ${x + 3.5} ${dh - 4} L ${x + 1} ${dh - 2} Z`, // e (bottom-left)
      `M ${x + 1} 2 L ${x + 3.5} 4 L ${x + 3.5} ${dh / 2 - 2.5} L ${x + 1} ${dh / 2 - 1} Z`, // f (top-left)
      `M ${x + 2.5} ${dh / 2} L ${x + 4} ${dh / 2 - 1.5} L ${x + dw - 4} ${dh / 2 - 1.5} L ${x + dw - 2.5} ${dh / 2} L ${x + dw - 4} ${dh / 2 + 1.5} L ${x + 4} ${dh / 2 + 1.5} Z`, // g (middle)
    ];
    dList.forEach((d, idx) => {
      paths += `<path d="${d}" fill="${segs[idx] ? color : off}"/>`;
    });
    x += dw + gap;
  }
  const w = Math.max(10, Math.round(((x - gap) * height) / dh));
  return `<svg width="${w}" height="${height}" viewBox="0 0 ${Math.max(10, x - gap)} ${dh}" style="display:block;flex:none;">${paths}</svg>`;
}

// Precompute crisp multi-strand sine interference SVG path strings
const SIGNAL_SVG = (() => {
  const W = 560, H = 90, SPAN = 1.6;
  const buildWaves = (color, phase, cls) => {
    let g = `<g class="${cls}">`;
    for (let strand = 0; strand < 18; strand++) {
      let d = "";
      for (let i = 0; i <= 72; i++) {
        const u = (i / 72) * SPAN;
        const px = (u * W).toFixed(1);
        const py = (H / 2 + Math.sin(u * Math.PI * 2 + phase + strand * 0.14) * H * 0.44).toFixed(1);
        d += i === 0 ? `M${px} ${py}` : ` L${px} ${py}`;
      }
      g += `<path d="${d}" fill="none" stroke="${color}" stroke-opacity="0.65" stroke-width="0.9"/>`;
    }
    return `${g}</g>`;
  };
  let ticks = `<g stroke="#7d7590" stroke-opacity="0.7" stroke-width="1">`;
  for (let i = 0; i <= 8; i++) {
    const x = ((i / 8) * W).toFixed(1);
    ticks += `<line x1="${x}" y1="0" x2="${x}" y2="5"/><line x1="${x}" y1="${H - 5}" x2="${x}" y2="${H}"/>`;
    if (i > 0 && i < 8) {
      ticks += `<line x1="${Number(x) - 3}" y1="${H / 2}" x2="${Number(x) + 3}" y2="${H / 2}"/>`;
      ticks += `<line x1="${x}" y1="${H / 2 - 3}" x2="${x}" y2="${H / 2 + 3}"/>`;
    }
  }
  ticks += `</g>`;
  return `<svg class="eva-signal-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
    ${buildWaves("#ff6a00", 0, "eva-wave-a")}
    ${buildWaves("#9a6bd6", 1.8, "eva-wave-b")}
    ${ticks}
  </svg>`;
})();

function formatCompact(n) {
  const v = Number(n) || 0;
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
  if (v >= 1000) return `${Math.round(v / 1000)}K`;
  return String(v);
}

function gaugeHtml(percent, color) {
  const lit = percent == null ? 0 : Math.max(0, Math.min(10, Math.round(percent / 10)));
  return `<span class="eva-gauge">${Array.from({ length: 10 }, (_, i) =>
    `<i class="${i < lit ? "on" : ""}" style="${i < lit ? `--g-col:${color}` : ""}"></i>`,
  ).join("")}</span>`;
}

function deriveEvaMetrics({ state, channels }) {
  const goals = state?.goals ?? [];
  const runs = state?.runs ?? [];
  const activeGoals = goals.filter((g) => g.status === "active" && (g.running || runs.some((r) => r.goal_id === g.id && r.status === "running")));
  const blockedGoals = goals.filter((g) => ["needs_review", "failed", "budget_exhausted"].includes(g.status));
  const standbyGoals = goals.filter((g) => !activeGoals.includes(g) && !blockedGoals.includes(g));

  const asst = channels?.assistant;
  const activeCount = activeGoals.length;
  const blockedCount = blockedGoals.length;
  const standbyCount = standbyGoals.length + (asst?.alive ? 1 : 0);
  const totalAgents = goals.length + (asst?.alive ? 1 : 0);

  const mem = state?.process ?? {};
  const memPct = mem.rss > 0
    ? Math.min(100, Math.max(4, Math.round((mem.rss / (512 * 1024 * 1024)) * 100)))
    : (mem.heapTotal > 0 ? Math.min(100, Math.round((mem.heapUsed / mem.heapTotal) * 100)) : 28);
  const loadPct = Math.min(100, Math.max(activeCount * 22, (state?.tokens?.runs ?? 0) > 0 ? 18 : 0));
  const tokIn = state?.tokens?.tokens_in ?? 0;
  const tokOut = state?.tokens?.tokens_out ?? 0;
  const providersDegraded = Object.values(state?.providers ?? {}).some((p) => p && p.ok === false);

  return {
    activeCount,
    blockedCount,
    standbyCount,
    totalAgents,
    firstActiveId: activeGoals[0]?.id ?? "",
    firstBlockedId: blockedGoals[0]?.id ?? "",
    firstStandbyId: standbyGoals[0]?.id ?? "",
    memPct,
    loadPct,
    tokIn,
    tokOut,
    uptimeSec: Number(state?.uptimeSec) || 0,
    version: state?.version ? `v${state.version}` : "",
    workspace: String(state?.workspace ?? "").split("/").filter(Boolean).pop() || "PRALITE",
    providersDegraded,
  };
}

export function createEvaController({
  container,
  onFocusGoal,
  onToggleVisible,
  onToggleMotion,
  onHeightChange,
}) {
  let active = false;
  let collapsed = localStorage.getItem("pralite.office.collapsed") === "1";
  let motionOn = true;
  let signalHeld = localStorage.getItem("pralite.eva.held") === "1";
  let built = false;
  let deckEl = null;
  let resizerEl = null;
  let bannerEl = null;
  let lastSelectedId = "";
  let bannerTimer = null;
  let lastInput = { state: null, channels: null, selectedGoalId: "", currentPage: "goal" };

  function getStageContainer() {
    return container?.closest?.(".office-stage") ?? container;
  }

  function showSwitchBanner(title, sub) {
    if (!motionOn || !active || collapsed) return;
    if (!bannerEl) {
      bannerEl = document.createElement("div");
      bannerEl.className = "eva-switch-banner";
      document.body.appendChild(bannerEl);
    }
    bannerEl.innerHTML = `<div class="eva-switch-stripe"></div><div class="eva-switch-main">${esc(title)}${sub ? ` · ${esc(sub)}` : ""}</div><div class="eva-switch-stripe"></div>`;
    bannerEl.classList.add("is-visible");
    clearTimeout(bannerTimer);
    bannerTimer = setTimeout(() => bannerEl?.classList.remove("is-visible"), 1350);
  }

  function ensureDom() {
    if (built && deckEl?.isConnected) return;
    built = true;
    container.innerHTML = `<div class="eva-deck">
      <div class="eva-strip"></div>
      <div class="eva-body"></div>
      <div class="eva-hazard-foot"></div>
      <div class="of-resizer" role="separator" title="Geser untuk ubah tinggi EVA Command Deck · klik ganda untuk reset"></div>
    </div>`;
    deckEl = container.querySelector(".eva-deck");
    resizerEl = container.querySelector(".of-resizer");

    const stageEl = getStageContainer();
    const savedH = Number(localStorage.getItem("pralite.eva.height"));
    if (savedH >= 118 && savedH <= 320) stageEl.style.setProperty("--eva-h", `${savedH}px`);

    resizerEl.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      resizerEl.classList.add("is-dragging");
      const startY = ev.clientY;
      const startH = stageEl.getBoundingClientRect().height;
      const onMove = (me) => {
        const nextH = Math.round(Math.max(118, Math.min(320, startH + (me.clientY - startY))));
        stageEl.style.setProperty("--eva-h", `${nextH}px`);
        localStorage.setItem("pralite.eva.height", String(nextH));
        onHeightChange?.(nextH);
      };
      const onUp = () => {
        resizerEl.classList.remove("is-dragging");
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    });

    resizerEl.addEventListener("dblclick", () => {
      stageEl.style.removeProperty("--eva-h");
      localStorage.removeItem("pralite.eva.height");
    });

    deckEl.addEventListener("click", (ev) => {
      const btn = ev.target.closest("[data-eva-act]");
      if (btn) {
        const act = btn.dataset.evaAct;
        if (act === "hide") onToggleVisible?.(false);
        else if (act === "motion") {
          motionOn = !motionOn;
          document.documentElement.dataset.evamotion = motionOn ? "1" : "0";
          onToggleMotion?.(motionOn);
          render();
        } else if (act === "signal") {
          signalHeld = !signalHeld;
          localStorage.setItem("pralite.eva.held", signalHeld ? "1" : "0");
          render();
        }
        return;
      }
      const triad = ev.target.closest("[data-eva-goal]");
      if (triad?.dataset.evaGoal) onFocusGoal?.(triad.dataset.evaGoal);
    });
  }

  function render() {
    if (!active || collapsed || !deckEl) return;
    const m = deriveEvaMetrics(lastInput);
    const stripEl = deckEl.querySelector(".eva-strip");
    const bodyEl = deckEl.querySelector(".eva-body");

    stripEl.className = `eva-strip${m.blockedCount > 0 ? " is-alert" : ""}`;
    stripEl.innerHTML = `
      <span>PRALITE / COMMAND INTERFACE</span>
      <span class="eva-strip-ws">作戦区域 ${esc(m.workspace.toUpperCase())}</span>
      <span class="eva-strip-alert">${m.blockedCount > 0 ? "人間の判断が必要 / ACTION REQUIRED" : "自律運転 / AUTONOMOUS OPERATION"}</span>
      <span class="eva-strip-ctl">
        <span>${esc(m.version)}</span>
        <button type="button" class="eva-strip-btn" data-eva-act="motion" title="Nyalakan/hentikan animasi">${motionOn ? "MOTION ON" : "MOTION OFF"}</button>
        <button type="button" class="eva-strip-btn" data-eva-act="hide" title="Sembunyikan EVA Command Deck (Ctrl+Shift+I)">HIDE</button>
      </span>`;

    const upHrs = Math.floor(m.uptimeSec / 3600);
    const upMin = Math.floor((m.uptimeSec % 3600) / 60);
    const upTxt = `${String(upHrs).padStart(2, "0")}:${String(upMin).padStart(2, "0")}`;

    bodyEl.innerHTML = `
      <div class="eva-title-block">
        <div class="eva-title-cap">汎用作業支援システム / CONTROL 01</div>
        <div class="eva-title-kanji">中央管制</div>
        <div class="eva-title-sub"><span class="eva-title-bar"></span><span>MULTI-AGENT OPERATIONS</span></div>
      </div>

      <div class="eva-signal-panel">
        <div class="eva-signal-hdr">
          <span>SIGNAL FIELD / PHASE REFERENCE</span>
          <span>${signalHeld || !motionOn ? "SCHEMATIC / HOLD" : "SCHEMATIC"}</span>
        </div>
        <div class="eva-signal-box${signalHeld ? " is-held" : ""}" data-eva-act="signal" title="Klik untuk HOLD / jalankan gelombang">${SIGNAL_SVG}</div>
        <div class="eva-signal-ftr"><span>−4</span><span>−2</span><span>0</span><span>+2</span><span>+4</span></div>
      </div>

      <div class="eva-host-panel">
        <div class="eva-panel-cap">機体状態 / HOST</div>
        <div class="eva-trow">
          <span class="eva-tkanji">演算</span><span class="eva-tcode">LOAD</span>
          ${gaugeHtml(m.loadPct, m.loadPct >= 90 ? "#ff3355" : "#8fd14f")}
          <span class="eva-tval">${renderSeg7(String(m.loadPct).padStart(2, "0"), m.loadPct >= 90 ? "#ff3355" : "#8fd14f", 12)}<span>%</span></span>
        </div>
        <div class="eva-trow">
          <span class="eva-tkanji">記憶</span><span class="eva-tcode">MEM</span>
          ${gaugeHtml(m.memPct, m.memPct >= 88 ? "#ff3355" : "#8fd14f")}
          <span class="eva-tval">${renderSeg7(String(m.memPct).padStart(2, "0"), m.memPct >= 88 ? "#ff3355" : "#8fd14f", 12)}<span>%</span></span>
        </div>
        <div class="eva-trow">
          <span class="eva-tkanji">通信</span><span class="eva-tcode">TOK</span>
          <span class="eva-tval" style="margin-left:0;color:#8fd14f;font-size:10px;">↓${esc(formatCompact(m.tokIn))} ↑${esc(formatCompact(m.tokOut))}</span>
        </div>
        <div class="eva-trow">
          <span class="eva-tkanji">稼動</span><span class="eva-tcode">TIME</span>
          <span style="color:${m.providersDegraded ? "#ff3355" : "#8fd14f"};font-size:9px;font-weight:700;">${m.providersDegraded ? "DEGRADED" : "NOMINAL"}</span>
          <span class="eva-tval">${renderSeg7(upTxt, "#ff6a00", 12)}</span>
        </div>
      </div>

      <div class="eva-triad-panel">
        <div class="eva-panel-cap">DISTRIBUTED CONTROL · ${String(m.totalAgents).padStart(2, "0")} AGENTS</div>
        <div class="eva-triad">
          <svg class="eva-triad-lines" viewBox="0 0 248 92">
            <polygon points="56,20 192,20 124,71" fill="none" stroke="#8fd14f" stroke-width="3.5" stroke-opacity="0.75"/>
          </svg>
          <div class="eva-triad-cell is-active" data-eva-goal="${esc(m.firstActiveId)}" title="Klik untuk fokus agen berjalan">
            ${renderSeg7(String(m.activeCount).padStart(2, "0"), "#8fd14f", 26)}
            <span class="eva-triad-lbl">ACTIVE</span>
          </div>
          <div class="eva-triad-cell is-hold${m.blockedCount === 0 ? " is-empty" : ""}" data-eva-goal="${esc(m.firstBlockedId)}" title="Klik untuk cek agen butuh tindakan">
            ${renderSeg7(String(m.blockedCount).padStart(2, "0"), m.blockedCount ? "#ff3355" : "#7d7590", 26)}
            <span class="eva-triad-lbl">HOLD</span>
          </div>
          <div class="eva-triad-cell is-standby" data-eva-goal="${esc(m.firstStandbyId)}" title="Agen standby / selesai">
            ${renderSeg7(String(m.standbyCount).padStart(2, "0"), "#ff6a00", 26)}
            <span class="eva-triad-lbl">STANDBY</span>
          </div>
        </div>
      </div>`;
  }

  return {
    setConfig({ enabled, isCollapsed, motion }) {
      if (typeof motion === "boolean") motionOn = motion;
      collapsed = Boolean(isCollapsed);
      active = Boolean(enabled);
      const shown = active && !collapsed;
      container.classList.toggle("hidden", !shown);
      if (shown) {
        ensureDom();
        requestAnimationFrame(() => render());
      } else if (bannerEl) {
        bannerEl.classList.remove("is-visible");
      }
    },
    update(nextData) {
      const nextSel = nextData?.selectedGoalId ?? lastInput.selectedGoalId;
      if (active && !collapsed && nextSel && lastSelectedId && nextSel !== lastSelectedId) {
        const gObj = (nextData?.state?.goals ?? lastInput.state?.goals ?? []).find((x) => x.id === nextSel);
        if (gObj) showSwitchBanner(`区画移行 · ${gObj.title}`, String(gObj.profile ?? "").toUpperCase());
      }
      if (nextSel) lastSelectedId = nextSel;
      lastInput = { ...lastInput, ...nextData };
      if (active && !collapsed) render();
    },
    isShown: () => active && !collapsed,
    isEnabled: () => active,
    destroy() {
      clearTimeout(bannerTimer);
      bannerEl?.remove();
    },
  };
}
