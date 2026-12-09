// Pralite Pokédex MK-I Deck, Partner Sprites, Trainer Card & Wild Encounter Mini-Game
// Adapted & inspired by anthonymq/pokemon-herdr (Apache-2.0 code; original procedural pixel SVG creatures).

const esc = (s) =>
  String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

const SAVE_KEY = "pralite.pokedex.save.v1";

// Original 18 procedural pixel-grid creatures (12x12 bitmap rows for crisp retro SVG)
// Palette chars: '.' = transparent, 'k' = outline #173026, 'a' = primary, 'b' = secondary, 'c' = highlight/eye, 'w' = white #f8f2e4
const DEX = [
  {
    id: 1, name: "Ignikin", type: "FIRE", stage: 1, evolvesAt: 16, to: 2,
    pal: { a: "#ff7438", b: "#d93b18", c: "#ffc845" },
    grid: [
      "....kkkk....",
      "...kaaaak...",
      "..kawwaaak..",
      "..kawkawwk..",
      "..kaaaaaak..",
      "...kaaaak...",
      "..kbaaaabk..",
      ".k.kaaaak.k.",
      "...kaaaakc..",
      "...kabbakc..",
      "...k.kk.kc..",
      "..kk....kk..",
    ],
  },
  {
    id: 2, name: "Pyrelizard", type: "FIRE", stage: 2, evolvesAt: 36, to: 3,
    pal: { a: "#e63928", b: "#ff9234", c: "#ffe07d" },
    grid: [
      "....kkk.....",
      "...kaaak.k..",
      "..kawwaaakk.",
      "..kawkawwk..",
      "...kaaaaak..",
      "..kbaaaabk..",
      ".k.kbaabk.c.",
      "...kaaaakcc.",
      "...kaaaakc..",
      "..kkabbakk..",
      "..k.k..k.k..",
      ".kk......kk.",
    ],
  },
  {
    id: 3, name: "Pyrodrake", type: "FIRE/FLY", stage: 3,
    pal: { a: "#ff6a2b", b: "#1d7d74", c: "#ffd060" },
    grid: [
      ".k..kkk..k..",
      "kbkkaaakkbk.",
      "kbbkwwaakbk.",
      "kbbkwkawwk..",
      ".kbkaaaaak..",
      "..kbaaaabk..",
      "..kbbccbbkc.",
      "...kaaaakcc.",
      "...kaaaakc..",
      "..kkabbakk..",
      "..k.k..k.k..",
      ".kk......kk.",
    ],
  },
  {
    id: 4, name: "Aquatot", type: "WATER", stage: 1, evolvesAt: 16, to: 5,
    pal: { a: "#38bdf8", b: "#b45309", c: "#fef08a" },
    grid: [
      "....kkkk....",
      "...kaaaak...",
      "..kawwaaak..",
      "..kawkawwk..",
      "..kaaaaaak..",
      "..kbbccbbk..",
      "..kbbbbbbk..",
      ".k.kbbbbk.k.",
      "...kaaaak...",
      "...kabbak...",
      "..kk.kk.kk..",
      "............",
    ],
  },
  {
    id: 5, name: "Shellsurge", type: "WATER", stage: 2, evolvesAt: 36, to: 6,
    pal: { a: "#4f86f7", b: "#92400e", c: "#e0f2fe" },
    grid: [
      "..kk.kkkk...",
      ".kcckaaaak..",
      "..kckawwaak.",
      "...kawkawwk.",
      "...kaaaaaak.",
      "..kbbbbbbbk.",
      "..kbbccbbbk.",
      ".kkbaaaabkk.",
      "...kaaaak...",
      "..kkabbakk..",
      "..k......k..",
      "............",
    ],
  },
  {
    id: 6, name: "Hydrotank", type: "WATER", stage: 3,
    pal: { a: "#2563eb", b: "#475569", c: "#cbd5e1" },
    grid: [
      ".kc..kkkk.ck",
      ".kckkaaaakck",
      "..kcawwaaak.",
      "...kawkawwk.",
      "..kbbbbbbbk.",
      "..kbbccccbk.",
      "..kbbbbbbbk.",
      ".kkbaaaabkk.",
      "...kaaaak...",
      "..kkabbakk..",
      "..kk....kk..",
      "............",
    ],
  },
  {
    id: 7, name: "Leafsprout", type: "GRASS", stage: 1, evolvesAt: 16, to: 8,
    pal: { a: "#2dd4bf", b: "#15803d", c: "#86efac" },
    grid: [
      ".....kk.....",
      "....kcck....",
      "...kbbbbk...",
      "...kbbbbk...",
      "..kaaaaaak..",
      ".kawwkawwak.",
      ".kaaaaaaaak.",
      "..kaaaaaak..",
      "..kbbkkbbk..",
      "..k.k..k.k..",
      ".kk......kk.",
      "............",
    ],
  },
  {
    id: 8, name: "Budthorn", type: "GRASS", stage: 2, evolvesAt: 36, to: 9,
    pal: { a: "#14b8a6", b: "#ec4899", c: "#22c55e" },
    grid: [
      "....kbbk....",
      "...kbbbbk...",
      "..kcckkcck..",
      "..kcccccck..",
      "..kaaaaaak..",
      ".kawwkawwak.",
      ".kaaaaaaaak.",
      "..kcccccck..",
      "..kaakkak...",
      "..k.k..k.k..",
      ".kk......kk.",
      "............",
    ],
  },
  {
    id: 9, name: "Florasaur", type: "GRASS", stage: 3,
    pal: { a: "#0d9488", b: "#f43f5e", c: "#facc15" },
    grid: [
      "...kbbbbk...",
      "..kbbccbbk..",
      ".kcckbbkcck.",
      "..kkkkkkkk..",
      "..kaaaaaak..",
      ".kawwkawwak.",
      ".kaaaaaaaak.",
      "..kcccccck..",
      ".kbaakkbabk.",
      "..k.k..k.k..",
      ".kk......kk.",
      "............",
    ],
  },
  {
    id: 10, name: "Sparky", type: "ELEC", stage: 1, evolvesAt: 22, to: 11,
    pal: { a: "#fbbf24", b: "#ef4444", c: "#92400e" },
    grid: [
      ".kk......kk.",
      "kckk....kkck",
      ".kakkkkkkak.",
      ".kaaaaaaaaak",
      ".kawkakawkak",
      ".kabaaaabak.",
      "..kaaaaaak..",
      "...kcaack.k.",
      "..kaaaakkk..",
      "..kabbakk...",
      "..k....k....",
      ".kk....kk...",
    ],
  },
  {
    id: 11, name: "Voltchu", type: "ELEC", stage: 2,
    pal: { a: "#f59e0b", b: "#dc2626", c: "#fef08a" },
    grid: [
      "kck......kck",
      ".kak....kak.",
      ".kakkkkkkak.",
      "..kwaaaawk..",
      ".kawkakawka.",
      ".kabaaaabak.",
      "..kcccccck..",
      "..kaaaaaakc.",
      ".kkabbakkcc.",
      "..k....k.c..",
      ".kk....kk...",
      "............",
    ],
  },
  {
    id: 12, name: "Nyxfox", type: "NORMAL", stage: 1, evolvesAt: 18, to: 13,
    pal: { a: "#d97757", b: "#fef3c7", c: "#92400e" },
    grid: [
      ".kk......kk.",
      "kack....kcak",
      "kaakkkkkkaak",
      ".kwaaaaaaawk",
      ".kawkakawkak",
      "..kbbbbbbk..",
      "..kbbccbbk..",
      "...kaaaak...",
      "..kkabbakkc.",
      "..k.k..kcc..",
      ".kk....kk...",
      "............",
    ],
  },
  {
    id: 13, name: "Kitsunight", type: "PSYCHIC", stage: 2,
    pal: { a: "#a855f7", b: "#fde047", c: "#e9d5ff" },
    grid: [
      ".kk..kk..kk.",
      "kackkbbkkcak",
      ".kaaaaaaaaak",
      ".kawkakawkak",
      "..kcccccck..",
      "..kaaaaaak..",
      ".kcaaaaacck.",
      "..kaaaakcc..",
      "..kkabbakk..",
      "..k.k..k.k..",
      ".kk......kk.",
      "............",
    ],
  },
  {
    id: 14, name: "Spectrawisp", type: "GHOST", stage: 1,
    pal: { a: "#7c3aed", b: "#4c1d95", c: "#c4b5fd" },
    grid: [
      "....kkkk....",
      "..kcccccck..",
      ".kccaaaacc..",
      "kcaaaaaaaaak",
      "kawkkaakkkwa",
      "kaawwkkwwaak",
      "kaaaaaaaaaak",
      ".kbbbbbbbbk.",
      ".kbbkbbkbbk.",
      "..k..kk..k..",
      "............",
      "............",
    ],
  },
  {
    id: 15, name: "Dozebear", type: "NORMAL", stage: 1,
    pal: { a: "#2b5b84", b: "#f8f2e4", c: "#93c5fd" },
    grid: [
      ".kk......kk.",
      "kaakkkkkkaak",
      "kaaaaaaaaaak",
      "kakkkaakkka.",
      "kaabbbbbbaak",
      "kabbbbbbbbak",
      "kabbbbbbbbak",
      "kabbccbbbakk",
      ".kbbbbbbbbk.",
      "..kbbkkbbk..",
      "..kkk..kkk..",
      "............",
    ],
  },
  {
    id: 16, name: "Ironbot", type: "STEEL", stage: 1,
    pal: { a: "#64748b", b: "#38bdf8", c: "#e2e8f0" },
    grid: [
      "....kkkk....",
      "...kcccck...",
      "..kcckkcck..",
      "..kaaaaaak..",
      ".kkbbbbbbkk.",
      "kckbkkkkbkck",
      "kckbaaaabkck",
      ".kbaaaaaabk.",
      "..kaaaaaak..",
      "..kcccccck..",
      "..k.k..k.k..",
      "..kk....kk..",
    ],
  },
  {
    id: 17, name: "Frostwing", type: "ICE/FLY", stage: 3, rare: true,
    pal: { a: "#38bdf8", b: "#0284c7", c: "#e0f2fe" },
    grid: [
      "....kkkk....",
      "k..kcccck..k",
      "kbkcckkcckbk",
      "kbbkaaaakbbk",
      "kbbbaaaabbbk",
      ".kbbaaaabbk.",
      "..kcaaaack..",
      "...kcccck...",
      "..kbbbbbbk..",
      "...k.kk.kc..",
      "..kk....kcc.",
      "............",
    ],
  },
  {
    id: 18, name: "Astralux", type: "PSYCHIC", stage: 3, rare: true,
    pal: { a: "#f5c2e7", b: "#2cc8ff", c: "#ffffff" },
    grid: [
      "..kk....kk..",
      ".kack..kcak.",
      ".kaakkkkaak.",
      "..kwaaaawk..",
      "..kawkakwk..",
      "...kaaaak...",
      "...kabbak...",
      "..kaaaaak.c.",
      "...kaaaakcc.",
      "...k.kk.kc..",
      "..kk....k...",
      "............",
    ],
  },
];

