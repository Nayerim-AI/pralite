// Pralite × Code Garden: the dashboard side of the "code-garden" layout.
//
// Three mods, each optional:
//   garden-sky     pixel sky header over the sidebar (follows the hour) with little garden scenes,
//                  plus a strip of grass along the bottom of the sidebar
//   garden-plants  the session list as a garden: one potted plant per goal, its mood follows the goal
//   garden-bed     a garden bed in the status bar: one sprout per goal, plus a tally
//
// Sprites, sky and scenes are Code Garden's own files (plant.js, sky.js, scenes.js), run through a
// small DOM stand-in for Herdr's builder API (gpui-kit.js). Everything here re-renders only what
// changed, so the sway/bob animations keep running smoothly across live updates.

import { mount, playTransitions } from "./gpui-kit.js";
import { ALL_SPECIES, GROWTH_NAMES, plantMood, plantOf, plantPicker, plantWidth, roleOf, wateringCan } from "./plant.js";
import { shared, setShared } from "./herdr.js";
import { SCENES, STRIP_H, drawScene, sceneLength } from "./scenes.js";
import { grass, skyLayer, skyNow } from "./sky.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// ---------- goal → plant ----------

const BLOCKED = new Set(["waiting", "needs_review", "failed", "budget_exhausted"]);
const BLOOM_FOR = 10 * 60_000; // a finished goal stays in bloom this long, then rests
const SNOOZE_AFTER = 2 * 60_000;
const BEE_AFTER = 5 * 60_000;

const since = (iso) => {
  const t = Date.parse(iso ?? "");
  return Number.isFinite(t) ? Math.max(0, Date.now() - t) : 0;
};

/** Herdr-style status for a goal: working · blocked · done · idle. */
function statusOf(gl) {
  if (gl.running) return "working";
  if (BLOCKED.has(gl.status)) return "blocked";
  if (gl.status === "done") return "done";
  return "idle";
}

/** Plant mood id (plant.js MOODS) for a goal. */
function moodOf(gl) {
  const st = statusOf(gl);
  const waited = since(gl.updated_at);
  if (st === "working") return "stab";
  if (st === "blocked") return waited < 60_000 ? "angry" : "scowl";
  if (st === "done") return waited < BLOOM_FOR ? "happy" : "content";
  if (gl.status === "active" && waited >= BEE_AFTER) return "urge"; // active but nothing running: wake it
  if (waited >= SNOOZE_AFTER) return "snooze";
  return "content";
}

/** Growth stage 0–3 from how much of the goal's work is done. */
function growthOf(gl) {
  if (gl.status === "done") return 3;
  const p = gl.progress ?? {};
  if (!p.total) return 0;
  const r = (p.closed ?? 0) / p.total;
  return r >= 0.85 ? 3 : r >= 0.5 ? 2 : r > 0 ? 1 : 0;
}

