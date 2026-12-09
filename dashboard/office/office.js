// Pralite Pixel Office — Web DOM port of DustyPolk/herdr-office (MIT License, see ./LICENSE).
// Maps live Pralite goals, runs, beads (interns), assistant, and remote delegations into an interactive office strip.
import { ANIM, CAST, LIVE, SIZE } from "./sprites.js";

const WALK_SPEED = 0.16; // px per ms
const CAT_SPEED = 0.12;
const NAP_AFTER = 10 * 60 * 1000;
const ALARM_AFTER = 5 * 60 * 1000;
const SWEAT_AFTER = 30 * 60 * 1000;
const MUGS_AFTER = 60 * 60 * 1000;
const DONE_GRACE_MS = 18 * 60 * 1000;
const PARTY_FINISHES = 3;
const PARTY_WINDOW = 5 * 60 * 1000;
const PARTY_LENGTH = 8 * 60 * 1000;
const GRAD_BOW = 2500;
const COUCH_SEATS = 2;
const MIN_DESKS = 3;
const FRONT_ROW = 6;
const DAY = 86400000;

const CHAT = ["…", "☕", "lgtm", "standup?", "🍩", "ship it", "nice", "brb", "tabs > spaces", "🎉", "coffee?", "hmm"];
const PIZZA_CHAT = ["🍕", "nom", "pizza!", "🍕", "best day", "nom nom"];
const CODE = ["#7fd1b9", "#f2b866", "#9aa8ff", "#e88fb0"];
const CONFETTI = ["#e05252", "#e0b43d", "#58b368", "#3d8be0", "#9b6bdc", "#e05c8c"];
const PICTURES = [
  ["pic-boat", "SHIP IT"],
  ["pic-cat"],
  ["pic-rocket", "LGTM"],
  ["pic-rainbow"],
  ["pic-heart", "BE KIND TO\nYOUR AGENTS"],
  ["pic-sun"],
  ["pic-duck", "push --force?\nno."],
  ["pic-pizza"],
];
const WALL_FURNITURE = [
  "bookshelf", "fishtank", "claw", "vending", "fridge", "arcade", "lemontree", "printer",
  "snackcart", "coatrack", "armchair", "globe", "bonsai", "teatable", "catbox", "palm",
];
const HANGING = ["hang-ivy", "hang-pink"];
const CURTAINS = [["#f9bfd0", "#ee9db5"], ["#bfe8d4", "#98d4b9"], ["#d3c4f5", "#b7a3e8"], ["#fbe3a0", "#f0cd72"]];
const SILL_POTS = ["pot-tulip", "pot-sunflower", "pot-succulent"];
const STATUS = { working: "#3d8be0", blocked: "#e05252", done: "#58c26b", idle: "#9aa0aa" };
const TILE_COLORS = {
  asisten: "#3d8be0",
  coder: "#22a99a",
  reviewer: "#8b7cf6",
  architect: "#e3814f",
  researcher: "#3fae6a",
};

const DESKS = ["desk-wood-xl", "desk-pink-xl", "desk-mint-xl", "desk-blue-xl", "desk-lilac-xl", "desk-butter-xl"];
const CHAIRS = ["chair-side-pink", "chair-side-sky", "chair-side-mint", "chair-side-butter"];
const MONITORS = ["monitor-white", "monitor-pink"];
const TOYS = [
  "t-duck", "t-succulent", "t-bunny", "t-dino", "t-cactus", "t-snowglobe", "t-bear", "t-robot", "t-fishbowl",
  "t-sprout", "t-gumball", "t-apple", "t-alarmclock", "t-cupcake", "t-piggy", "t-globe", "t-boba", "t-candle",
];
const MUGS = { claude: "t-mug-claude", codex: "t-mug-codex", chatgpt: "t-mug-codex", gemini: "t-mug-gemini", cursor: "t-mug-cursor", opencode: "t-mug-opencode", amp: "t-mug-amp" };
const INTERNS = [
  "chick", "duck", "bunny", "hamster", "frog", "penguin", "hedgehog", "redpanda", "shiba", "piglet", "bear", "mouse",
  "owl", "otter", "fox", "raccoon", "sheep", "monkey", "squirrel", "lion", "elephant", "giraffe", "deer", "cow",
  "panda", "tiger", "koala", "sloth", "kangaroo", "beaver", "wolf", "goat", "axolotl", "dino", "unicorn", "turtle",
  "dragon", "bluebird", "meerkat", "capybara", "dalmatian", "pug", "husky", "croc", "donkey", "camel", "chipmunk",
  "rockhopper", "alpaca",
];

const BOX_W = 48;
const BOX_H = 60;
const HEAD = 48;
const SLOT = 48;
const DESK_TOP = 96;
const INTERN_W = 30;
const INTERN_H = 44;
const CAT_SCALE = 0.75;
const CAT_W = 38;
const CAT_H = 36;
const DESK = { x: 26, monitor: 30, screen: [3, 23, 23, 14], lip: 5 };
const CHAIR = { seat: 14, rise: 12 };

const esc = (s) =>
  String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

function hashOf(str) {
  let n = 2166136261;
  for (const ch of String(str)) n = Math.imul(n ^ ch.charCodeAt(0), 16777619) >>> 0;
  return n;
}

const internOf = (addr) => `i-${INTERNS[hashOf(addr) % INTERNS.length]}`;
const deskOf = (i) => DESKS[i % DESKS.length];
const assetSrc = (name, ext) => `office/assets/${name}.${ext}`;

let P = 4;
let S = 2;
const setScale = (p) => { P = p; S = p / 2; };
const sizeOf = (name) => SIZE[name] ?? SIZE[name.slice(0, -2)] ?? [24, 24];
const wPx = (name, s = S) => sizeOf(name)[0] * s;
const hPx = (name, s = S) => sizeOf(name)[1] * s;
const deskSurface = (i) => (SIZE[deskOf(i)][1] - DESK.lip) * S;

function stillHtml(name, x, bottom, s = S, extraStyle = "", extraClass = "") {
  const [sw, sh] = sizeOf(name);
  const ext = LIVE.includes(name) ? "webp" : "png";
  return `<img class="of-el ${extraClass}" src="${assetSrc(name, ext)}" alt="" style="left:${x}px;top:${bottom - sh * s}px;width:${sw * s}px;height:${sh * s}px;${extraStyle}" />`;
}

function clipHtml(name, x, y, s = S) {
  const spec = ANIM[name];
  if (!spec) return stillHtml(name, x, y, s);
  const [cw, ch, dx, dy] = spec;
  return `<img class="of-el" data-clip="${esc(name)}" src="${assetSrc(name, "webp")}" alt="" style="left:${x + dx * s}px;top:${y + dy * s}px;width:${cw * s}px;height:${ch * s}px;" />`;
}

function actorSpriteSpec(who, doing, s = S) {
  const name = `p-${who}-${doing}`;
  if (ANIM[name]) {
    const [cw, ch, dx, dy] = ANIM[name];
    return { src: assetSrc(name, "webp"), clip: name, left: (BOX_W / 2) * s + dx * s, top: BOX_H * s + dy * s, w: cw * s, h: ch * s };
  }
  const idleName = `p-${who}`;
  const [sw, sh] = sizeOf(idleName);
  return { src: assetSrc(idleName, "png"), clip: idleName, left: ((BOX_W - sw) / 2) * s, top: BOX_H * s - sh * s, w: sw * s, h: sh * s };
}

function kittySpriteSpec(doing) {
  const name = `cat-${doing}`;
  const [cw, ch, dx, dy] = ANIM[name];
  const ks = S * CAT_SCALE;
  return { src: assetSrc(name, "webp"), clip: name, left: (CAT_W / 2) * S + dx * ks, top: CAT_H * S + dy * ks, w: cw * ks, h: ch * ks };
}

function sky(hour) {
  if (hour < 5 || hour >= 21) return { top: "#141c38", bottom: "#2a3766", stars: true };
  if (hour < 7) return { top: "#9cc3e6", bottom: "#f4b98a", stars: false };
  if (hour < 17) return { top: "#7fc4f0", bottom: "#c4e6f8", stars: false };
  if (hour < 19) return { top: "#f7c98b", bottom: "#f29a6b", stars: false };
  return { top: "#3a3a6e", bottom: "#e07a5f", stars: false };
}

const lightsDown = (hour) => hour >= 20 || hour < 6;

function weatherKind(code) {
  if (code >= 95) return "storm";
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "snow";
  if (code >= 51) return "rain";
  if (code === 45 || code === 48) return "fog";
  if (code >= 2) return "clouds";
  return "clear";
}

function season(d) {
  const m = d.getMonth();
  const day = d.getDate();
  if ((m === 11 && day === 31) || (m === 0 && day <= 2)) return "newyear";
  if (m === 11) return "winter";
  if (m === 9 || (m === 10 && day <= 7)) return "halloween";
  if (m === 1 && day === 14) return "valentine";
  return null;
}

const rotate = (list, n) => list.map((_, i) => list[(i + n) % list.length]);
const fmtClock = (d) => `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
const sits = (status) => status !== "done" && status !== "blocked";
const mugOf = (a) => {
  const s = String(a?.provider ?? "").toLowerCase();
  return Object.entries(MUGS).find(([k]) => s.includes(k))?.[1] ?? "t-mug";
};
const boxHtml = (style, content, cls = "") => `<div class="of-el ${cls}" style="${style}">${content}</div>`;
const loadNumber = (k) => { try { return Number(localStorage.getItem(k)) || null; } catch { return null; } };
const saveNumber = (k, n) => { try { localStorage.setItem(k, String(n)); } catch {} };

// ---------------- Wall & Decor HTML Builders ----------------
const TRIM = "#fffaf2";
const TRIM_SHADE = "#e6d2b8";
const INK = "#5b4a5e";
const PAPER = "#fffdf8";

function windowWeatherHtml(kind, w, h) {
  const n = (k, a, b) => a + ((k * 7919) % (b - a));
  if (kind === "rain" || kind === "storm") {
    let drops = Array.from({ length: 9 }, (_, k) =>
      `<div class="of-el of-anim-drop" style="left:${n(k, 4, w - 6)}px;top:0;width:1px;height:7px;background:#e3eeff;--of-y0:${-10 - (k % 3) * 9}px;--of-y1:${h}px;--of-dur:${520 + (k % 4) * 90}ms"></div>`
    ).join("");
    if (kind === "storm") drops += `<div class="of-el of-anim-pulse" style="inset:0;background:#ffffff;--of-min:0;--of-max:0.45;--of-dur:3800ms"></div>`;
    return drops;
  }
  if (kind === "snow") {
    return Array.from({ length: 11 }, (_, k) => {
      const x = n(k, 4, w - 6);
      return `<div class="of-el of-anim-snow" style="left:${x}px;top:0;width:3px;height:3px;border-radius:99px;background:#ffffff;--of-y0:${-6 - (k % 4) * 10}px;--of-y1:${h}px;--of-dur:${3000 + (k % 5) * 400}ms"></div>`;
    }).join("");
  }
  if (kind === "clouds") {
    return [0, 1].map((k) =>
      `<div class="of-el of-anim-cloud" style="top:${8 + k * 16}px;left:0;width:${38 - k * 8}px;height:12px;border-radius:99px;background:${k ? "#eef2f6" : "#ffffff"};--of-x1:${w}px;--of-dur:${26000 + k * 9000}ms"></div>`
    ).join("");
  }
  if (kind === "fog") return `<div class="of-el" style="inset:0;background:#e8eef2;opacity:0.6"></div>`;
  return "";
}