const BY_ID = new Map(DEX.map((d) => [d.id, d]));

function spriteSvg(id, size = 32, { shiny = false, cls = "" } = {}) {
  const sp = BY_ID.get(id) ?? DEX[0];
  const pal = shiny
    ? { a: sp.pal.c, b: "#f0c75e", c: "#2cc8ff" }
    : sp.pal;
  let rects = "";
  sp.grid.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const ch = row[x];
      if (ch === ".") continue;
      const fill = ch === "k" ? "#173026" : ch === "w" ? "#f8f2e4" : (pal[ch] ?? "#f8f2e4");
      rects += `<rect x="${x}" y="${y}" width="1" height="1" fill="${fill}"/>`;
    }
  });
  return `<svg class="pdx-sprite ${cls}" width="${size}" height="${size}" viewBox="0 0 12 12" shape-rendering="crispEdges">${rects}</svg>`;
}

function pokeballSvg(kind = "poke", size = 16, cls = "") {
  const top = kind === "ultra" ? "#252a30" : kind === "great" ? "#2cc8ff" : "#e02944";
  const stripe = kind === "ultra" ? `<rect x="7" y="2" width="10" height="4" fill="#ffc845"/>` : "";
  return `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" style="display:block;flex:none;">
    <circle cx="12" cy="12" r="10.5" fill="#17251f"/>
    <path d="M2.5 11.2a9.5 9.5 0 0 1 19 0z" fill="${top}"/>
    ${stripe}
    <path d="M5.5 7.2a4.5 2.4 0 0 1 6-2" stroke="#f8f2e4" stroke-width="1.3" stroke-linecap="round" fill="none" opacity="0.65"/>
    <path d="M2.5 12.8a9.5 9.5 0 0 0 19 0z" fill="#f8f2e4"/>
    <rect x="2" y="10.8" width="20" height="2.4" fill="#17251f"/>
    <circle cx="12" cy="12" r="4" fill="#17251f"/>
    <circle cx="12" cy="12" r="2.4" fill="#f8f2e4"/>
  </svg>`;
}