function hash(s) {
  let h = 2166136261;
  for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

/** The species picked for this goal, else its provider's own (Claude → sunflower …), else one from its id. */
function speciesOf(gl) {
  const picked = (shared("garden.plants") ?? {})[gl.id];
  if (picked && ALL_SPECIES.some((s) => s.id === picked)) return picked;
  const own = plantOf(gl.model ?? "").species;
  if (own !== "sprout") return own;
  return ALL_SPECIES[hash(gl.id) % ALL_SPECIES.length].id;
}

function choosePlant(goalId, species) {
  const all = { ...(shared("garden.plants") ?? {}) };
  if (species) all[goalId] = species;
  else delete all[goalId];
  setShared("garden.plants", all);
}

const GROUPS = [
  { id: "blocked", label: "Butuh kamu", color: "var(--garden-blocked)" },
  { id: "working", label: "Tumbuh", color: "var(--garden-working)" },
  { id: "done", label: "Mekar", color: "var(--garden-done)" },
  { id: "idle", label: "Istirahat", color: "var(--dim)" },
];
const MOOD_LABEL = { stab: "tumbuh", angry: "haus", scowl: "haus sekali", happy: "mekar", content: "istirahat", snooze: "tidur", urge: "dibangunkan lebah" };
const GROWTH_ID = ["Benih", "Bertunas", "Berdaun", "Dewasa"];

function groupOf(gl) {
  const st = statusOf(gl);
  if (st === "done" && since(gl.updated_at) >= BLOOM_FOR) return "idle";
  return st;
}

function ago(ms) {
  const m = Math.floor(ms / 60_000);
  if (m < 1) return "baru";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h}j` : `${Math.floor(h / 24)}h`;
}

// ---------- theme bridge for plantPicker ----------

function themeFromCss() {
  const cs = getComputedStyle(document.documentElement);
  const v = (n, d) => cs.getPropertyValue(n).trim() || d;
  return {
    accent: v("--accent", "#8fcf6a"),
    selected: v("--selected", "#ffffff17"),
    hover: v("--hover", "#ffffff0e"),
    popover: v("--popover", "#1d2a22"),
    foreground: v("--text", "#e6ecd9"),
    muted: v("--muted", "#b3c2ab"),
    dim: v("--dim", "#7d8f7f"),
  };
}

// ---------- the controller ----------

export function createGarden({ onChange } = {}) {
  const st = {
    on: { sky: false, plants: false, bed: false },
    sky: null, // { el, kind, strip, stripW, scene, play, timers }
    grassEl: null,
    rows: new Map(), // goalId → { li, sig, plantSig, plantHost, ... }
    order: "",
    bedSig: "",
    picker: null,
  };

  // ----- sky header -----
  function buildSky(side) {
    const el = document.createElement("div");
    el.className = "garden-sky";
    el.innerHTML = `<div class="garden-sky-bg"></div>
      <div class="garden-sky-row">
        <div class="garden-sky-plant"></div>
        <div class="garden-sky-txt">
          <div class="garden-sky-title">Code Garden</div>
          <div class="garden-scene" title="klik untuk adegan kebun" style="height:${STRIP_H}px"></div>
        </div>
      </div>`;
    side.prepend(el);
    const sky = { el, kind: null, strip: el.querySelector(".garden-scene"), scene: null, play: 0, queue: [], timers: new Set() };
    sky.strip.addEventListener("click", (ev) => { ev.stopPropagation(); startScene(sky); });
    st.sky = sky;
    paintSky(true);
    later(sky, 6000, () => startScene(sky));
    sky.hourly = setInterval(() => paintSky(false), 60_000);
  }

  function paintSky(force) {
    const sky = st.sky;
    if (!sky) return;
    const kind = skyNow();
    if (!force && kind === sky.kind) return;
    sky.kind = kind;
    sky.el.dataset.sky = kind;
    const bg = sky.el.querySelector(".garden-sky-bg");
    bg.replaceChildren(mount(skyLayer(kind)));
    const host = sky.el.querySelector(".garden-sky-plant");
    host.style.width = `${plantWidth(36)}px`;
    host.replaceChildren(mount(plantMood(kind === "night" ? "snooze" : "content", 36, { species: "sprout" })));
  }

  function later(sky, ms, fn) {
    const t = setTimeout(() => { sky.timers.delete(t); fn(); }, ms);
    sky.timers.add(t);
  }

  function pickScene(sky) {
    if (!sky.queue.length) sky.queue = SCENES.map((_, i) => i).sort(() => Math.random() - 0.5);
    return SCENES[sky.queue.pop()];
  }

  // start → go → out → gone, then the next one in 2–4 minutes (as Code Garden's header does).
  function startScene(sky) {
    for (const t of sky.timers) clearTimeout(t);
    sky.timers.clear();
    const play = ++sky.play;
    const scene = pickScene(sky);
    const width = Math.max(40, Math.min(420, sky.strip.clientWidth || 150));
    sky.strip.title = scene.name;
    const startIds = new Map();
    mount(drawScene(scene, "start", width, play), startIds);
    const goIds = new Map();
    const goEl = mount(drawScene(scene, "go", width, play), goIds);
    sky.strip.replaceChildren(goEl);
    playTransitions(startIds, goIds);
    const len = sceneLength(scene);
    later(sky, len, () => {
      if (play !== sky.play) return;
      const outIds = new Map();
      const outEl = mount(drawScene(scene, "out", width, play), outIds);
      sky.strip.replaceChildren(outEl);
      playTransitions(goIds, outIds);
    });
    later(sky, len + 800, () => {
      if (play !== sky.play) return;
      sky.strip.replaceChildren();
      sky.strip.title = "klik untuk adegan kebun";
      later(sky, 120_000 + Math.random() * 120_000, () => startScene(sky));
    });
  }

  function dropSky() {
    if (!st.sky) return;
    for (const t of st.sky.timers) clearTimeout(t);
    clearInterval(st.sky.hourly);
    st.sky.el.remove();
    st.sky = null;
    st.grassEl?.remove();
    st.grassEl = null;
  }

  function ensureGrass(side) {
    if (st.grassEl?.isConnected) return;
    const el = document.createElement("div");
    el.className = "garden-grass";
    el.appendChild(mount(grass()));
    side.appendChild(el);
    st.grassEl = el;
  }

  // ----- session list as a garden -----
  function plantHtmlRow(gl, selId, label) {
    const status = statusOf(gl);
    const mood = moodOf(gl);
    const growth = growthOf(gl);
    const species = speciesOf(gl);
    const thirsty = status === "blocked";
    const sub = `${esc(label[gl.status] ?? gl.status)} · ${GROWTH_ID[growth]}${thirsty ? "" : ` · ${roleOf(species)}`}`;
    return {
      sig: `${gl.title}|${gl.status}|${gl.id === selId}|${sub}|${thirsty}`,
      plantSig: `${species}|${mood}|${growth}`,
      html: `<button data-goal="${gl.id}" aria-current="${gl.id === selId}" title="${esc(gl.title)} · ${esc(label[gl.status] ?? gl.status)} · ${MOOD_LABEL[mood]}">
        <span class="garden-pot" data-garden-pick="${gl.id}" title="ganti tanaman · ${roleOf(species)} · ${GROWTH_ID[growth]}"></span>
        <span class="garden-txt"><span class="t">${esc(gl.title)}</span><span class="s">${sub}</span></span>
        ${thirsty ? `<span class="garden-water" title="butuh kamu — siram"></span>` : `<span class="garden-ago">${ago(since(gl.updated_at))}</span>`}
      </button>`,
      species, mood, growth, thirsty,
    };
  }

  function renderPlants(ul, goals, selId, label, filter) {
    const q = (filter ?? "").toLowerCase();
    const list = goals.filter((x) => !q || x.title.toLowerCase().includes(q));
    const groups = GROUPS.map((g) => ({ ...g, items: list.filter((x) => groupOf(x) === g.id) })).filter((g) => g.items.length);
    const keys = groups.flatMap((g) => [`h:${g.id}:${g.items.length}`, ...g.items.map((x) => `g:${x.id}`)]);
    const order = keys.join(",");
    const seen = new Set();

    const nodes = [];
    for (const grp of groups) {
      nodes.push({ key: `h:${grp.id}:${grp.items.length}`, make: () => {
        const li = document.createElement("li");
        li.className = "garden-group";
        li.innerHTML = `<span style="color:${grp.color}">${grp.label}</span><span>${grp.items.length}</span>`;
        return li;
      } });
      for (const gl of grp.items) {
        seen.add(gl.id);
        const r = plantHtmlRow(gl, selId, label);
        let row = st.rows.get(gl.id);
        if (!row) {
          row = { li: document.createElement("li"), sig: "", plantSig: "" };
          row.li.className = "garden-row";
          st.rows.set(gl.id, row);
        }
        if (row.sig !== r.sig) {
          const keepPlant = row.li.querySelector(".garden-pot > *");
          row.li.innerHTML = r.html;
          if (keepPlant && row.plantSig === r.plantSig) row.li.querySelector(".garden-pot").appendChild(keepPlant);
          else row.plantSig = "";
          if (r.thirsty) row.li.querySelector(".garden-water").appendChild(mount(wateringCan("var(--garden-blocked)", true)));
          row.sig = r.sig;
        }
        if (row.plantSig !== r.plantSig) {
          const H = 30;
          const pot = row.li.querySelector(".garden-pot");
          pot.style.width = `${plantWidth(H)}px`;
          pot.replaceChildren(mount(plantMood(r.mood, H, { species: r.species, growth: r.growth })));
          row.plantSig = r.plantSig;
        }
        nodes.push({ key: `g:${gl.id}`, el: row.li });
      }
    }
    for (const id of [...st.rows.keys()]) if (!seen.has(id)) st.rows.delete(id);

    if (order !== st.order || ul.dataset.garden !== "1") {
      ul.dataset.garden = "1";
      const els = nodes.map((n) => n.el ?? n.make());
      // Only move what is out of place, so running animations are left alone.
      let i = 0;
      for (const el of els) {
        if (ul.children[i] !== el) ul.insertBefore(el, ul.children[i] ?? null);
        i++;
      }
      while (ul.children.length > els.length) ul.lastElementChild.remove();
      st.order = order;
    }
    if (!list.length) ul.innerHTML = `<li class="muted small">kebun masih kosong — tanam sesi baru</li>`, (st.order = "");
  }

  // ----- plant picker -----
  function openPicker(goalId, anchor, goals) {
    closePicker();
    const gl = goals.find((x) => x.id === goalId);
    if (!gl) return;
    const current = (shared("garden.plants") ?? {})[goalId] ?? null;
    const autoSpecies = (() => { const own = plantOf(gl.model ?? "").species; return own !== "sprout" ? own : ALL_SPECIES[hash(gl.id) % ALL_SPECIES.length].id; })();
    const box = document.createElement("div");
    box.className = "garden-picker";
    box.appendChild(mount(plantPicker(themeFromCss(), {
      current,
      auto: autoSpecies,
      growth: growthOf(gl),
      onPick: (species) => { choosePlant(goalId, species); closePicker(); const row = st.rows.get(goalId); if (row) row.sig = row.plantSig = ""; onChange?.(); },
      onClose: closePicker,
    })));
    // localise the picker's two labels
    for (const n of box.querySelectorAll("div")) {
      if (n.childElementCount === 0 && n.textContent === "Choose a plant") n.textContent = "Pilih tanaman";
      if (n.childElementCount === 0 && n.textContent === "Automatic") n.textContent = "Otomatis";
      if (n.childElementCount === 0 && GROWTH_NAMES.includes(n.textContent)) n.textContent = GROWTH_ID[GROWTH_NAMES.indexOf(n.textContent)];
    }
    document.body.appendChild(box);
    const r = anchor.getBoundingClientRect();
    const top = Math.min(window.innerHeight - box.offsetHeight - 8, r.bottom + 6);
    box.style.left = `${Math.max(8, Math.min(window.innerWidth - box.offsetWidth - 8, r.left))}px`;
    box.style.top = `${Math.max(8, top)}px`;
    st.picker = box;
  }
  function closePicker() {
    st.picker?.remove();
    st.picker = null;
  }

  let lastGoals = [];
  document.addEventListener("click", (ev) => {
    const pot = ev.target.closest?.("[data-garden-pick]");
    if (pot && st.on.plants) {
      ev.preventDefault();
      ev.stopPropagation();
      openPicker(pot.dataset.gardenPick, pot, lastGoals);
      return;
    }
    if (st.picker && !st.picker.contains(ev.target)) closePicker();
  }, true);
  document.addEventListener("keydown", (ev) => { if (ev.key === "Escape" && st.picker) { closePicker(); ev.stopPropagation(); } }, true);

  // ----- garden bed in the status bar -----
  function renderBed(foot, goals) {
    const list = goals.slice(0, 24);
    const count = (s) => goals.filter((x) => statusOf(x) === s).length;
    const thirsty = count("blocked"), growing = count("working"), bloomed = goals.filter((x) => moodOf(x) === "happy").length;
    const sig = list.map((x) => `${x.id}:${statusOf(x)}`).join(",") + `|${thirsty}|${growing}|${bloomed}|${goals.length}`;
    if (sig === st.bedSig && foot.querySelector(".garden-bed")) return;
    st.bedSig = sig;
    const tally = [`${goals.length} tanaman`, growing && `${growing} tumbuh`, bloomed && `${bloomed} mekar`].filter(Boolean).join(" · ");
    foot.innerHTML = `<span class="garden-bed">${list.map((x) => `<i class="garden-sprout s-${statusOf(x)}" data-goal="${x.id}" title="${esc(x.title)}: ${MOOD_LABEL[moodOf(x)]}"><b></b><b></b><u></u></i>`).join("")}</span>
      <span class="garden-tally">${tally}${thirsty ? ` <em>· ${thirsty} haus, butuh kamu</em>` : ""}</span>`;
  }

  // ----- public -----
  /**
   * Called on every dashboard render. `mods` is the set of enabled mod/widget ids.
   * Returns true when the garden drew the session list (so the default list is skipped).
   */
  function update({ S, sel, mods, label, filter }) {
    const side = document.querySelector("nav.side");
    const ul = document.querySelector("#sessions");
    const foot = document.querySelector("#modGardenSlot");
    const on = { sky: mods.has("garden-sky"), plants: mods.has("garden-plants"), bed: mods.has("garden-bed") };
    const any = on.sky || on.plants || on.bed;
    document.documentElement.toggleAttribute("data-garden", any);
    document.documentElement.toggleAttribute("data-garden-plants", on.plants);

    if (on.sky && side) { if (!st.sky?.el.isConnected) { dropSky(); buildSky(side); } ensureGrass(side); }
    else dropSky();

    if (!on.plants && st.on.plants && ul) { ul.dataset.garden = ""; st.rows.clear(); st.order = ""; }
    if (!on.bed && foot) { foot.innerHTML = ""; st.bedSig = ""; }
    st.on = on;
    if (!S) return false;
    lastGoals = S.goals;
    if (on.bed && foot) renderBed(foot, S.goals);
    if (on.plants && ul) { renderPlants(ul, S.goals, sel, label, filter); return true; }
    return false;
  }

  return { update };
}