function windowPaneHtml(x, y, w, h, sSky, weather, k = 0) {
  const dayish = !sSky.stars && (weather === "clear" || weather === "clouds" || !weather);
  const [cloth, fold] = CURTAINS[k % CURTAINS.length];
  const pot = SILL_POTS[k % SILL_POTS.length];
  const topSky = `<div class="of-el" style="left:0;top:0;width:100%;height:${Math.round(h * 0.55)}px;background:${weather === "rain" || weather === "storm" ? "#8fa3b8" : sSky.top}"></div>`;
  const stars = sSky.stars && weather !== "fog"
    ? [[14, 10], [70, 18], [96, 6], [40, 26]].map(([sx, sy]) =>
      `<div class="of-el of-anim-pulse" style="left:${sx}px;top:${sy}px;width:2px;height:2px;background:#fff7d6;--of-min:0.3;--of-max:1;--of-dur:${1800 + sx * 20}ms"></div>`).join("")
    : "";
  const orb = sSky.stars || dayish
    ? `<div class="of-el" style="left:${w - 44}px;top:8px;width:14px;height:14px;border-radius:99px;background:${sSky.stars ? "#f6f0d2" : "#ffe58a"}"></div>`
    : "";
  const cloud = dayish && weather !== "clouds"
    ? [[0, 5, 30, 9], [6, 0, 12, 12], [15, 2, 10, 10]].map(([cx, cy, cw, ch]) =>
      `<div class="of-el" style="left:${18 + cx}px;top:${14 + cy}px;width:${cw}px;height:${ch}px;border-radius:99px;background:#fff;opacity:0.9"></div>`).join("")
    : "";
  const glass = `<div class="of-el" style="left:4px;top:4px;width:${w - 8}px;height:${h - 8}px;border-radius:3px;background:${sSky.bottom};overflow:hidden;">
    ${topSky}${stars}${orb}${cloud}${windowWeatherHtml(weather, w, h)}
    <div class="of-el" style="left:${(w - 8) / 2 - 2}px;top:0;width:4px;height:100%;background:${TRIM}"></div>
    <div class="of-el" style="left:0;top:${(h - 8) / 2 - 2}px;width:100%;height:4px;background:${TRIM}"></div>
  </div>`;
  const drape = (left) => `<div class="of-el" style="left:${left ? 4 : w - 22}px;top:4px;width:18px;height:${h - 14}px;background:${cloth};border-radius:0 0 9px 9px;">
    <div class="of-el" style="left:${left ? 11 : 4}px;top:0;width:3px;height:100%;background:${fold};opacity:0.7"></div></div>`;
  const scallops = Array.from({ length: Math.floor(w / 15) }, (_, i) =>
    `<div class="of-el" style="left:${i * 15 + (w % 15) / 2}px;top:6px;width:15px;height:11px;border-radius:0 0 8px 8px;background:${cloth}"></div>`
  ).join("");
  return `<div class="of-el" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px">
    <div class="of-el" style="inset:0;border-radius:6px;background:${TRIM};border:1px solid ${TRIM_SHADE}"></div>
    ${glass}${drape(true)}${drape(false)}
    <div class="of-el" style="left:0;top:0;width:${w}px;height:12px;border-radius:4px;background:${cloth}">${scallops}</div>
    <div class="of-el" style="left:-6px;top:${h - 4}px;width:${w + 12}px;height:7px;border-radius:3px;background:${TRIM};border:1px solid ${TRIM_SHADE}"></div>
    ${stillHtml(pot, w - wPx(pot) - 16, h - 3)}
  </div>`;
}

function pictureHtml(x, y, [name, caption]) {
  const pw = wPx(name);
  const ph = hPx(name);
  const capHtml = caption
    ? `<div style="margin-top:3px;padding:1px 4px;border-radius:3px;background:#f6d98a;border:1px solid #d9b45a;font-size:7px;font-weight:700;color:#6b4a1e;line-height:1.15;text-align:center;white-space:pre;">${esc(caption)}</div>`
    : "";
  return `<div class="of-el" style="left:${x}px;top:${y}px;width:${pw}px;display:flex;flex-direction:column;align-items:center;">
    <div style="position:relative;width:${pw}px;height:${ph}px;">${stillHtml(name, 0, ph)}</div>${capHtml}
  </div>`;
}

function clockHtml(x, y, text) {
  const cw = wPx("clock-cat");
  const ch = hPx("clock-cat");
  return `<div class="of-el" style="left:${x}px;top:${y}px;width:${cw}px;height:${ch}px">
    ${stillHtml("clock-cat", 0, ch)}
    <div class="of-el" style="left:${3 * S}px;top:${9 * S}px;width:${17 * S}px;height:${11 * S}px;display:flex;align-items:center;justify-content:center;font-size:${S >= 3 ? 11 : 8}px;font-weight:700;color:${INK}">${esc(text)}</div>
  </div>`;
}

function whiteboardHtml(x, y, rows) {
  const lines = rows
    .filter(([, , show]) => show !== false)
    .map(([color, txt]) => `<div style="color:${color}">${esc(txt)}</div>`)
    .join("");
  return `<div class="of-el" style="left:${x}px;top:${y}px;width:150px;">
    <div class="of-wb" style="position:relative;">${lines}
      ${stillHtml("t-heart", 150 - wPx("t-heart") - 2, hPx("t-heart") - 5)}
      ${stillHtml("t-star", 150 - wPx("t-heart") - wPx("t-star") - 2, hPx("t-star") - 6)}
      <div class="of-el" style="left:20px;bottom:-4px;width:110px;height:5px;border-radius:2px;background:#b9c4da"></div>
      <div class="of-el" style="left:34px;bottom:-2px;width:14px;height:4px;border-radius:2px;background:#f08fa8"></div>
      <div class="of-el" style="left:52px;bottom:-2px;width:14px;height:4px;border-radius:2px;background:#7fb8f0"></div>
    </div>
  </div>`;
}

function incidentSignHtml(x, y, h, days, blockedNow) {
  return `<div class="of-el" style="left:${x}px;top:${y}px;width:96px;height:${Math.min(h, 96)}px;padding:5px;background:#ffe58a;border:3px solid #e9b949;border-radius:10px;display:flex;flex-direction:column;align-items:center;justify-content:space-between;color:#7a5a16;">
    <div style="font-size:8px;font-weight:700;white-space:nowrap;">DAYS SINCE LAST</div>
    <div class="${blockedNow ? "of-anim-pulse" : ""}" style="padding:0 9px;border-radius:6px;background:#4a3f5c;font-size:22px;line-height:1.25;font-weight:700;color:${blockedNow ? "#ff8a8a" : "#9dffb4"};--of-min:0.35;--of-max:1;--of-dur:600ms;">${blockedNow ? 0 : days}</div>
    <div style="font-size:8px;font-weight:700;">INCIDENT</div>
  </div>`;
}

function faceHtml(who, boxW, s) {
  const name = `p-${who}`;
  return stillHtml(name, (boxW - wPx(name, s)) / 2, 2 * s + hPx(name, s), s);
}