function badgeSvg(color, earned) {
  const fill = earned ? color : "#29483b";
  return `<svg width="24" height="24" viewBox="0 0 24 24">
    <polygon points="12,2 21,7 21,17 12,22 3,17 3,7" fill="${fill}" stroke="#173026" stroke-width="2"/>
    <circle cx="12" cy="12" r="4" fill="${earned ? "#f8f2e4" : "#172b22"}" opacity="0.8"/>
  </svg>`;
}

const BADGE_DEFS = [
  { id: "boulder", name: "Boulder", color: "#9bb5a5", need: (s) => s.closedBeads >= 5 || s.caught.length >= 2 },
  { id: "cascade", name: "Cascade", color: "#2cc8ff", need: (s) => s.doneGoals >= 1 },
  { id: "thunder", name: "Thunder", color: "#ffc845", need: (s) => s.trainerLv >= 5 },
  { id: "rainbow", name: "Rainbow", color: "#4ce68a", need: (s) => s.caught.length >= 4 },
  { id: "soul", name: "Soul", color: "#f472b6", need: (s) => s.caught.length >= 7 },
  { id: "marsh", name: "Marsh", color: "#c084fc", need: (s) => s.encounters >= 3 },
  { id: "volcano", name: "Volcano", color: "#ff7438", need: (s) => s.closedBeads >= 15 },
  { id: "earth", name: "Earth", color: "#f0c75e", need: (s) => s.caught.length >= 12 },
];

function loadSave() {
  const def = {
    caught: [1, 4, 7],
    shiny: [],
    leadId: 1,
    encounters: 0,
    grass: [{ id: 10, level: 12, shiny: false }],
    bag: { poke: 5, great: 2, ultra: 1 },
    seenClosedKeys: [],
  };
  try {
    const raw = JSON.parse(localStorage.getItem(SAVE_KEY) || "null");
    if (!raw || typeof raw !== "object") return def;
    return {
      caught: Array.isArray(raw.caught) && raw.caught.length ? raw.caught : def.caught,
      shiny: Array.isArray(raw.shiny) ? raw.shiny : [],
      leadId: Number(raw.leadId) || 1,
      encounters: Number(raw.encounters) || 0,
      grass: Array.isArray(raw.grass) ? raw.grass : def.grass,
      bag: { poke: raw.bag?.poke ?? 5, great: raw.bag?.great ?? 2, ultra: raw.bag?.ultra ?? 1 },
      seenClosedKeys: Array.isArray(raw.seenClosedKeys) ? raw.seenClosedKeys : [],
    };
  } catch {
    return def;
  }
}

function saveState(save) {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify({
      ...save,
      seenClosedKeys: save.seenClosedKeys.slice(-80),
    }));
  } catch {}
}

function partnerSpeciesFor({ profile, provider, model, kind }) {
  if (kind === "assistant") return 12; // Nyxfox
  const p = `${provider ?? ""} ${model ?? ""}`.toLowerCase();
  if (/claude|anthropic/.test(p)) return 1; // Ignikin -> Pyrodrake
  if (/codex|openai|gpt/.test(p)) return 16; // Ironbot
  if (/opencode/.test(p)) return 4; // Aquatot -> Hydrotank
  if (/gemini|antigravity|google/.test(p)) return 10; // Sparky -> Voltchu
  if (profile === "researcher") return 7; // Leafsprout
  if (profile === "reviewer") return 14; // Spectrawisp
  return 15; // Dozebear
}