function portraitHtml(x, y, h, star) {
  const inner = Math.min(h - 30, 56);
  return `<div class="of-el" style="left:${x - 6}px;top:${y}px;width:96px;display:flex;flex-direction:column;align-items:center;gap:2px;">
    <div style="position:relative;width:72px;height:${inner + 8}px;border-radius:6px;background:#f3cd6a;border:2px solid #cf9f3c;">
      <div style="position:absolute;left:4px;top:4px;width:60px;height:${Math.max(18, inner - 4)}px;border-radius:3px;overflow:hidden;background:#bfe6f7;">
        ${star ? faceHtml(star.who, 60, 2) : `<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;font-size:18px;color:#fff">?</div>`}
      </div>
      ${stillHtml("t-star", 72 - wPx("t-star") + 5, hPx("t-star") - 6)}
    </div>
    <div style="width:96px;padding:1px 3px;border-radius:4px;background:#f6d98a;border:1px solid #d9b45a;display:flex;flex-direction:column;align-items:center;color:#6b4a1e;text-align:center;">
      <div style="font-size:6.5px;font-weight:700;line-height:1.15;">EMPLOYEE OF THE MONTH</div>
      <div style="max-width:88px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:8px;line-height:1.15;">${esc(star?.name ?? "vacant")}</div>
    </div>
  </div>`;
}

function videoWallHtml(x, y, h, remotes) {
  const ring = { working: "#6aa9f0", blocked: "#f07a7a", done: "#7ad68f", idle: "#8a90a0" };
  const tiles = remotes.slice(0, 6).map((r) => {
    const st = r.status;
    const bounceCls = st === "working" ? "of-anim-bob" : "";
    const badge = st === "blocked"
      ? `<div class="of-el of-anim-pulse" style="right:2px;top:1px;padding:0 3px;border-radius:3px;background:#e05252;font-size:9px;font-weight:700;color:#fff;--of-min:0.4;--of-max:1;--of-dur:600ms;">!</div>`
      : st === "done"
        ? `<div class="of-el" style="right:2px;top:1px;padding:0 3px;border-radius:3px;background:#2f9a50;font-size:9px;font-weight:700;color:#fff;">✓</div>`
        : st === "idle"
          ? `<div class="of-el" style="inset:0;background:rgba(42,36,64,0.45)"></div><div class="of-el" style="right:3px;top:1px;font-size:8px;font-weight:700;color:#e4dcff;">zZz</div>`
          : "";
    return `<div class="of-click" data-of-remote="${esc(r.id)}" title="${esc(r.title)}" style="position:relative;width:48px;height:48px;overflow:hidden;border-radius:6px;background:#cfe6f5;border:2px solid ${ring[st] ?? ring.idle};">
      <div class="of-el ${bounceCls}" style="left:0;top:0;width:44px;height:60px;--of-dy:-2px;--of-dur:320ms;">${faceHtml(r.who, 44, 1.5)}</div>
      ${badge}
      <div class="of-el" style="left:0;bottom:0;width:100%;height:11px;background:rgba(59,51,80,0.82);padding:0 2px;font-size:7px;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(r.name)}</div>
    </div>`;
  }).join("");
  const places = [...new Set(remotes.map((r) => r.place))].join(", ");
  return `<div class="of-el" style="left:${x}px;top:${y}px;padding:4px;background:#4a3f5c;border-radius:8px;border:2px solid #6b5d80;display:flex;flex-direction:column;gap:3px;z-index:8;">
    <div style="display:flex;align-items:center;gap:4px;max-width:${48 * 3 + 6}px;font-size:8px;font-weight:700;color:#efe8ff;">
      <span class="of-anim-pulse" style="width:5px;height:5px;border-radius:99px;background:#ff8a8a;flex:none;--of-min:0.3;--of-max:1;--of-dur:1200ms;"></span>
      <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">REMOTE · ${esc(places)}</span>
    </div>
    <div style="display:flex;flex-wrap:wrap;gap:3px;max-width:${48 * 3 + 6}px;max-height:${Math.max(50, h - 22)}px;overflow:hidden;">${tiles}</div>
  </div>`;
}

function doorHtml(x, base, open) {
  const dw = wPx("door");
  const dh = hPx("door");
  const openOverlay = open
    ? `<div class="of-el" style="left:${4 * S}px;top:${4 * S}px;width:${26 * S}px;height:${54 * S}px;background:#3a2c36"></div>
       <div class="of-el" style="left:${4 * S}px;top:${50 * S}px;width:${26 * S}px;height:${8 * S}px;background:#5a4650"></div>`
    : "";
  return `<div class="of-el" style="left:${x}px;top:${base - dh}px;width:${dw}px;height:${dh}px;z-index:4;">
    <div class="of-el" style="left:${dw / 2 - 22}px;top:-22px;width:44px;height:18px;border-radius:5px;background:#4fb477;border:2px solid #e9fff0;display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:700;color:#fff;z-index:5;">EXIT</div>
    ${stillHtml("door", 0, dh)}${openOverlay}
  </div>`;
}

function stringLightsHtml(W, y) {
  const colors = ["#f07a7a", "#f6cf5a", "#7ad68f", "#6aa9f0"];
  let out = `<div class="of-el" style="left:0;top:${y}px;width:${W}px;height:1px;background:#5a7a5a;z-index:96;"></div>`;
  for (let x = 14, k = 0; x < W; x += 28, k++) {
    out += `<div class="of-el of-anim-pulse" style="left:${x}px;top:${y + 1}px;width:5px;height:7px;border-radius:3px;background:${colors[k % 4]};z-index:96;--of-min:${k % 2 ? 0.35 : 1};--of-max:${k % 2 ? 1 : 0.35};--of-dur:1600ms"></div>`;
  }
  return out;
}

function bannerHtml(W, y, text, bg) {
  return `<div class="of-el" style="left:${Math.round(W / 2 - 110)}px;top:${y}px;width:220px;height:22px;border-radius:11px;background:${bg};display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;color:#fffaf0;z-index:96;">${esc(text)}</div>`;
}

function alarmHtml(W, H, x) {
  return `<div class="of-el of-anim-pulse" style="inset:0;width:${W}px;height:${H}px;background:#ff2a2a;z-index:97;--of-min:0;--of-max:0.13;--of-dur:900ms;pointer-events:none;"></div>
    <div class="of-el of-anim-pulse" style="left:${x - 40}px;top:0;width:80px;height:30px;border-radius:99px;background:#ff5a5a;z-index:97;--of-min:0;--of-max:0.35;--of-dur:450ms;pointer-events:none;"></div>
    ${stillHtml("t-siren", x - wPx("t-siren") / 2, hPx("t-siren"), S, "z-index:98;--of-min:0.55;--of-max:1;--of-dur:450ms;", "of-anim-pulse")}`;
}

// ---------------- Pralite State Adapter ----------------
function buildOfficeSnapshot({ state, channels, delegations, fsInfo, selectedGoalId, currentPage, acknowledgedDone, doneFirstSeen }) {
  const now = Date.now();
  const agents = [];
  const remoteAgents = [];
  if (!state) return { agents, remoteAgents };

  const goals = state.goals ?? [];
  const beads = state.beads ?? [];
  const runs = state.runs ?? [];

  const childrenByEpic = new Map();
  for (const b of beads) {
    for (const d of b.dependencies ?? []) {
      if (d.type === "parent-child") {
        let arr = childrenByEpic.get(d.depends_on_id);
        if (!arr) { arr = []; childrenByEpic.set(d.depends_on_id, arr); }
        arr.push(b);
      }
    }
  }

  const runsByGoal = new Map();
  for (const r of runs) {
    if (!r.goal_id) continue;
    let arr = runsByGoal.get(r.goal_id);
    if (!arr) { arr = []; runsByGoal.set(r.goal_id, arr); }
    arr.push(r);
  }

  for (const g of goals) {
    if (g.status === "cancelled") continue;
    if (g.status === "done") {
      const updatedMs = Date.parse(g.updated_at || g.created_at) || now;
      if (!doneFirstSeen.has(g.id)) {
        if (now - updatedMs > DONE_GRACE_MS) continue;
        doneFirstSeen.set(g.id, updatedMs);
      }
      if (acknowledgedDone.has(g.id)) continue;
      if (now - doneFirstSeen.get(g.id) > DONE_GRACE_MS) continue;
    } else {
      doneFirstSeen.delete(g.id);
      acknowledgedDone.delete(g.id);
    }

    const gRuns = runsByGoal.get(g.id) ?? [];
    const activeRun = gRuns.find((r) => r.status === "running");
    const lastRun = activeRun ?? gRuns[0];
    const officeStatus =
      g.status === "done" ? "done"
      : ["needs_review", "failed", "budget_exhausted"].includes(g.status) ? "blocked"
      : (g.status === "active" && (g.running || activeRun)) ? "working"
      : "idle";

    const epicKids = (childrenByEpic.get(g.epic_id) ?? [])
      .filter((b) => b.status === "in_progress" || b.status === "blocked")
      .map((b) => ({
        address: `bead:${b.id}`,
        beadId: b.id,
        goalId: g.id,
        status: b.status === "blocked" ? "blocked" : "working",
        title: b.title,
      }));

    const activeBead = epicKids[0];
    agents.push({
      address: `goal:${g.id}`,
      kind: "goal",
      goalId: g.id,
      status: officeStatus,
      name: g.title,
      spaceName: g.profile ?? "coder",
      tabName: g.status === "done" ? "selesai" : (officeStatus === "working" ? `langkah ${(g.progress?.closed ?? 0) + 1}/${g.progress?.total ?? "?"}` : ""),
      title: activeBead ? activeBead.title : g.title,
      branch: fsInfo?.branch || g.profile || "coder",
      provider: lastRun?.provider ?? (g.model?.split("/")?.[0] || "opencode"),
      workingSince: activeRun ? Date.parse(activeRun.started_at) : null,
      changedAt: Date.parse(g.updated_at || g.created_at) || now,
      turns: g.used_tokens ?? 0,
      focused: currentPage === "goal" && g.id === selectedGoalId,
      children: epicKids,
    });
  }

  // Pralite Assistant (also gets a cozy desk when assistant daemon is alive!)
  const asst = channels?.assistant;
  if (asst?.alive) {
    const ses = (channels?.sessions ?? [])[0];
    const lastAt = ses?.last_at ?? 0;
    const isFresh = lastAt > 0 && now - lastAt < 25_000;
    agents.push({
      address: "assistant:main",
      kind: "assistant",
      status: isFresh ? "working" : "idle",
      name: "Asisten Pralite",
      spaceName: "asisten",
      tabName: ses?.open ? (ses.channel ?? "chat") : "siaga",
      title: ses?.open ? `Chat aktif (${ses.messages} pesan)` : "Menunggu pesan di Telegram / Dashboard",
      branch: asst.profile ?? "asisten",
      provider: ses?.provider ?? "opencode",
      workingSince: isFresh ? lastAt : null,
      changedAt: lastAt || now,
      turns: ses?.messages ?? 1,
      focused: currentPage === "chat",
      children: [],
    });
  }

  // Cross-workspace delegations -> REMOTE video wall
  const wsPath = state.workspace;
  for (const d of delegations?.list ?? []) {
    if (d.workspace && d.workspace !== wsPath && ["created", "pending_confirm", "running"].includes(d.status)) {
      const folder = String(d.workspace).split("/").filter(Boolean).pop() || "remote";
      remoteAgents.push({
        id: d.id,
        address: `remote:${d.id}`,
        place: folder,
        name: d.profile ?? "worker",
        status: d.status === "created" ? "working" : "idle",
        title: d.title ?? folder,
      });
    }
  }

  return { agents, remoteAgents };
}

// ---------------- Office Controller ----------------
export function createOfficeController({
  container,
  onFocusGoal,
  onFocusBead,
  onFocusChat,
  onFocusDelegations,
  onToggleVisible,
  onHeightChange,
}) {
  let active = false;
  let collapsed = localStorage.getItem("pralite.office.collapsed") === "1";
  let weatherEnabled = false;
  let lastInput = { state: null, channels: null, delegations: null, fsInfo: null, selectedGoalId: "", currentPage: "goal" };
  let sceneSize = { width: 1200, height: Number(localStorage.getItem("pralite.office.height")) || 244 };

  // Persistent scene memory (survives re-renders cleanly!)
  const desk = {};       // addr -> deskIndex
  const who = {};        // addr -> cast name
  const at = {};         // walkerKey -> { spot, x, y, fromX, until, dur, face, lift }
  const seen = {};       // addr -> { status, who }
  const idleSince = {};
  const blockedSince = {};
  let finishes = [];
  let party = null;
  const leaving = {};    // addr -> who
  const kids = {};       // internKey -> { x, y, name }
  const grads = {};      // internKey -> { x, y, name, start }
  let away = [];
  let hoveredKey = null;
  let weather = null;
  let where = null;
  let lastWeatherAt = 0;
  let started = false;
  let doorUntil = 0;
  let incident = loadNumber("office.incident") ?? Date.now();
  saveNumber("office.incident", incident);
  let cat = { goal: "sit", desk: null, x: null, since: Date.now() };
  let frameStep = 0;
  let geometryCache = null;

  const acknowledgedDone = new Set();
  const doneFirstSeen = new Map();

  // Persistent DOM handles so CSS transitions + WebP loops never snap/restart
  let built = false;
  let sceneEl, roomEl, actorsEl, thoughtEl, hudEl, resizerEl;
  const walkerEls = new Map();   // key -> { root, clip, img, wrapStyle, renderKey, lastX, lastY }
  let lastRoomKey = "";
  let arrivalTimers = new Set();
  let ro = null;
  let tickTimer = null;
  let catTimer = null;
  let weatherTimer = null;

  function ensureDom() {
    if (built && sceneEl?.isConnected) return;
    built = true;
    const stageEl = container.closest(".office-stage") ?? container;
    container.innerHTML = `<div class="office-scene">
      <div class="office-room"></div>
      <div class="office-actors"></div>
      <div class="office-thought-layer"></div>
    </div>
    <div class="of-hud">
      <button type="button" data-of-act="hide" title="Sembunyikan Pixel Office (Ctrl+Shift+I)">Sembunyikan</button>
    </div>
    <div class="of-resizer" role="separator" title="Geser untuk ubah tinggi kantor · klik ganda untuk reset"></div>`;
    sceneEl = container.querySelector(".office-scene");
    roomEl = container.querySelector(".office-room");
    actorsEl = container.querySelector(".office-actors");
    thoughtEl = container.querySelector(".office-thought-layer");
    hudEl = container.querySelector(".of-hud");
    resizerEl = container.querySelector(".of-resizer");

    const savedH = Number(localStorage.getItem("pralite.office.height"));
    if (savedH >= 170 && savedH <= 520) stageEl.style.setProperty("--office-h", `${savedH}px`);

    resizerEl.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      resizerEl.classList.add("is-dragging");
      const startY = ev.clientY;
      const startH = stageEl.getBoundingClientRect().height;
      const onMove = (me) => {
        const nextH = Math.round(Math.max(170, Math.min(520, startH + (me.clientY - startY))));
        stageEl.style.setProperty("--office-h", `${nextH}px`);
        localStorage.setItem("pralite.office.height", String(nextH));
        sceneSize = { width: container.clientWidth || sceneSize.width, height: nextH };
        onHeightChange?.(nextH);
        render();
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
      stageEl.style.removeProperty("--office-h");
      localStorage.removeItem("pralite.office.height");
      sceneSize = { width: container.clientWidth || sceneSize.width, height: 244 };
      render();
    });

    hudEl.addEventListener("click", (ev) => {
      const b = ev.target.closest("button");
      if (b?.dataset.ofAct === "hide") onToggleVisible?.(false);
    });

    actorsEl.addEventListener("pointerover", (ev) => {
      const hit = ev.target.closest("[data-of-hover]");
      const next = hit ? hit.dataset.ofHover : null;
      if (next !== hoveredKey) {
        hoveredKey = next;
        renderThought();
      }
    });
    actorsEl.addEventListener("pointerleave", () => {
      if (hoveredKey) { hoveredKey = null; renderThought(); }
    });
    sceneEl.addEventListener("click", (ev) => {
      const remoteEl = ev.target.closest("[data-of-remote]");
      if (remoteEl) { onFocusDelegations?.(); return; }
      const catEl = ev.target.closest("[data-of-cat]");
      if (catEl) {
        wanderCat(true);
        render();
        return;
      }
      const internEl = ev.target.closest("[data-of-bead]");
      if (internEl) {
        onFocusBead?.(internEl.dataset.ofGoal, internEl.dataset.ofBead);
        return;
      }
      const agentEl = ev.target.closest("[data-of-agent]");
      if (!agentEl) return;
      const addr = agentEl.dataset.ofAgent;
      if (addr === "assistant:main") { onFocusChat?.(); return; }
      if (addr.startsWith("goal:")) {
        const gid = addr.slice(5);
        acknowledgedDone.add(gid);
        onFocusGoal?.(gid);
        render();
      }
    });

    ro = new ResizeObserver((entries) => {
      if (!active || collapsed) return;
      for (const e of entries) {
        const w = Math.floor(e.contentRect.width);
        const h = Math.floor(e.contentRect.height);
        if (w > 40 && h > 40 && (w !== sceneSize.width || h !== sceneSize.height)) {
          sceneSize = { width: w, height: h };
          render();
        }
      }
    });
    ro.observe(container);
  }

  function scheduleNotify(ms) {
    if (!active || collapsed) return;
    const t = setTimeout(() => {
      arrivalTimers.delete(t);
      if (active && !collapsed) render();
    }, ms);
    arrivalTimers.add(t);
  }

  function startLoops() {
    if (!tickTimer) {
      tickTimer = setInterval(() => {
        if (!active || collapsed) return;
        frameStep = (frameStep + 1) % 10000;
        render();
      }, 1500);
    }
    if (!catTimer) {
      catTimer = setInterval(() => {
        if (!active || collapsed) return;
        if (wanderCat(false)) render();
      }, 9000);
    }
    if (weatherEnabled && !weatherTimer) {
      refreshWeather();
      weatherTimer = setInterval(() => {
        if (active && !collapsed && weatherEnabled) refreshWeather();
      }, 30 * 60 * 1000);
    }
  }

  function stopLoops() {
    clearInterval(tickTimer); tickTimer = null;
    clearInterval(catTimer); catTimer = null;
    clearInterval(weatherTimer); weatherTimer = null;
    for (const t of arrivalTimers) clearTimeout(t);
    arrivalTimers.clear();
  }

  async function refreshWeather() {
    if (Date.now() - lastWeatherAt < 25 * 60 * 1000 && weather) return;
    try {
      if (!where) {
        const r = await fetch("https://ipapi.co/json/");
        const j = await r.json();
        if (typeof j.latitude === "number") where = { lat: j.latitude.toFixed(1), lon: j.longitude.toFixed(1) };
      }
      if (!where) return;
      const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${where.lat}&longitude=${where.lon}&current=weather_code`);
      const j = await r.json();
      weather = weatherKind(j.current?.weather_code ?? 0);
      lastWeatherAt = Date.now();
      if (active && !collapsed) render();
    } catch {}
  }

  function seatAgents(list, door) {
    const live = new Set(list.map((a) => a.address));
    for (const k of Object.keys(desk)) {
      if (live.has(k)) continue;
      const prev = at[k];
      if (started && prev && seen[k]) {
        leaving[k] = seen[k].who;
        walk(`leave:${k}`, "door", door.x, door.y, WALK_SPEED, prev);
      }
      delete desk[k]; delete at[k]; delete idleSince[k]; delete blockedSince[k]; delete seen[k];
    }
    const taken = new Set(Object.values(desk));
    for (const a of list) {
      if (a.address in desk) continue;
      let i = 0;
      while (taken.has(i)) i++;
      desk[a.address] = i;
      taken.add(i);
    }
  }

  function assignCast(list) {
    const live = new Set(list.map((a) => a.address));
    for (const k of Object.keys(who)) if (!live.has(k)) delete who[k];
    const taken = new Set(Object.values(who));
    for (const a of list) {
      if (who[a.address]) continue;
      let i = hashOf(a.address) % CAST.length;
      for (let n = 0; n < CAST.length && taken.has(CAST[i]); n++) i = (i + 1) % CAST.length;
      who[a.address] = CAST[i];
      taken.add(CAST[i]);
    }
  }

  function trackStatuses(list, now) {
    for (const a of list) {
      const was = seen[a.address]?.status;
      if (a.status !== "idle") delete idleSince[a.address];
      else idleSince[a.address] ??= a.changedAt ?? now;
      if (a.status !== "blocked") delete blockedSince[a.address];
      else blockedSince[a.address] ??= (was === "blocked" || !was) ? (a.changedAt ?? now) : now;
      if (started && a.status === "done" && was && was !== "done") finishes.push(now);
      seen[a.address] = { status: a.status, who: who[a.address] };
    }
    finishes = finishes.filter((t) => now - t < PARTY_WINDOW);
    if (!party && finishes.length >= PARTY_FINISHES) {
      party = { start: now };
      finishes = [];
      scheduleNotify(PARTY_LENGTH + 50);
    }
    if (list.some((a) => a.status === "blocked") && now - incident > 60000) {
      incident = now;
      saveNumber("office.incident", now);
    }
  }

  function walk(key, spot, x, y, speed, start) {
    const now = Date.now();
    const fresh = !at[key] && Boolean(start);
    const prev = at[key] ?? (start ? { ...start, spot: null } : null);
    if (!prev) return (at[key] = { spot, x, y, fromX: x, until: 0, dur: 1 });
    if (prev.spot === spot && prev.x === x && prev.y === y) return prev;
    const dur = Math.round(Math.max(400, Math.hypot(x - prev.x, y - prev.y) / speed));
    at[key] = { spot, x, y, fromX: prev.x, until: now + dur, dur, face: prev.face };
    if (spot === "door" || fresh) doorUntil = Math.max(doorUntil, now + dur);
    scheduleNotify(dur + 35);
    return at[key];
  }

  function geometry(viewW, H, deskCount) {
    const floorY = H - 30;
    const wallBottom = floorY - 14 * P;
    const slot = SLOT * P;
    const front = Math.min(deskCount, FRONT_ROW);
    const back = Math.max(0, deskCount - FRONT_ROW);
    const desksW = Math.max(front, back ? back + 0.5 : 0) * slot;
    const row = [
      ["door", wPx("door"), 6, 0],
      ["umbrellas", wPx("umbrellas"), 6, 3],
      ["plantL", wPx("fig"), 4, 0],
      ["desks", desksW, 10, 0],
      ["counter", wPx("counter"), 30, 0],
      ["cooler", wPx("cooler"), 30, 0],
      ["couch", wPx("couch-lavender"), 6, 0],
      ["lamp", wPx("floorlamp"), 6, 2],
      ["tree", wPx("cattree"), 8, 1],
      ["plantR", wPx("monstera"), 0, 0],
    ].map(([key, w, gap, drop]) => ({ key, w, gap: gap * S, drop }));
    const total = () => row.reduce((n, p) => n + p.w + p.gap, 0);
    for (let d = 3; d > 0 && total() > viewW - 24; d--) {
      const idx = row.findIndex((p) => p.drop === d);
      if (idx >= 0) row.splice(idx, 1);
    }
    const W = Math.max(viewW, total() + 24);
    const posAt = {};
    let x = Math.max(12, Math.round((W - total()) / 2));
    for (const p of row) { posAt[p.key] = x; x += p.w + p.gap; }
    const x0 = posAt.desks;
    const deskPos = (i) => i < FRONT_ROW
      ? { x: x0 + i * slot, y: floorY, back: false }
      : { x: x0 + (i - FRONT_ROW) * slot + slot / 2, y: floorY - 10 * P, back: true };
    const wallBase = wallBottom + 2 * P;
    return {
      W, P, S, floorY, wallBottom, wallBase, slot, x0, deskPos, at: posAt,
      zoneX: posAt.counter, coolerX: posAt.cooler, couchX: posAt.couch, doorX: posAt.door,
      start: posAt.door, end: x,
      door: { x: posAt.door + wPx("door") / 2, y: wallBase + 2 * S },
    };
  }

  function wanderCat(force = false) {
    const g = geometryCache;
    if (!g) return false;
    if (!force && cat.goal === "sleep" && away.includes(cat.desk) && Date.now() - cat.since < 60000) return false;
    if (away.length && (force ? cat.goal !== "sleep" : Math.random() < 0.45)) {
      cat = { goal: "sleep", desk: away[Math.floor(Math.random() * away.length)], x: null, since: Date.now() };
    } else {
      const span = Math.max(60, g.couchX + wPx("couch-lavender") - g.x0);
      cat = { goal: "sit", desk: null, x: Math.round(g.x0 + Math.random() * span), since: Date.now() };
    }
    return true;
  }

  // Persistent animated walker synchronizer: maintains DOM identity across renders so CSS
  // left/top walk transitions glide smoothly and animated WebPs play uninterrupted.
  function syncWalker(key, cfg, seenKeys) {
    seenKeys.add(key);
    let rec = walkerEls.get(key);
    if (!rec) {
      const el = document.createElement("div");
      el.className = "of-walker";
      el.dataset.ofWalker = key;
      actorsEl.appendChild(el);
      rec = { el, key, clipKey: "", bodyKey: "", x: null, y: null };
      walkerEls.set(key, rec);
    }
    const { el } = rec;
    el.style.width = `${cfg.w}px`;
    el.style.height = `${cfg.h}px`;
    el.style.zIndex = String(cfg.zIndex);
    if (cfg.hoverKey) el.dataset.ofHover = cfg.hoverKey; else delete el.dataset.ofHover;
    if (cfg.agentAddr) el.dataset.ofAgent = cfg.agentAddr; else delete el.dataset.ofAgent;
    if (cfg.beadId) { el.dataset.ofBead = cfg.beadId; el.dataset.ofGoal = cfg.goalId; } else { delete el.dataset.ofBead; delete el.dataset.ofGoal; }
    if (cfg.isCat) el.dataset.ofCat = "1"; else delete el.dataset.ofCat;
    el.classList.toggle("is-interactive", Boolean(cfg.agentAddr || cfg.beadId || cfg.isCat));

    const firstMount = rec.x === null;
    if (firstMount && cfg.freshStartLeft != null && cfg.dur > 1) {
      el.style.transition = "none";
      el.style.left = `${cfg.freshStartLeft}px`;
      el.style.top = `${cfg.freshStartTop}px`;
      void el.offsetWidth;
      el.style.transition = `left ${cfg.dur}ms ease-in-out, top ${cfg.dur}ms ease-in-out`;
      el.style.left = `${cfg.left}px`;
      el.style.top = `${cfg.top}px`;
    } else {
      el.style.transition = cfg.dur > 1
        ? `left ${cfg.dur}ms ease-in-out, top ${cfg.dur}ms ease-in-out`
        : "none";
      el.style.left = `${cfg.left}px`;
      el.style.top = `${cfg.top}px`;
    }
    rec.x = cfg.left;
    rec.y = cfg.top;

    // Only rebuild inner HTML when visual content actually changes so WebPs play uninterrupted!
    if (rec.bodyKey !== cfg.bodyKey) {
      rec.bodyKey = cfg.bodyKey;
      el.innerHTML = cfg.innerHtml;
    } else if (cfg.bubbleText !== undefined) {
      const bEl = el.querySelector("[data-of-frame-text]");
      if (bEl && bEl.textContent !== cfg.bubbleText) bEl.textContent = cfg.bubbleText;
    }
  }

  let latestSnapshotAgents = [];
  let latestRemoteAgents = [];

  function renderThought() {
    if (!thoughtEl || !geometryCache) return;
    if (!hoveredKey) { thoughtEl.innerHTML = ""; return; }
    let text = "";
    let x = 0;
    let y = 0;
    const g = geometryCache;
    if (hoveredKey.startsWith("bead:")) {
      const beadId = hoveredKey.slice(5);
      for (const a of latestSnapshotAgents) {
        const b = a.children?.find((k) => k.beadId === beadId);
        if (b && kids[b.address]) {
          text = b.title;
          x = kids[b.address].x;
          y = kids[b.address].y - 38;
          break;
        }
      }
    } else {
      const a = latestSnapshotAgents.find((m) => m.address === hoveredKey);
      const pos = a && at[a.address];
      if (a && pos) {
        text = a.title || a.spaceName || "thinking…";
        x = pos.x;
        y = pos.y - HEAD * g.S - (pos.lift ?? 0);
      }
    }
    if (!text) { thoughtEl.innerHTML = ""; return; }
    const clean = text.replace(/\s+/g, " ").trim();
    const left = Math.max(4, Math.min(g.W - 268, x - 20));
    const top = Math.max(2, y - 46);
    thoughtEl.innerHTML = `<div class="of-thought" style="left:${left}px;top:${top}px;">
      <div class="of-thought-box">💭 ${esc(clean)}</div>
      <div class="of-el" style="left:16px;top:24px;width:7px;height:7px;border-radius:99px;background:#fff;border:1px solid #5b4a5e;"></div>
      <div class="of-el" style="left:22px;top:33px;width:4px;height:4px;border-radius:99px;background:#fff;border:1px solid #5b4a5e;"></div>
    </div>`;
  }

  function render() {
    if (!active || collapsed) return;
    ensureDom();
    const rectW = container.clientWidth || sceneSize.width;
    const rectH = container.clientHeight || sceneSize.height;
    const W0 = Math.max(360, rectW);
    const H = Math.max(170, Math.min(520, rectH));

    setScale(H < 210 ? 3 : H < 330 ? 4 : 6);
    const snap = buildOfficeSnapshot({
      ...lastInput,
      acknowledgedDone,
      doneFirstSeen,
    });
    const list = snap.agents;
    const remoteAgents = snap.remoteAgents;
    latestSnapshotAgents = list;
    latestRemoteAgents = remoteAgents;

    const now = Date.now();
    const curDate = new Date(now);
    const deskCount = Math.max(MIN_DESKS, list.length, ...Object.values(desk).map((i) => i + 1));
    const g = (geometryCache = geometry(W0, H, deskCount));
    const W = g.W;
    sceneEl.style.width = `${W}px`;

    seatAgents(list, g.door);
    assignCast(list);
    trackStatuses(list, now);

    const byDesk = {};
    for (const a of list) byDesk[desk[a.address]] = a;

    // Pizza party courier state
    const counter = { x: g.zoneX - 10 * S, y: g.floorY };
    const courierTrip = party ? Math.max(400, Math.hypot(counter.x - g.door.x, counter.y - g.door.y) / WALK_SPEED) : 0;
    const pizzaHere = Boolean(party && now >= party.start + courierTrip);

    // Compute target destinations
    const idle = list.filter((a) => a.status === "idle").sort((a, b) => (idleSince[a.address] ?? now) - (idleSince[b.address] ?? now));
    const nappers = pizzaHere ? [] : idle.filter((a) => now - (idleSince[a.address] ?? now) > NAP_AFTER).slice(0, COUCH_SEATS);
    const chatters = idle.filter((a) => !nappers.includes(a));
    const place = {};
    nappers.forEach((a, k) => { place[a.address] = { spot: "couch", x: g.couchX + (17 + k * 26) * S, y: g.floorY - 8 * S, face: 1 }; });
    const hub = pizzaHere
      ? { left: g.zoneX - 12 * S, right: g.zoneX + wPx("counter") + 12 * S }
      : { left: g.coolerX - 13 * S, right: g.coolerX + wPx("cooler") + 13 * S };
    chatters.forEach((a, k) => {
      const leftSide = k % 2 === 0;
      const ring = Math.floor(k / 2) * 20 * S;
      place[a.address] = { spot: pizzaHere ? "pizza" : "cooler", x: leftSide ? hub.left - ring : hub.right + ring, y: g.floorY, face: leftSide ? 1 : -1 };
    });
    for (const a of list) {
      const dp = g.deskPos(desk[a.address]);
      place[a.address] ??= { spot: "desk", x: dp.x + CHAIR.seat * S, y: dp.y, face: 1 };
    }
    away = list.filter((a) => place[a.address].spot !== "desk").map((a) => desk[a.address]);
    if (cat.goal === "sleep" && !away.includes(cat.desk)) wanderCat(true);

    // 1. Render Room & Static Wall Fixtures (rebuild only when visual key changes)
    const hour = curDate.getHours();
    const dark = lightsDown(hour);
    const when = season(curDate);
    const clockStr = fmtClock(curDate);
    const doorOpen = now < doorUntil;
    const star = [...list].sort((a, b) => (b.turns ?? 0) - (a.turns ?? 0))[0];
    const blockedNow = list.some((a) => a.status === "blocked");
    const incDays = Math.floor((now - incident) / DAY);
    const countOf = (st) => list.filter((a) => a.status === st).length;
    const nappingN = nappers.length;
    const internN = list.reduce((n, a) => n + (a.children?.length ?? 0), 0);

    const wbRows = [
      ["#4a90e0", `WORKING  ${countOf("working")}`],
      ["#4faa68", `DONE     ${countOf("done")}`],
      ["#e86a6a", `BLOCKED  ${countOf("blocked")}`],
      ["#9a93a8", `ON BREAK ${Math.max(0, countOf("idle") - nappingN)}`],
      ["#8b78d6", `NAPPING  ${nappingN}`, nappingN > 0],
      ["#e08a4f", `INTERNS  ${internN}`, internN > 0],
      ["#e8604f", "PIZZA!!", Boolean(party)],
    ];
    const roomKey = JSON.stringify([
      W, H, deskCount, hour, when, weather, clockStr, doorOpen, blockedNow, incDays,
      star?.address, star?.status, wbRows, pizzaHere,
      remoteAgents.map((r) => `${r.id}:${r.status}`),
    ]);
    if (roomKey !== lastRoomKey) {
      lastRoomKey = roomKey;
      const rail = g.wallBottom - 9 * P;
      const winH = Math.max(36, Math.min(96, rail - 44));
      const activeWeather = weather ?? (when === "winter" ? "snow" : null);
      const sSky = sky(hour);
      const base = g.wallBase + 2 * S;
      let html = `
        <div class="of-el" style="left:0;top:${rail}px;width:${W}px;height:${9 * P}px;background:#f0dcc2"></div>
        <div class="of-el" style="left:0;top:${rail - 3}px;width:${W}px;height:3px;background:#e0c7a6"></div>
        <div class="of-el" style="left:0;top:${g.wallBottom - 4}px;width:${W}px;height:4px;background:#b8906e"></div>
        <div class="of-el" style="left:0;top:${g.wallBottom}px;width:${W}px;height:${H - g.wallBottom}px;background:#dcae7e"></div>`;
      for (let x = 14; x < W; x += 28) html += `<div class="of-el" style="left:${x}px;top:${rail + 4}px;width:1px;height:${9 * P - 10}px;background:#e6cfb0"></div>`;
      for (let y = g.wallBottom + 12; y < H; y += 14) html += `<div class="of-el" style="left:0;top:${y}px;width:${W}px;height:1px;background:#cb9c6c"></div>`;
      for (let i = 0, y = g.wallBottom; y < H; i++, y += 14) {
        for (let x = (i % 2) * 60 + 20; x < W; x += 120) html += `<div class="of-el" style="left:${x}px;top:${y}px;width:1px;height:13px;background:#cb9c6c"></div>`;
      }

      const remotesView = remoteAgents.map((r) => ({ ...r, who: CAST[hashOf(r.id) % CAST.length] }));
      const specials = [
        (x) => incidentSignHtml(x + 12, 16, winH, incDays, blockedNow),
        (x) => portraitHtml(x + 18, 10, winH + 6, star ? { who: who[star.address], name: star.spaceName } : null),
        ...(remotesView.length ? [(x) => videoWallHtml(x + 4, 12, winH + 4, remotesView)] : []),
      ];
      const clockX = g.zoneX - wPx("clock-cat") - 16;
      const busy = [
        [g.doorX - 14, g.doorX + wPx("door") + (g.at.umbrellas == null ? 14 : wPx("umbrellas") + 6 * S + 14)],
        [clockX - 24, g.zoneX + 164],
      ];
      const furniture = [...WALL_FURNITURE];
      let picIdx = 0;
      let winIdx = 0;
      for (let x = 16, k = 0, side = 0; x < W - 40;) {
        const hit = busy.find(([a, b]) => x + 120 > a && x < b);
        if (hit) { x = hit[1]; continue; }
        const outside = x + 120 < g.start - 8 || x > g.end + 8;
        if (outside) {
          const fname = side++ % 2 === 0 ? furniture[0] : null;
          if (fname && (x + wPx(fname) < g.start - 8 || x > g.end + 8) && x + wPx(fname) < W - 8) {
            html += stillHtml(furniture.shift(), x, base);
            x += wPx(fname) + 16;
          } else if (x + 120 < W - 8) {
            html += windowPaneHtml(x, 18, 120, winH, sSky, activeWeather, winIdx++);
            x += 136;
          } else break;
          continue;
        }
        if (x + 120 > W - 8) break;
        if (k % 2 === 1 && specials.length) html += specials.shift()(x);
        else if (k % 5 === 4) {
          const pic = PICTURES[picIdx++ % PICTURES.length];
          html += pictureHtml(x + 60 - wPx(pic[0]) / 2, 22, pic);
        } else html += windowPaneHtml(x, 18, 120, winH, sSky, activeWeather, winIdx++);

        const gapX = x + 170;
        if (!busy.some(([a, b]) => gapX + 30 > a && gapX - 30 < b) && gapX + 30 < g.end) {
          const hang = HANGING[k % HANGING.length];
          html += stillHtml(hang, gapX - wPx(hang) / 2, hPx(hang));
        }
        k++;
        x = x + 220 > g.end - 60 ? Math.max(x + 136, g.end + 12) : x + 220;
      }

      html += doorHtml(g.doorX, g.wallBase, doorOpen);
      if (g.at.umbrellas != null) html += stillHtml("umbrellas", g.at.umbrellas, base);
      html += clockHtml(clockX, 16, clockStr);
      html += whiteboardHtml(g.zoneX, 14, wbRows);

      // Robot vacuum cruising baseboard
      const lapA = g.x0;
      const lapB = Math.max(g.x0 + 60, g.zoneX - wPx("t-roomba") - 8);
      const rSpan = Math.max(40, lapB - lapA);
      html += stillHtml("t-roomba", lapA, g.wallBottom + 8 * S, S, `z-index:3;--of-rx:${rSpan}px;--of-dur:${Math.max(20000, rSpan * 90)}ms;`, "of-anim-roomba");

      // Lounge furniture & seasonal decor
      html += stillHtml("rug", g.coolerX + wPx("cooler") / 2 - wPx("rug") / 2, g.floorY + 10 * S, S, "z-index:6;");
      html += stillHtml("counter", g.at.counter, g.floorY, S, "z-index:26;");
      if (pizzaHere) html += stillHtml("pizza-open", g.at.counter + 15 * S, g.floorY - 26 * S, S, "z-index:27;");
      html += stillHtml("cooler", g.at.cooler, g.floorY, S, "z-index:26;");
      html += stillHtml("couch-lavender", g.at.couch, g.floorY, S, "z-index:26;");
      if (g.at.lamp != null) html += stillHtml("floorlamp", g.at.lamp, g.floorY, S, "z-index:26;");
      if (g.at.tree != null) {
        html += stillHtml("cattree", g.at.tree, g.floorY, S, "z-index:26;");
        html += stillHtml("t-catbowl", g.at.tree - 6 * S, g.floorY + 5 * S, S, "z-index:26;");
        html += stillHtml("t-yarn", g.at.tree + 30 * S, g.floorY + 6 * S, S, "z-index:26;");
      }
      html += stillHtml("monstera", g.at.plantR, g.floorY, S, "z-index:26;");
      html += stillHtml(when === "winter" ? "xmastree" : "fig", g.at.plantL, g.floorY, S, "z-index:26;");
      if (when === "halloween") {
        html += stillHtml("pumpkin", g.at.plantL + 14 * S, g.floorY + 4 * S, S, "z-index:27;");
        html += stillHtml("pumpkin", g.at.plantR - 16 * S, g.floorY + 4 * S, S, "z-index:27;");
        html += stillHtml("pumpkin", g.at.couch - 22 * S, g.floorY + 4 * S, S, "z-index:27;");
      }
      if (when === "winter" || when === "newyear") html += stringLightsHtml(W, 2);
      if (when === "newyear") html += bannerHtml(W, rail - 30, "HAPPY NEW YEAR", "#a98be8");
      if (when === "valentine") html += bannerHtml(W, rail - 30, "♥ HAPPY VALENTINE'S ♥", "#f08fa8");
      if (!list.length) {
        html += `<div class="of-sign" style="left:${Math.round(W / 2 - 155)}px;top:${g.wallBottom - 36}px;">Belum ada agen aktif. Jalankan goal atau asisten!</div>`;
      }
      roomEl.innerHTML = html;
    }

    // 2. Render Dynamic Actors Layer (Persistent Walkers + Desks + Interns + Kitty + Overlays)
    const activeWalkerKeys = new Set();
    const alarmed = list.filter((a) => a.status === "blocked" && now - (blockedSince[a.address] ?? now) > ALARM_AFTER);
    const sittingDesks = new Set();

    // Update walking/seated people
    for (const a of list) {
      const target = place[a.address];
      const startPt = started ? g.door : null;
      const hadAt = Boolean(at[a.address]);
      const pos = walk(a.address, target.spot, target.x, target.y, WALK_SPEED, startPt);
      const walking = now < pos.until;
      const seated = pos.spot === "desk" && !walking;
      const dIdx = desk[a.address];
      const dPos = g.deskPos(dIdx);
      const sitting = seated && sits(a.status);
      if (sitting) sittingDesks.add(dIdx);

      const personWho = who[a.address];
      const face = walking ? Math.sign(pos.x - pos.fromX) || 1 : target.face;
      pos.face = face;
      const side = face < 0 ? "-l" : "";
      const chatting = pos.spot === "cooler" || pos.spot === "pizza";
      const napping = pos.spot === "couch";
      const st = a.status;
      const doing = walking ? `walk${side}` : chatting ? `drink${side}` : napping ? "nap"
        : st === "done" ? "cheer" : st === "blocked" ? "help" : sits(st) ? "type" : "help";
      const lift = doing === "type" ? CHAIR.rise * S : 0;
      pos.lift = lift;
      const spec = actorSpriteSpec(personWho, doing, S);
      const isAlarmed = alarmed.includes(a);
      const pal = hashOf(a.address);
      const bubbleTop = (BOX_H - HEAD) * S - 20 - lift;

      let bubbleHtml = "";
      let bubbleText = null;
      if (!walking) {
        if (pos.spot === "pizza") {
          const arr = rotate(PIZZA_CHAT, pal % PIZZA_CHAT.length);
          bubbleText = arr[frameStep % arr.length];
          bubbleHtml = `<div class="of-bubble" style="left:${(BOX_W * S) / 2 - 4}px;top:${bubbleTop}px;color:#e8604f;"><span data-of-frame-text>${esc(bubbleText)}</span></div>`;
        } else if (pos.spot === "cooler") {
          const arr = rotate(CHAT, pal % CHAT.length);
          bubbleText = arr[frameStep % arr.length];
          bubbleHtml = `<div class="of-bubble" style="left:${(BOX_W * S) / 2 - 4}px;top:${bubbleTop}px;color:#5b4a5e;"><span data-of-frame-text>${esc(bubbleText)}</span></div>`;
        } else if (napping) {
          const arr = ["z", "zZ", "zZz", "zZ"];
          bubbleText = arr[frameStep % arr.length];
          bubbleHtml = `<div class="of-bubble" style="left:${(BOX_W * S) / 2 - 4}px;top:${bubbleTop}px;color:#8b78d6;"><span data-of-frame-text>${esc(bubbleText)}</span></div>`;
        } else if (isAlarmed) {
          bubbleHtml = `<div class="of-bubble of-anim-pulse" style="left:${(BOX_W * S) / 2 - 4}px;top:${bubbleTop}px;color:#e05252;--of-min:0.5;--of-max:1;--of-dur:400ms;">HELP!!</div>`;
        } else if (st === "blocked") {
          bubbleHtml = `<div class="of-bubble of-anim-pulse" style="left:${(BOX_W * S) / 2 - 4}px;top:${bubbleTop}px;color:#e05252;--of-min:0.5;--of-max:1;--of-dur:700ms;">!</div>`;
        } else if (st === "done") {
          bubbleHtml = `<div class="of-bubble" style="left:${(BOX_W * S) / 2 - 4}px;top:${bubbleTop - 4 * S}px;color:#2f9a50;">✓</div>`;
        }
      }

      const sweaty = doing === "type" && a.workingSince && now - a.workingSince > SWEAT_AFTER;
      const sweatHtml = sweaty
        ? [0, 1].map((k) =>
          `<div class="of-el of-anim-drop" style="left:${(BOX_W / 2 + (k ? 9 : -12)) * S}px;top:0;width:${2 * S}px;height:${3 * S}px;border-radius:${2 * S}px;background:#8fd0f5;--of-y0:${(BOX_H - 46 + k * 2) * S - lift}px;--of-y1:${(BOX_H - 36 + k * 2) * S - lift}px;--of-dur:${900 + k * 300}ms"></div>`
        ).join("")
        : "";
      const bobWrap = isAlarmed && !walking ? `class="of-el of-anim-bob" style="inset:0;--of-dy:${-2 * S}px;--of-dur:300ms;"` : `class="of-el" style="inset:0;"`;
      const imgHtml = `<img class="of-el" src="${spec.src}" alt="" style="left:${spec.left}px;top:${spec.top - lift}px;width:${spec.w}px;height:${spec.h}px;" />`;

      syncWalker(`person:${a.address}`, {
        left: pos.x - (BOX_W / 2) * S,
        top: pos.y - BOX_H * S,
        w: BOX_W * S,
        h: BOX_H * S,
        dur: walking ? pos.dur : 0,
        freshStartLeft: !hadAt && startPt ? startPt.x - (BOX_W / 2) * S : null,
        freshStartTop: !hadAt && startPt ? startPt.y - BOX_H * S : null,
        zIndex: seated ? (dPos.back ? 12 : 22) : (32 + Math.round(pos.y / 10)),
        hoverKey: a.address,
        agentAddr: a.address,
        bodyKey: `${spec.src}|${lift}|${sweaty}|${isAlarmed}|${st}|${pos.spot}|${walking}`,
        bubbleText,
        innerHtml: `<div ${bobWrap}>${imgHtml}</div>${sweatHtml}${bubbleHtml}`,
      }, activeWalkerKeys);
    }

    // Update Chairs & Desks (keyed cleanly per desk)
    for (let i = 0; i < deskCount; i++) {
      const dp = g.deskPos(i);
      const a = byDesk[i];
      const sitting = sittingDesks.has(i);
      const chairName = CHAIRS[i % CHAIRS.length];
      syncWalker(`chair:${i}`, {
        left: dp.x,
        top: dp.y - hPx(chairName),
        w: wPx(chairName),
        h: hPx(chairName),
        dur: 0,
        zIndex: dp.back ? 10 : 20,
        bodyKey: `${chairName}|${S}`,
        innerHtml: stillHtml(chairName, 0, hPx(chairName)),
      }, activeWalkerKeys);

      const floor = DESK_TOP * S;
      const dx = DESK.x * S;
      const surf = floor - deskSurface(i);
      const mx = dx + DESK.monitor * S;
      const monTop = surf - hPx(MONITORS[0]) + S;
      const bellX = mx + S;
      const awayDesk = Boolean(a) && at[a.address]?.spot !== "desk";
      const st = a?.status;
      const screenSt = awayDesk ? "idle" : st;
      const doneDesk = st === "done" && !awayDesk;
      const overtime = st === "working" && a?.workingSince && now - a.workingSince > MUGS_AFTER;
      const mug = mugOf(a);

      // Monitor screen graphic
      const [sx, sy, sw, sh] = DESK.screen;
      let screenInner = "";
      let screenBg = "transparent";
      if (screenSt === "working") {
        screenInner = CODE.map((c, k) =>
          `<div class="of-el of-anim-code" style="left:${S * (k % 2 === 0 ? 2 : 4)}px;top:${S * (1.5 + 3 * k)}px;height:${S * 1.5}px;border-radius:${S}px;background:${c};--of-w0:${2 * S}px;--of-w1:${S * (17 - (k % 2) * 4)}px;--of-dur:${700 + k * 260}ms;"></div>`
        ).join("");
      } else if (screenSt === "blocked") {
        screenBg = "#5a2233";
        screenInner = `<div class="of-anim-pulse" style="color:#ff8a8a;font-size:${7 * S}px;font-weight:700;--of-min:0.4;--of-max:1;--of-dur:700ms;">!</div>`;
      } else if (screenSt === "done") {
        screenBg = "#1f4a36";
        screenInner = `<div style="color:#8af0a8;font-size:${6.5 * S}px;font-weight:700;">✓</div>`;
      } else if (awayDesk) {
        screenInner = `<div class="of-el of-anim-saver" style="left:${S * 2}px;top:${S * 6}px;width:${S * 2}px;height:${S * 2}px;border-radius:99px;background:#7fb8f0;--of-sx:${S * 17}px;"></div>`;
      }
      const screenHtml = `<div class="of-el" style="left:${mx + sx * S}px;top:${surf - sy * S}px;width:${sw * S}px;height:${sh * S}px;overflow:hidden;background:${screenBg};display:flex;align-items:center;justify-content:center;">${screenInner}</div>`;

      // Sticky branch / profile note
      const stickyHtml = a?.branch
        ? `<div class="of-sticky" style="left:${dx + 8 * S}px;top:${surf + 13 * S}px;width:${24 * S}px;height:${8 * S}px;"><span>${esc(a.branch)}</span></div>`
        : "";

      // Confetti + bell + ding on done
      let doneFxHtml = "";
      if (doneDesk) {
        let seedH = hashOf(a.address);
        doneFxHtml += `<div class="of-el of-anim-pulse" style="left:${bellX - 6 * S}px;top:${monTop - 24 * S}px;font-size:10px;font-weight:700;color:#d99a1e;--of-min:0;--of-max:1;--of-dur:640ms;">ding!</div>`;
        doneFxHtml += Array.from({ length: 16 }, (_, k) => {
          const r = ((seedH >>> (k % 24)) ^ Math.imul(k + 1, 2654435761)) >>> 0;
          const cx = (10 + (r % 70)) * S;
          return `<div class="of-el of-anim-confetti" style="left:${cx}px;top:${floor}px;width:${2 * S}px;height:${(k % 3 === 0 ? 4 : 2) * S}px;border-radius:${S / 2}px;background:${CONFETTI[k % CONFETTI.length]};--of-cy0:${-76 * S - (k % 5) * 8}px;--of-cy1:${-2 * S}px;--of-cx:${((k % 2) ? 6 : -6)}px;--of-dur:${1100 + ((r >>> 3) % 900)}ms;"></div>`;
        }).join("");
      }

      // Nameplate
      let plateHtml = "";
      if (a) {
        const dotColor = STATUS[a.status] ?? STATUS.idle;
        const tileBg = TILE_COLORS[a.spaceName] ?? "#22a99a";
        const label = a.spaceName + (a.tabName ? ` · ${a.tabName}` : "");
        const plateTop = dp.back ? monTop - 16 * S - 18 : floor + 6;
        plateHtml = `<div class="of-plate ${a.focused ? "is-focused" : ""}" style="left:${dx}px;top:${plateTop}px;max-width:${(SLOT - 8) * P}px;">
          <span class="of-plate-dot" style="background:${dotColor}"></span>
          <span class="of-plate-tile" style="background:${tileBg}">${esc((a.spaceName || "?").slice(0, 1).toUpperCase())}</span>
          <span class="of-plate-name">${esc(label)}</span>
        </div>`;
      }

      const deskHtml = [
        sitting ? stillHtml(`${chairName}-front`, 0, floor) : "",
        stillHtml(deskOf(i), dx, floor),
        stillHtml(MONITORS[i % MONITORS.length], mx, surf),
        screenHtml,
        stillHtml(TOYS[(i * 5 + 2) % TOYS.length], mx + 15 * S, monTop),
        stillHtml("t-bell", bellX, monTop, S, "", doneDesk ? "of-anim-bell" : ""),
        stillHtml("t-keyboard", dx + 2 * S, surf + S),
        stillHtml(mug, dx + 19 * S, surf + 2 * S),
        overtime ? `${stillHtml("t-mug", dx + 27 * S, surf + 3 * S)}${stillHtml(mug, dx + 23 * S, surf - 6 * S)}` : "",
        stickyHtml,
        doneFxHtml,
        plateHtml,
      ].join("");

      syncWalker(`desk:${i}`, {
        left: dp.x,
        top: dp.y - floor,
        w: SLOT * P,
        h: floor + 28,
        dur: 0,
        zIndex: dp.back ? 14 : 24,
        hoverKey: a?.address ?? null,
        agentAddr: a?.address ?? null,
        bodyKey: `${S}|${sitting}|${a?.address}|${screenSt}|${a?.focused}|${a?.tabName}|${a?.branch}|${overtime}|${mug}|${doneDesk}`,
        innerHtml: deskHtml,
      }, activeWalkerKeys);
    }

    // Interns (in_progress/blocked beads) + Graduates
    const liveBeadIds = new Set();
    for (const a of list) {
      const listKids = a.children ?? [];
      if (!listKids.length) continue;
      const dPos = g.deskPos(desk[a.address]);
      const ix0 = dPos.x + (DESK.x + 8) * S;
      const seatY = (INTERN_H - 9) * S;
      const shown = listKids.slice(0, 3);
      shown.forEach((b, idx) => {
        liveBeadIds.add(b.address);
        const iName = internOf(b.address);
        const x = ix0 + idx * 13 * S;
        kids[b.address] = { x, y: dPos.y, name: iName };
        const busy = b.status === "working";
        const stuck = b.status === "blocked";
        const imgTop = seatY - hPx(iName);
        const bobCls = busy ? "of-anim-bob" : "";
        const internInner = `
          ${stillHtml("t-stool", (INTERN_W * S - wPx("t-stool")) / 2, INTERN_H * S)}
          <div class="of-el ${bobCls}" style="inset:0;--of-dy:-1.5px;--of-dur:${260 + idx * 40}ms;">
            ${stillHtml(`${iName}-l`, (INTERN_W * S - wPx(iName)) / 2, seatY)}
          </div>
          ${busy ? stillHtml("t-laptop", -2 * S, seatY + S) : ""}
          ${stuck ? `<div class="of-bubble of-anim-pulse" style="left:${(INTERN_W * S) / 2 - 4}px;top:${imgTop - 18}px;color:#e05252;--of-min:0.5;--of-max:1;--of-dur:700ms;">!</div>` : ""}`;
        syncWalker(`intern:${b.address}`, {
          left: x,
          top: dPos.y + 3 * S - INTERN_H * S,
          w: INTERN_W * S,
          h: INTERN_H * S,
          dur: 0,
          zIndex: dPos.back ? 16 : 28,
          hoverKey: b.address,
          beadId: b.beadId,
          goalId: b.goalId,
          bodyKey: `${S}|${iName}|${busy}|${stuck}`,
          innerHtml: internInner,
        }, activeWalkerKeys);
      });
    }

    for (const [k, info] of Object.entries(kids)) {
      if (liveBeadIds.has(k)) continue;
      delete kids[k];
      if (started) {
        grads[k] = { ...info, start: now };
        scheduleNotify(GRAD_BOW + 30);
      }
    }
    for (const [k, gr] of Object.entries(grads)) {
      const capTop = INTERN_H * S - hPx(gr.name) + 5 * S;
      if (now < gr.start + GRAD_BOW) {
        syncWalker(`grad:${k}`, {
          left: gr.x,
          top: gr.y + 3 * S - INTERN_H * S,
          w: INTERN_W * S,
          h: INTERN_H * S,
          dur: 0,
          zIndex: 29,
          bodyKey: `bow|${gr.name}|${S}`,
          innerHtml: `<div class="of-el of-anim-bob" style="inset:0;--of-dy:${2 * S}px;--of-dur:900ms;">
            ${stillHtml(`${gr.name}-l`, (INTERN_W * S - wPx(gr.name)) / 2, INTERN_H * S)}
            ${stillHtml("t-gradcap", (INTERN_W * S - wPx("t-gradcap")) / 2, capTop)}
          </div>
          <div class="of-bubble" style="left:${(INTERN_W * S) / 2 - 4}px;top:${INTERN_H * S - hPx(gr.name) - 26}px;color:#5b4a5e;">🎓 thx!</div>`,
        }, activeWalkerKeys);
      } else {
        const hadGradWalk = Boolean(at[`grad:${k}`]);
        const pos = walk(`grad:${k}`, "door", g.door.x - (INTERN_W / 2) * S, g.door.y, WALK_SPEED, { x: gr.x, y: gr.y });
        if (now >= pos.until && pos.until > 0) {
          delete grads[k];
          delete at[`grad:${k}`];
          continue;
        }
        const face = Math.sign(pos.x - pos.fromX) || -1;
        syncWalker(`grad:${k}`, {
          left: pos.x,
          top: pos.y - INTERN_H * S,
          w: INTERN_W * S,
          h: INTERN_H * S,
          dur: pos.dur,
          freshStartLeft: !hadGradWalk ? gr.x : null,
          freshStartTop: !hadGradWalk ? gr.y - INTERN_H * S : null,
          zIndex: 35,
          bodyKey: `hop|${gr.name}|${face}|${S}`,
          innerHtml: `<div class="of-el of-anim-bob" style="inset:0;--of-dy:${-3 * S}px;--of-dur:240ms;">
            ${stillHtml(face < 0 ? `${gr.name}-l` : gr.name, (INTERN_W * S - wPx(gr.name)) / 2, INTERN_H * S)}
            ${stillHtml("t-gradcap", (INTERN_W * S - wPx("t-gradcap")) / 2, capTop)}
          </div>`,
        }, activeWalkerKeys);
      }
    }

    // Leaving closed workers carrying plantbox out the door
    for (const [k, lWho] of Object.entries(leaving)) {
      const pos = at[`leave:${k}`];
      if (!pos || now >= pos.until) {
        delete leaving[k];
        delete at[`leave:${k}`];
        continue;
      }
      const face = Math.sign(pos.x - pos.fromX) || -1;
      const spec = actorSpriteSpec(lWho, face < 0 ? "walk-l" : "walk", S);
      const mid = (BOX_W / 2) * S;
      const boxX = face > 0 ? mid + 3 * S : mid - 3 * S - wPx("t-plantbox");
      syncWalker(`leave:${k}`, {
        left: pos.x - (BOX_W / 2) * S,
        top: pos.y - BOX_H * S,
        w: BOX_W * S,
        h: BOX_H * S,
        dur: pos.dur,
        zIndex: 80,
        bodyKey: `leave|${spec.src}|${face}|${S}`,
        innerHtml: `<img class="of-el" src="${spec.src}" alt="" style="left:${spec.left}px;top:${spec.top}px;width:${spec.w}px;height:${spec.h}px;" />
          ${stillHtml("t-plantbox", boxX, (BOX_H - 10) * S)}`,
      }, activeWalkerKeys);
    }

    // Pizza Courier
    if (party) {
      const stay = 2500;
      const isLeaving = now >= party.start + courierTrip + stay;
      if (now < party.start + 2 * courierTrip + stay + 100) {
        if (!isLeaving) scheduleNotify(party.start + courierTrip + stay - now + 25);
        const goalPt = isLeaving ? g.door : counter;
        const hadCourier = Boolean(at["courier"]);
        const pos = walk("courier", isLeaving ? "door" : "counter", goalPt.x, goalPt.y, WALK_SPEED, g.door);
        const walking = now < pos.until;
        const face = walking ? Math.sign(pos.x - pos.fromX) || 1 : 1;
        const spec = actorSpriteSpec("courier", walking ? (face < 0 ? "walk-l" : "walk") : "stand", S);
        const mid = (BOX_W / 2) * S;
        const pxX = face > 0 ? mid + 3 * S : mid - 3 * S - wPx("t-pizzabox");
        syncWalker("courier", {
          left: pos.x - (BOX_W / 2) * S,
          top: pos.y - BOX_H * S,
          w: BOX_W * S,
          h: BOX_H * S,
          dur: walking ? pos.dur : 0,
          freshStartLeft: !hadCourier ? g.door.x - (BOX_W / 2) * S : null,
          freshStartTop: !hadCourier ? g.door.y - BOX_H * S : null,
          zIndex: 82,
          bodyKey: `courier|${spec.src}|${isLeaving}|${walking}|${face}|${S}`,
          innerHtml: `<img class="of-el" src="${spec.src}" alt="" style="left:${spec.left}px;top:${spec.top}px;width:${spec.w}px;height:${spec.h}px;" />
            ${!isLeaving ? stillHtml("t-pizzabox", pxX, (BOX_H - 10) * S) : ""}
            ${!walking ? `<div class="of-bubble" style="left:${mid - 4}px;top:${(BOX_H - HEAD) * S - 20}px;color:#e8604f;">pizza! 🍕</div>` : ""}`,
        }, activeWalkerKeys);
      }
    }

    // Office Cat
    const onDeskCat = cat.goal === "sleep" && cat.desk != null;
    const catDeskPos = onDeskCat ? g.deskPos(cat.desk) : null;
    const catX = onDeskCat ? catDeskPos.x + (DESK.x + 16) * S : (cat.x ?? g.couchX - 20 * S);
    const catY = onDeskCat ? catDeskPos.y - deskSurface(cat.desk) + 4 * S : g.floorY + 2 * S;
    const catPos = walk("cat", `${cat.goal}-${cat.desk}-${cat.since}`, catX, catY, CAT_SPEED, null);
    const catWalking = now < catPos.until;
    if (catWalking) catPos.face = Math.sign(catPos.x - catPos.fromX) || 1;
    const catSide = (catPos.face ?? 1) < 0 ? "-l" : "";
    const catDoing = (catWalking ? "walk" : onDeskCat ? "sleep" : "sit") + catSide;
    const kSpec = kittySpriteSpec(catDoing);
    const catZText = ["z", "zz", "zzz", ""][frameStep % 4];
    syncWalker("cat", {
      left: catPos.x - (CAT_W / 2) * S,
      top: catPos.y - CAT_H * S,
      w: CAT_W * S,
      h: CAT_H * S,
      dur: catWalking ? catPos.dur : 0,
      zIndex: 90,
      isCat: true,
      bodyKey: `cat|${kSpec.src}|${onDeskCat && !catWalking}|${S}`,
      bubbleText: onDeskCat && !catWalking ? catZText : undefined,
      innerHtml: `<img class="of-el" src="${kSpec.src}" alt="" style="left:${kSpec.left}px;top:${kSpec.top}px;width:${kSpec.w}px;height:${kSpec.h}px;" />
        ${onDeskCat && !catWalking ? `<div class="of-el" data-of-frame-text style="left:${(CAT_W / 2 + 12) * S}px;top:0;font-size:9px;font-weight:700;color:#8b78d6;">${esc(catZText)}</div>` : ""}`,
    }, activeWalkerKeys);

    // Night Overlay & Warm Desk/Lamp Glow + Blocked Alarm Overlay
    let nightOverlayHtml = "";
    if (dark) {
      nightOverlayHtml += `<div class="of-el" style="inset:0;width:${W}px;height:${H}px;background:#1c1440;opacity:0.42;z-index:94;pointer-events:none;"></div>`;
      if (g.at.lamp != null) {
        const lx = g.at.lamp + wPx("floorlamp") / 2;
        const ly = g.floorY - hPx("floorlamp") + 8 * S;
        nightOverlayHtml += `<div class="of-el" style="left:${lx - 34 * S}px;top:${ly - 26 * S}px;width:${68 * S}px;height:${68 * S}px;border-radius:999px;background:#ffd98a;opacity:0.16;z-index:95;pointer-events:none;"></div>`;
        nightOverlayHtml += `<div class="of-el" style="left:${lx - 18 * S}px;top:${ly - 12 * S}px;width:${36 * S}px;height:${36 * S}px;border-radius:999px;background:#ffe2a0;opacity:0.2;z-index:95;pointer-events:none;"></div>`;
      }
      for (let i = 0; i < deskCount; i++) {
        const a = byDesk[i];
        if (!a || at[a.address]?.spot !== "desk" || a.status === "idle") continue;
        const dp = g.deskPos(i);
        const mx = dp.x + (DESK.x + DESK.monitor) * S;
        const surf = dp.y - deskSurface(i);
        const [sx, sy, sw, sh] = DESK.screen;
        const glowColor = { working: "#8fc0ff", blocked: "#ff8a8a", done: "#8af0a8" }[a.status] ?? "#8fc0ff";
        nightOverlayHtml += `<div class="of-el" style="left:${mx + (sx - 8) * S}px;top:${surf - (sy + 8) * S}px;width:${(sw + 16) * S}px;height:${(sh + 16) * S}px;border-radius:${12 * S}px;background:${glowColor};opacity:0.26;z-index:95;pointer-events:none;"></div>`;
      }
    }
    if (alarmed.length) {
      const a0 = alarmed[0];
      nightOverlayHtml += alarmHtml(W, H, g.deskPos(desk[a0.address]).x + (DESK.x + 30) * S);
    }

    syncWalker("fx-overlay", {
      left: 0,
      top: 0,
      w: W,
      h: H,
      dur: 0,
      zIndex: 95,
      bodyKey: `fx|${dark}|${W}|${H}|${alarmed[0]?.address ?? ""}|${Object.keys(byDesk).map((k) => `${k}:${byDesk[k]?.status}`).join(",")}`,
      innerHtml: nightOverlayHtml,
    }, activeWalkerKeys);
    // Do not intercept pointer events on fx-overlay
    const fxRec = walkerEls.get("fx-overlay");
    if (fxRec) fxRec.el.style.pointerEvents = "none";

    // Prune stale walker elements
    for (const [k, rec] of walkerEls.entries()) {
      if (!activeWalkerKeys.has(k)) {
        rec.el.remove();
        walkerEls.delete(k);
      }
    }

    started = true;
    renderThought();
  }

  return {
    setConfig({ enabled, isCollapsed, weather: useWeather }) {
      const nextWeather = Boolean(useWeather);
      if (nextWeather !== weatherEnabled) {
        weatherEnabled = nextWeather;
        if (weatherEnabled && active && !collapsed) refreshWeather();
      }
      collapsed = Boolean(isCollapsed);
      active = Boolean(enabled);
      const shown = active && !collapsed;
      container.classList.toggle("hidden", !shown);
      if (shown) {
        ensureDom();
        startLoops();
        requestAnimationFrame(() => render());
      } else {
        stopLoops();
      }
    },
    update(nextData) {
      lastInput = { ...lastInput, ...nextData };
      if (active && !collapsed) render();
    },
    triggerCelebrate(goalId) {
      if (goalId) {
        acknowledgedDone.delete(goalId);
        doneFirstSeen.set(goalId, Date.now());
      }
      if (active && !collapsed) render();
    },
    isShown: () => active && !collapsed,
    isEnabled: () => active,
    destroy() {
      stopLoops();
      ro?.disconnect();
    },
  };
}