function evolveForLevel(baseId, level) {
  let sp = BY_ID.get(baseId) ?? DEX[0];
  while (sp.to && sp.evolvesAt && level >= sp.evolvesAt) {
    sp = BY_ID.get(sp.to) ?? sp;
  }
  return sp;
}

export function createPokedexController({
  container,
  onFocusGoal,
  onFocusChat,
  onToggleVisible,
  onHeightChange,
}) {
  let active = false;
  let collapsed = localStorage.getItem("pralite.office.collapsed") === "1";
  let hardMode = false;
  let built = false;
  let deckEl = null;
  let resizerEl = null;
  let dlgEl = null;
  let dlgMode = "trainer"; // "trainer" | "dex" | "encounter"
  let dexFilter = "all"; // "all" | "caught"
  let dexQuery = "";
  let battleMsg = "";
  let save = loadSave();
  let lastInput = { state: null, channels: null, selectedGoalId: "", currentPage: "goal" };

  function getStageContainer() {
    return container?.closest?.(".office-stage") ?? container;
  }

  function syncProgressWithState() {
    const goals = lastInput.state?.goals ?? [];
    const beads = lastInput.state?.beads ?? [];
    let closedBeads = 0;
    let changed = false;

    for (const b of beads) {
      if (b.status === "closed") {
        closedBeads++;
        if (!save.seenClosedKeys.includes(`b:${b.id}`)) {
          save.seenClosedKeys.push(`b:${b.id}`);
          changed = true;
          if (save.grass.length < 5) {
            const uncaught = DEX.filter((d) => !save.caught.includes(d.id));
            const pool = uncaught.length ? uncaught : DEX;
            const pick = pool[(closedBeads * 7 + goals.length * 3) % pool.length];
            if (!save.grass.some((g) => g.id === pick.id)) {
              save.grass.push({ id: pick.id, level: 8 + (closedBeads % 28), shiny: (closedBeads % 11) === 0 });
            }
          }
          if (closedBeads % 3 === 0) save.bag.great++;
        }
      }
    }

    const doneGoals = goals.filter((g) => g.status === "done").length;
    for (const g of goals) {
      if (g.status === "done" && !save.seenClosedKeys.includes(`g:${g.id}`)) {
        save.seenClosedKeys.push(`g:${g.id}`);
        save.bag.ultra++;
        changed = true;
      }
    }
    if (changed) saveState(save);

    const totalXp = Math.round(
      goals.reduce((s, g) => s + (g.used_tokens || 0) / 160, 0) + closedBeads * 35 + doneGoals * 90 + save.caught.length * 40,
    );
    const trainerLv = Math.max(1, Math.floor(Math.sqrt(totalXp / 20)) + 1);
    return { closedBeads, doneGoals, totalXp, trainerLv };
  }

  function derivePartners() {
    const goals = lastInput.state?.goals ?? [];
    const runs = lastInput.state?.runs ?? [];
    const beads = lastInput.state?.beads ?? [];
    const kidsByEpic = new Map();
    for (const b of beads) {
      const pid = b.parent_id || b.dependencies?.find((d) => d.type === "parent-child")?.depends_on_id;
      if (!pid) continue;
      if (!kidsByEpic.has(pid)) kidsByEpic.set(pid, []);
      kidsByEpic.get(pid).push(b);
    }

    const partners = goals.map((g) => {
      const gRuns = runs.filter((r) => r.goal_id === g.id);
      const activeRun = gRuns.find((r) => r.status === "running");
      const lastRun = activeRun ?? gRuns[0];
      const status =
        g.status === "done" ? "done"
        : ["needs_review", "failed", "budget_exhausted"].includes(g.status) ? "blocked"
        : (g.status === "active" && (g.running || activeRun)) ? "working"
        : "idle";
      const xp = Math.round((g.used_tokens || 0) / 140) + (g.progress?.closed ?? 0) * 35;
      const lv = Math.min(100, Math.max(5, Math.floor(Math.sqrt(xp / 4)) + 5));
      const baseId = partnerSpeciesFor({ profile: g.profile, provider: lastRun?.provider, model: g.model, kind: "goal" });
      const sp = evolveForLevel(baseId, lv);
      const shiny = g.status === "done" || save.shiny.includes(sp.id);
      const epKids = kidsByEpic.get(g.epic_id) ?? [];
      const activeBalls = Math.min(6, epKids.filter((k) => k.status === "in_progress" || k.status === "blocked").length);
      const barPct = Math.min(100, Math.max(12, g.progress?.total ? Math.round(((g.progress.closed || 0) / g.progress.total) * 100) : (lv % 10) * 10 + 20));
      return {
        addr: `goal:${g.id}`,
        goalId: g.id,
        title: g.title,
        status,
        lv,
        species: sp,
        shiny,
        activeBalls,
        barPct,
        focused: lastInput.currentPage === "goal" && g.id === lastInput.selectedGoalId,
      };
    });

    if (lastInput.channels?.assistant?.alive) {
      const ses = (lastInput.channels?.sessions ?? [])[0];
      const fresh = ses?.last_at && Date.now() - ses.last_at < 25_000;
      const lv = Math.min(100, 12 + (ses?.messages ?? 1));
      const sp = evolveForLevel(12, lv);
      partners.push({
        addr: "assistant:main",
        goalId: "",
        title: "Asisten Pralite",
        status: fresh ? "working" : "idle",
        lv,
        species: sp,
        shiny: false,
        activeBalls: 0,
        barPct: 68,
        focused: lastInput.currentPage === "chat",
      });
    }

    if (!partners.length) {
      const leadSp = BY_ID.get(save.leadId) ?? DEX[0];
      partners.push({
        addr: "starter:lead",
        goalId: "",
        title: lastInput.state?.workspace?.split("/").pop() || "kanto-lab",
        status: "idle",
        lv: 10,
        species: leadSp,
        shiny: save.shiny.includes(leadSp.id),
        activeBalls: 0,
        barPct: 45,
        focused: false,
      });
    }
    return partners;
  }

  function scanGrass() {
    if (save.grass.length >= 5) return;
    const pool = DEX.filter((d) => !save.grass.some((g) => g.id === d.id));
    const list = pool.length ? pool : DEX;
    const pick = list[Math.floor(Math.random() * list.length)];
    save.grass.push({
      id: pick.id,
      level: 6 + Math.floor(Math.random() * 34),
      shiny: Math.random() < 0.14,
    });
    saveState(save);
    render();
  }

  function throwBall(kind) {
    const target = save.grass[0];
    if (!target) return;
    if ((save.bag[kind] ?? 0) <= 0) {
      battleMsg = `Kehabisan ${kind.toUpperCase()} BALL!`;
      renderModal();
      return;
    }
    save.bag[kind]--;
    save.encounters++;
    const odds = kind === "ultra" ? 1 : kind === "great" ? 0.79 : 0.56;
    const caught = Math.random() <= odds;
    if (caught) {
      if (!save.caught.includes(target.id)) save.caught.push(target.id);
      if (target.shiny && !save.shiny.includes(target.id)) save.shiny.push(target.id);
      const sp = BY_ID.get(target.id) ?? DEX[0];
      battleMsg = `GOTCHA! ${sp.name} (#${String(sp.id).padStart(3, "0")}) berhasil ditangkap!`;
      save.grass.shift();
      saveState(save);
      render();
      renderModal();
    } else {
      battleMsg = `Oh no! Hampir tertangkap — lempar lagi!`;
      saveState(save);
      renderModal();
    }
  }

  function ensureDialog() {
    if (dlgEl?.isConnected) return;
    dlgEl = document.createElement("dialog");
    dlgEl.className = "pdx-dlg";
    document.body.appendChild(dlgEl);
    dlgEl.addEventListener("click", (ev) => {
      if (ev.target === dlgEl) {
        dlgEl.close();
        return;
      }
      const tabBtn = ev.target.closest("[data-pdx-tab]");
      if (tabBtn) {
        dlgMode = tabBtn.dataset.pdxTab;
        renderModal();
        return;
      }
      const filterBtn = ev.target.closest("[data-pdx-filter]");
      if (filterBtn) {
        dexFilter = filterBtn.dataset.pdxFilter;
        renderModal();
        return;
      }
      const throwBtn = ev.target.closest("[data-pdx-throw]");
      if (throwBtn) {
        throwBall(throwBtn.dataset.pdxThrow);
        return;
      }
      const leadBtn = ev.target.closest("[data-pdx-lead]");
      if (leadBtn) {
        save.leadId = Number(leadBtn.dataset.pdxLead);
        saveState(save);
        render();
        renderModal();
        return;
      }
      if (ev.target.closest("[data-pdx-close]")) dlgEl.close();
    });
    dlgEl.addEventListener("input", (ev) => {
      if (ev.target.matches("[data-pdx-search]")) {
        dexQuery = ev.target.value;
        renderModal();
      }
    });
  }

  function openModal(mode) {
    ensureDialog();
    dlgMode = mode;
    battleMsg = "";
    if (!dlgEl.open) dlgEl.showModal();
    renderModal();
  }

  function renderModal() {
    if (!dlgEl?.open) return;
    const stats = syncProgressWithState();
    const stateSummary = {
      ...stats,
      caught: save.caught,
      encounters: save.encounters,
    };
    const headHtml = `<div class="pdx-dlg-hd">
      ${pokeballSvg("poke", 18)}
      <h2>${dlgMode === "dex" ? "KANTO POKÉDEX" : dlgMode === "encounter" ? "WILD ENCOUNTER" : "TRAINER CARD"}</h2>
      <div class="pdx-dlg-tabs">
        <button type="button" data-pdx-tab="trainer" class="${dlgMode === "trainer" ? "on" : ""}">Trainer Card</button>
        <button type="button" data-pdx-tab="dex" class="${dlgMode === "dex" ? "on" : ""}">Kanto Dex (${save.caught.length}/${DEX.length})</button>
        <button type="button" data-pdx-tab="encounter" class="${dlgMode === "encounter" ? "on" : ""}">Tall Grass (${save.grass.length})</button>
        <button type="button" data-pdx-close="1">✕</button>
      </div>
    </div>`;

    let bodyHtml = "";
    if (dlgMode === "trainer") {
      bodyHtml = `
        <div class="pdx-stat-grid">
          <div class="pdx-stat-tile"><div class="l">TRAINER LV</div><div class="v">${stats.trainerLv}</div></div>
          <div class="pdx-stat-tile"><div class="l">CAUGHT</div><div class="v">${save.caught.length}/${DEX.length}</div></div>
          <div class="pdx-stat-tile"><div class="l">TASKS CLOSED</div><div class="v">${stats.closedBeads}</div></div>
          <div class="pdx-stat-tile"><div class="l">ENCOUNTERS</div><div class="v">${save.encounters}</div></div>
        </div>
        <div style="font-size:11px;color:#9bb5a5;margin-bottom:6px;">KANTO BADGES</div>
        <div class="pdx-badges-row">
          ${BADGE_DEFS.map((b) => {
            const ok = b.need(stateSummary);
            return `<div class="pdx-badge-item ${ok ? "earned" : ""}">${badgeSvg(b.color, ok)}<span>${esc(b.name)}</span></div>`;
          }).join("")}
        </div>
        <div style="font-size:11px;color:#9bb5a5;margin-bottom:6px;">BAG & LEAD PARTNER (KLIK UNTUK GANTI LEAD)</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
          <span class="pdx-stat-tile" style="padding:4px 10px;font-size:11px;">Poké Ball ×${save.bag.poke}</span>
          <span class="pdx-stat-tile" style="padding:4px 10px;font-size:11px;color:#2cc8ff;">Great Ball ×${save.bag.great}</span>
          <span class="pdx-stat-tile" style="padding:4px 10px;font-size:11px;color:#ffc845;">Ultra Ball ×${save.bag.ultra}</span>
        </div>
        <div class="pdx-dex-grid">
          ${save.caught.map((id) => {
            const sp = BY_ID.get(id) ?? DEX[0];
            const isLead = save.leadId === id;
            return `<button type="button" data-pdx-lead="${id}" class="pdx-dex-cell caught${save.shiny.includes(id) ? " shiny" : ""}" style="cursor:pointer;">
              ${spriteSvg(id, 34, { shiny: save.shiny.includes(id) })}
              <b>${esc(sp.name)}</b>
              <span style="font-size:9px;">${isLead ? "★ LEAD" : "Klik → Lead"}</span>
            </button>`;
          }).join("")}
        </div>`;
    } else if (dlgMode === "dex") {
      const q = dexQuery.trim().toLowerCase();
      const filtered = DEX.filter((d) => {
        if (dexFilter === "caught" && !save.caught.includes(d.id)) return false;
        if (q && !d.name.toLowerCase().includes(q) && !String(d.id).includes(q)) return false;
        return true;
      });
      bodyHtml = `
        <div style="display:flex;gap:8px;margin-bottom:10px;">
          <input data-pdx-search="1" value="${esc(dexQuery)}" placeholder="Cari spesies atau nomor..." style="flex:1;background:#13221c;color:#f8f2e4;border:1px solid #2b4d3e;padding:5px 10px;"/>
          <button type="button" data-pdx-filter="all" class="pdx-key-btn ${dexFilter === "all" ? "accent" : ""}">Semua (${DEX.length})</button>
          <button type="button" data-pdx-filter="caught" class="pdx-key-btn ${dexFilter === "caught" ? "accent" : ""}">Tertangkap (${save.caught.length})</button>
        </div>
        <div class="pdx-dex-grid">
          ${filtered.map((d) => {
            const isCaught = save.caught.includes(d.id);
            const isShiny = save.shiny.includes(d.id);
            return `<div class="pdx-dex-cell ${isCaught ? "caught" : ""} ${isShiny ? "shiny" : ""}">
              <div style="font-size:9px;width:100%;display:flex;justify-content:space-between;">
                <span>#${String(d.id).padStart(3, "0")}</span>
                <span>${isShiny ? "✦ SHINY" : isCaught ? "✓" : ""}</span>
              </div>
              <div style="${isCaught ? "" : "filter:brightness(0.28) grayscale(1);"}">${spriteSvg(d.id, 38, { shiny: isShiny })}</div>
              <b>${esc(d.name)}</b>
              <span style="font-size:9px;opacity:.75;">${esc(d.type)}</span>
            </div>`;
          }).join("")}
        </div>`;
    } else {
      const target = save.grass[0];
      const leadSp = BY_ID.get(save.leadId) ?? DEX[0];
      if (!target) {
        bodyHtml = `<div class="pdx-arena" style="align-items:center;justify-content:center;gap:10px;text-align:center;">
          <div style="font-size:14px;font-weight:700;">Rumput tinggi sedang sepi!</div>
          <div style="font-size:12px;">Selesaikan bead/goal untuk memancing makhluk liar baru, atau scan rumput sekarang.</div>
          <button type="button" class="pdx-key-btn accent" onclick="this.closest('dialog').querySelector('[data-pdx-tab=dex]').click()">Buka Kanto Dex</button>
        </div>`;
      } else {
        const wildSp = BY_ID.get(target.id) ?? DEX[0];
        bodyHtml = `<div class="pdx-battle">
          <div class="pdx-arena">
            <div class="pdx-arena-top">
              <div class="pdx-arena-box">
                <div style="font-size:12px;font-weight:700;">WILD ${esc(wildSp.name.toUpperCase())} ${target.shiny ? "✦" : ""}</div>
                <div style="font-size:10px;color:#29483b;">#${String(wildSp.id).padStart(3, "0")} · ${esc(wildSp.type)} · LV${target.level}</div>
              </div>
              <div style="padding:6px;background:rgba(141,166,112,0.45);border-radius:50%;">${spriteSvg(wildSp.id, 64, { shiny: target.shiny, cls: "is-working" })}</div>
            </div>
            <div class="pdx-arena-bot">
              <div style="padding:6px;background:rgba(141,166,112,0.45);border-radius:50%;">${spriteSvg(leadSp.id, 52, { shiny: save.shiny.includes(leadSp.id) })}</div>
              <div class="pdx-arena-box">
                <div style="font-size:11px;font-weight:700;">LEAD · ${esc(leadSp.name.toUpperCase())}</div>
                <div style="font-size:10px;color:#29483b;">LV${stats.trainerLv} · Sisa Rumput: ${save.grass.length}/5</div>
              </div>
            </div>
            <div class="pdx-arena-msg">${esc(battleMsg || `Seekor ${wildSp.name} liar muncul! Lempar bola untuk menangkapnya.`)}</div>
          </div>
          <div class="pdx-ball-belt">
            <div style="font-size:10px;color:#9bb5a5;">BALL BELT / LEMPAR BOLA</div>
            <button type="button" class="pdx-throw-btn" data-pdx-throw="poke" ${save.bag.poke <= 0 ? "disabled" : ""}>
              <span style="display:flex;align-items:center;gap:6px;">${pokeballSvg("poke", 16)} POKÉ BALL ×${save.bag.poke}</span><span>56%</span>
            </button>
            <button type="button" class="pdx-throw-btn" data-pdx-throw="great" ${save.bag.great <= 0 ? "disabled" : ""}>
              <span style="display:flex;align-items:center;gap:6px;">${pokeballSvg("great", 16)} GREAT BALL ×${save.bag.great}</span><span>79%</span>
            </button>
            <button type="button" class="pdx-throw-btn" data-pdx-throw="ultra" ${save.bag.ultra <= 0 ? "disabled" : ""}>
              <span style="display:flex;align-items:center;gap:6px;">${pokeballSvg("ultra", 16)} ULTRA BALL ×${save.bag.ultra}</span><span>100%</span>
            </button>
          </div>
        </div>`;
      }
    }

    dlgEl.innerHTML = `${headHtml}<div class="pdx-dlg-body">${bodyHtml}</div>`;
  }

  function ensureDom() {
    if (built && deckEl?.isConnected) return;
    built = true;
    container.innerHTML = `<div class="pdx-deck">
      <div class="pdx-sensor"></div>
      <div class="pdx-hinge" aria-hidden="true"></div>
      <div class="pdx-screen-wrap"><div class="pdx-screen"></div></div>
      <div class="pdx-grass-bay"></div>
      <div class="of-resizer" role="separator" title="Geser untuk ubah tinggi dek Pokédex · klik ganda untuk reset"></div>
    </div>`;
    deckEl = container.querySelector(".pdx-deck");
    resizerEl = container.querySelector(".of-resizer");

    const stageEl = getStageContainer();
    const savedH = Number(localStorage.getItem("pralite.pokedex.height"));
    if (savedH >= 112 && savedH <= 320) stageEl.style.setProperty("--pdx-h", `${savedH}px`);

    resizerEl.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      resizerEl.classList.add("is-dragging");
      const startY = ev.clientY;
      const startH = stageEl.getBoundingClientRect().height;
      const onMove = (me) => {
        const nextH = Math.round(Math.max(112, Math.min(320, startH + (me.clientY - startY))));
        stageEl.style.setProperty("--pdx-h", `${nextH}px`);
        localStorage.setItem("pralite.pokedex.height", String(nextH));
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
      stageEl.style.removeProperty("--pdx-h");
      localStorage.removeItem("pralite.pokedex.height");
    });

    deckEl.addEventListener("click", (ev) => {
      const act = ev.target.closest("[data-pdx-act]")?.dataset.pdxAct;
      if (act === "hide") { onToggleVisible?.(false); return; }
      if (act === "trainer") { openModal("trainer"); return; }
      if (act === "dex") { openModal("dex"); return; }
      if (act === "catch") { openModal("encounter"); return; }
      if (act === "scan") { scanGrass(); return; }

      const card = ev.target.closest("[data-pdx-addr]");
      if (!card) return;
      const addr = card.dataset.pdxAddr;
      if (addr === "assistant:main") onFocusChat?.();
      else if (addr.startsWith("goal:")) onFocusGoal?.(addr.slice(5));
    });
  }

  function render() {
    if (!active || collapsed || !deckEl) return;
    const stats = syncProgressWithState();
    const partners = derivePartners();
    const hasWorking = partners.some((p) => p.status === "working");
    const hasBlocked = partners.some((p) => p.status === "blocked");
    const hasDone = partners.some((p) => p.status === "done");

    const sensorEl = deckEl.querySelector(".pdx-sensor");
    const statusText = hasBlocked ? "ALERT" : hasWorking ? "ACTIVE" : "READY";
    const statusCls = hasBlocked ? "alert" : hasWorking ? "busy" : "";
    sensorEl.innerHTML = `
      <div class="pdx-lens-row">
        <div class="pdx-lens${hasWorking ? " is-busy" : ""}" title="Kanto MK-I Scanner Lens"></div>
        <div class="pdx-leds">
          <div class="pdx-led-dots">
            <span class="pdx-led r${hasBlocked ? " on" : ""}" title="Needs You"></span>
            <span class="pdx-led y${hasWorking ? " on" : ""}" title="Working"></span>
            <span class="pdx-led g${hasDone || !hasBlocked ? " on" : ""}" title="Online"></span>
            <span class="pdx-mki-pill">MK-I</span>
            <span class="pdx-state-pill ${statusCls}">${statusText}</span>
          </div>
          <div class="pdx-brand-title">POKÉDEX</div>
          <div class="pdx-brand-sub">KANTO AGENT CONTROL</div>
        </div>
      </div>
      <div class="pdx-trainer-bar">
        <button type="button" class="pdx-key-btn accent" data-pdx-act="trainer" title="Buka Trainer Card, Lencana & Party">TR ${stats.trainerLv}</button>
        <button type="button" class="pdx-key-btn" data-pdx-act="dex" title="Buka Kanto Agent Dex">DEX ${save.caught.length}/${DEX.length}</button>
        <button type="button" class="pdx-key-btn" data-pdx-act="hide" title="Sembunyikan Pokédex (Ctrl+Shift+I)">HIDE</button>
      </div>`;

    const dexPct = Math.round((save.caught.length / DEX.length) * 100);
    const leadSp = BY_ID.get(save.leadId) ?? DEX[0];
    const screenEl = deckEl.querySelector(".pdx-screen");
    screenEl.innerHTML = `
      <div class="pdx-screen-hdr">
        <span><b>KANTO AGENTS</b> · ${partners.length}</span>
        <span class="pdx-dex-meter" title="Kanto Dex Progress ${dexPct}%"><i style="width:${dexPct}%"></i></span>
        ${hardMode && hasBlocked ? `<span style="color:#ff4757;font-weight:700;">● HARD MODE</span>` : ""}
        <button type="button" class="pdx-dex-pill" data-pdx-act="dex">Caught ${save.caught.length}/${DEX.length} ›</button>
      </div>
      <div class="pdx-cards">
        ${partners.map((p) => {
          const stLabel = p.status === "working" ? "BUSY" : p.status === "blocked" ? "NEEDS YOU" : p.status === "done" ? "✦ DONE" : "IDLE";
          const spriteCls = p.status === "working" ? "is-working" : p.status === "blocked" ? "is-blocked" : "";
          const cardCls = `${p.focused ? "is-focused" : ""} is-${p.status}`;
          return `<div class="pdx-lcd-card ${cardCls}" data-pdx-addr="${esc(p.addr)}" title="${esc(p.title)} · ${esc(p.species.name)} Lv${p.lv}">
            ${pokeballSvg("poke", 36, "pdx-wm")}
            <div class="pdx-lcd-top">
              <span class="pdx-badge-status ${p.status}">${stLabel}</span>
              ${p.activeBalls > 0 ? `<span class="pdx-subballs">${Array.from({ length: p.activeBalls }, () => '<i class="pdx-ball-dot"></i>').join("")}</span>` : `<span style="font-size:9px;font-weight:700;">Lv${p.lv}</span>`}
            </div>
            <div class="pdx-lcd-main">
              ${spriteSvg(p.species.id, 30, { shiny: p.shiny, cls: spriteCls })}
              <div class="pdx-lcd-info">
                <div class="pdx-lcd-name">${esc(p.title)}</div>
                <div class="pdx-lcd-species">${esc(p.species.name)}${p.shiny ? " ✦" : ""}</div>
              </div>
            </div>
            <div class="pdx-lcd-foot">
              <div class="pdx-xp-row"><span>${esc(p.species.type)}</span><span>${p.barPct}%</span></div>
              <div class="pdx-xp-track"><div class="pdx-xp-fill" style="width:${p.barPct}%;"></div></div>
            </div>
          </div>`;
        }).join("")}
        ${partners.length <= 3 ? `<div class="pdx-lead-pill" data-pdx-act="trainer" title="Buka Trainer Card, Bag & Pilih Lead">
          ${spriteSvg(leadSp.id, 32, { shiny: save.shiny.includes(leadSp.id) })}
          <div class="pdx-lead-meta">
            <b>★ LEAD · ${esc(leadSp.name)}</b>
            <span>TR ${stats.trainerLv} · ${stats.closedBeads} tasks</span>
            <span>Bag: ${save.bag.poke}P · ${save.bag.great}G · ${save.bag.ultra}U</span>
          </div>
        </div>` : ""}
      </div>`;

    const grassEl = deckEl.querySelector(".pdx-grass-bay");
    const wild = save.grass[0];
    const wildSp = wild ? (BY_ID.get(wild.id) ?? DEX[0]) : null;
    grassEl.innerHTML = `
      <div class="pdx-grass-hdr">
        <span>TALL GRASS</span>
        <span>${save.grass.length}/5</span>
      </div>
      <div class="pdx-grass-stage">
        ${wildSp
          ? `${spriteSvg(wildSp.id, 30, { shiny: wild.shiny, cls: "is-working" })}<div class="pdx-grass-meta"><b>WILD ${esc(wildSp.name.toUpperCase())}</b><div>Lv${wild.level} · Menunggu</div></div>`
          : `<div class="pdx-grass-meta" style="text-align:center;">Rumput kosong · Scan untuk mencari</div>`}
      </div>
      <div class="pdx-grass-actions">
        <button type="button" class="pdx-soft-cta" data-pdx-act="catch">${wildSp ? "CATCH!" : "ARENA"}</button>
        <button type="button" class="pdx-key-btn" data-pdx-act="scan" ${save.grass.length >= 5 ? "disabled" : ""}>SCAN</button>
      </div>`;
  }

  return {
    setConfig({ enabled, isCollapsed, hardMode: isHard }) {
      hardMode = Boolean(isHard);
      collapsed = Boolean(isCollapsed);
      active = Boolean(enabled);
      const shown = active && !collapsed;
      container.classList.toggle("hidden", !shown);
      if (shown) {
        ensureDom();
        requestAnimationFrame(() => render());
      } else if (dlgEl?.open) {
        dlgEl.close();
      }
    },
    update(nextData) {
      lastInput = { ...lastInput, ...nextData };
      if (active && !collapsed) render();
      if (dlgEl?.open) renderModal();
    },
    isShown: () => active && !collapsed,
    isEnabled: () => active,
    destroy() {
      dlgEl?.remove();
    },
  };
}
