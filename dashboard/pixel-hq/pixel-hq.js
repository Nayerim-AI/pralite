// Pralite Pixel HQ — Procedural Pixel-Art Engineering HQ
// Adapted with MIT License from bnhan2710/pixel-hq & SimonBystromTableCheck/herdr-mods (see ./LICENSE & ./NOTICE.md).

const U = 4;
const snap = (v) => Math.round(v / U) * U;
const rnd = (i) => {
  const v = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
  return v - Math.floor(v);
};
const esc = (s) =>
  String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

const BLOCKED_SCOWL_MS = 60 * 1000;
const IDLE_SNOOZE_MS = 120 * 1000;
const IDLE_URGE_MS = 300 * 1000;
const DONE_GRACE_MS = 18 * 60 * 1000;

const SPECIES = {
  herald: { body: "#2F3346", shade: "#22263A", eye: "#F5F1E6", badge: "#E8B04A", wings: true },
  crab: { body: "#D97757", shade: "#B5593B", eye: "#2A1A14", badge: "#F4E9DC" },
  bot: { body: "#5B6CF0", shade: "#4553C9", eye: "#DDE4FF", badge: "#F4E9DC", bot: true, screen: "#1B2140", glyph: "#DDE4FF", legs: [88, 152], legW: 30 },
  penguin: { body: "#35425E", shade: "#2E3A52", eye: "#1B2130", badge: "#F2A33A", round: true },
  arch: { body: "#3186FF", shade: "#E8743B", eye: "#14131f", badge: "#F4E9DC", arch: true, legs: [70, 126], legW: 54 },
  pi: { body: "#9B4DFF", shade: "#ED4ABF", eye: "#5AD8E6", badge: "#5AD8E6", face: "#0F0A14" },
  sheep: { body: "#F1E7D3", shade: "#4A3B33", eye: "#FFFFFF", badge: "#E8744F", face: "#4A3B33" },
};

const hexRgb = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const mixRgb = (a, b, t) =>
  "#" + hexRgb(a).map((v, i) => Math.round(v + (hexRgb(b)[i] - v) * t).toString(16).padStart(2, "0")).join("");
const ramp = (stops, t) => {
  for (let i = 1; i < stops.length; i++) {
    if (t <= stops[i][0]) return mixRgb(stops[i - 1][1], stops[i][1], (t - stops[i - 1][0]) / (stops[i][0] - stops[i - 1][0]));
  }
  return stops[stops.length - 1][1];
};

const runs = (inside, x0, x1, y0, y1, g, color) => {
  const out = [];
  for (let y = y0; y < y1; y += g) {
    let start = null;
    for (let x = x0; x <= x1 + g; x += g) {
      const on = x <= x1 && inside(x + g / 2, y + g / 2);
      if (on && start === null) start = x;
      if (!on && start !== null) {
        out.push([start, y, x - start, g + 0.4, typeof color === "function" ? color(y) : color]);
        start = null;
      }
    }
  }
  return out;
};

// Precomputed procedural pixel rects from bnhan2710/pixel-hq duck.js (Antigravity rainbow cube & OpenCode penguin)
const HEAD_L = [[0, "#F4723A"], [0.38, "#F6B03A"], [0.7, "#8FCB4F"], [1, "#52C08C"]];
const HEAD_R = [[0, "#F7803A"], [0.35, "#D6C24A"], [0.62, "#7BD07A"], [0.85, "#45B8A8"], [1, "#3186FF"]];
const TORSO = [[0, "#3186FF"], [0.55, "#35A3C4"], [1, "#52C08C"]];
const ARCH_RECTS = (() => {
  const out = [];
  for (let y = 8; y < 44; y += 3) {
    const t = (y - 8) / 36, x0 = 62 - t * 22, x1 = 182 + t * 14;
    for (let k = 0; k < 4; k++) {
      out.push([x0 + ((x1 - x0) / 4) * k, y, (x1 - x0) / 4 + 0.6, 3.6, mixRgb(mixRgb("#FF5A3C", "#FF9A4A", k / 3), "#FFB36A", t * 0.5)]);
    }
  }
  for (let y = 44; y < 134; y += 6) {
    const t = (y - 44) / 90;
    out.push([40, y, 64, 6.6, ramp(HEAD_L, t)]);
    for (let k = 0; k < 4; k++) {
      out.push([104 + k * 23, y, 23.6, 6.6, mixRgb(ramp(HEAD_R, t), ramp(HEAD_L, t), 0.35 - k * 0.1)]);
    }
  }
  out.push([104, 44, 3, 90, "#ffffff55"]);
  out.push([64, 132, 122, 10, "#3186FF"], [64, 132, 122, 3, "#6FB2FF"]);
  for (let y = 142; y < 208; y += 6) out.push([68, y, 114, 6.6, ramp(TORSO, (y - 142) / 66)]);
  const logo = [[134, 156, 8, 3, "#FC413D"], [131, 159, 14, 3, "#F5A83A"], [128, 162, 20, 3, "#9BCB4E"], [126, 165, 8, 12, "#3186FF"], [142, 165, 8, 12, "#3186FF"], [130, 165, 16, 3, "#3186FF"]];
  for (const [x, y, w, h] of logo) out.push([x - 2, y - 2, w + 4, h + 4, "#eaf6ffcc"]);
  for (const l of logo) out.push(l);
  return out;
})();

const inPenguin = (x, y) => (x - 125) ** 2 + (y - 112) ** 2 <= 92 ** 2;
const inPenguinFace = (x, y) =>
  (x - 98) ** 2 + (y - 90) ** 2 <= 40 ** 2 ||
  (x - 152) ** 2 + (y - 90) ** 2 <= 40 ** 2 ||
  ((x - 125) / 64) ** 2 + ((y - 152) / 50) ** 2 <= 1;
const PENGUIN_COAT = [[0, "#4A5B80"], [0.5, "#35425E"], [1, "#262F44"]];
const PENGUIN_RECTS = [
  ...runs(inPenguin, 30, 220, 18, 206, 5, (y) => ramp(PENGUIN_COAT, (y - 20) / 184)),
  ...runs((x, y) => inPenguin(x, y) && (x - 131) ** 2 + (y - 118) ** 2 > 92 ** 2, 30, 220, 18, 206, 5, "#6479A3"),
  ...runs((x, y) => inPenguin(x, y) && inPenguinFace(x, y), 30, 220, 40, 206, 5, (y) => (y > 178 ? "#E4DFD3" : "#F7F4EC")),
  [117, 10, 10, 12, "#4A5B80"],
  [127, 4, 8, 12, "#4A5B80"],
];
const PENGUIN_FEET = [[66, 206, 48, 12, "#F5A623"], [136, 206, 48, 12, "#F5A623"]];

const svgRect = (x, y, w, h, fill, extra = "") =>
  `<rect x="${Math.round(x * 10) / 10}" y="${Math.round(y * 10) / 10}" width="${Math.round(w * 10) / 10}" height="${Math.round(h * 10) / 10}" fill="${fill}"${extra ? " " + extra : ""}/>`;

function moodOf(status, waited = 0) {
  if (status === "working") return "stab";
  if (status === "blocked") return waited < BLOCKED_SCOWL_MS ? "angry" : "scowl";
  if (status === "done") return "happy";
  if (status === "idle") {
    if (waited >= IDLE_URGE_MS) return "urge";
    if (waited >= IDLE_SNOOZE_MS) return "snooze";
  }
  return "content";
}

export function speciesOfAgent({ kind, provider, model, profile }) {
  if (kind === "assistant") return "herald";
  const p = `${provider ?? ""} ${model ?? ""}`.toLowerCase();
  if (/hermes/.test(p)) return "herald";
  if (/claude|anthropic/.test(p)) return "crab";
  if (/codex|openai|gpt/.test(p)) return "bot";
  if (/opencode/.test(p)) return "penguin";
  if (/antigravity|agy|gemini|google/.test(p)) return "arch";
  const prof = String(profile ?? "").toLowerCase();
  if (prof === "reviewer" || prof === "architect") return "pi";
  if (prof === "coder") return "crab";
  return "sheep";
}

function renderPetSvg(mood, species, { pace = 1, still = false } = {}) {
  const sp = SPECIES[species] ?? SPECIES.crab;
  const BODY = sp.body;
  const SHADE = sp.shade;
  const EYE = sp.eye;
  const BADGE = sp.badge;
  const ROOM = 118;
  const WIDTH = ROOM + 250; // 368
  const HEIGHT = 240;

  const typing = mood === "stab";
  const waving = mood === "angry" || mood === "scowl";
  const urgent = mood === "scowl";
  const cheer = mood === "happy";
  const rest = mood === "content" || mood === "snooze" || mood === "urge";
  const snoozing = mood === "snooze";
  const urging = mood === "urge";
  const fastMs = Math.round(240 / Math.max(1, Math.min(2, pace)));

  const archEye = (x, y) => [svgRect(x, y + 5, 10, 15, EYE), svgRect(x + 25, y + 5, 10, 15, EYE), svgRect(x + 5, y, 25, 10, EYE)];
  let eyesHtml = "";
  if (sp.arch) {
    const face = cheer
      ? [svgRect(122, 80, 24, 7, EYE), svgRect(127, 73, 14, 7, EYE), svgRect(164, 80, 24, 7, EYE), svgRect(169, 73, 14, 7, EYE)]
      : urging
        ? [svgRect(122, 62, 26, 34, EYE), svgRect(162, 62, 26, 34, EYE), svgRect(126, 66, 10, 10, "#fff"), svgRect(166, 66, 10, 10, "#fff"), svgRect(198, 52, 8, 12, "#89dceb")]
        : rest
          ? [svgRect(122, 84, 26, 7, EYE), svgRect(162, 84, 26, 7, EYE)]
          : [svgRect(122, 66, 24, 32, EYE), svgRect(162, 66, 24, 32, EYE), svgRect(127, 91, 14, 7, "#2a6fdc"), svgRect(167, 91, 14, 7, "#2a6fdc"), svgRect(128, 70, 9, 9, "#fff"), svgRect(168, 70, 9, 9, "#fff")];
    eyesHtml = [...face, svgRect(116, 104, 22, 8, "#ef6a7e"), svgRect(170, 104, 22, 8, "#ef6a7e")].join("");
  } else if (sp.round) {
    const face = cheer
      ? [svgRect(84, 80, 6, 10, EYE), svgRect(102, 80, 6, 10, EYE), svgRect(88, 74, 16, 6, EYE), svgRect(144, 80, 6, 10, EYE), svgRect(162, 80, 6, 10, EYE), svgRect(148, 74, 16, 6, EYE)]
      : urging
        ? [svgRect(84, 64, 22, 30, EYE), svgRect(144, 64, 22, 30, EYE), svgRect(88, 68, 8, 8, "#fff"), svgRect(148, 68, 8, 8, "#fff"), svgRect(174, 52, 8, 12, "#89dceb")]
        : rest
          ? [svgRect(84, 84, 24, 5, EYE), svgRect(144, 84, 24, 5, EYE)]
          : [svgRect(86, 68, 20, 28, EYE), svgRect(146, 68, 20, 28, EYE), svgRect(89, 71, 8, 8, "#fff"), svgRect(149, 71, 8, 8, "#fff")];
    eyesHtml = [...face, svgRect(114, 100, 22, 7, "#F5A623"), svgRect(118, 107, 14, 6, "#E0861C"), svgRect(62, 102, 18, 8, "#F49AA8"), svgRect(170, 102, 18, 8, "#F49AA8")].join("");
  } else if (cheer) {
    eyesHtml = [...archEye(48, 52), ...archEye(157, 52)].join("");
  } else if (urging) {
    eyesHtml = [
      svgRect(52, 38, 26, 34, EYE), svgRect(152, 38, 26, 34, EYE),
      svgRect(56, 42, 10, 12, "#fff"), svgRect(156, 42, 10, 12, "#fff"),
      svgRect(194, 28, 10, 14, "#89dceb"), svgRect(196, 22, 6, 6, "#89dceb"),
    ].join("");
  } else if (rest) {
    eyesHtml = svgRect(52, 66, 36, 8, EYE) + svgRect(152, 66, 36, 8, EYE);
  } else if (sp.bot) {
    eyesHtml = [
      svgRect(64, 48, 12, 12, EYE), svgRect(76, 60, 12, 12, EYE), svgRect(88, 72, 12, 12, EYE),
      svgRect(76, 84, 12, 12, EYE), svgRect(64, 96, 12, 12, EYE),
      svgRect(120, 90, 38, 10, EYE, still ? "" : `class="phq-blink" style="--per:0.6s"`),
    ].join("");
  } else {
    eyesHtml = svgRect(55, 42, 20, 30, EYE) + svgRect(164, 42, 20, 30, EYE);
  }

  // Claws
  const [LX, RX, CW] = sp.arch ? [26, 194, 30] : sp.round ? [16, 208, 26] : [0, 225, 25];
  const leftCls = !still && typing ? `class="phq-claw-l" style="--per:${fastMs}ms"` : !still && cheer ? `class="phq-cheer-l"` : "";
  const rightCls = !still && typing ? `class="phq-claw-r" style="--per:${fastMs}ms"` : !still && waving ? `class="phq-wave" style="--per:${urgent ? 260 : 480}ms"` : !still && cheer ? `class="phq-cheer-r"` : "";
  const leftClaw = `<g ${leftCls}>${svgRect(LX, typing || rest ? 122 : cheer ? 60 : 122, CW, cheer ? 80 : 40, SHADE)}</g>`;
  const rightClaw = `<g ${rightCls}>${svgRect(RX, waving ? 55 : cheer ? 60 : 122, CW, waving ? 85 : cheer ? 80 : 40, SHADE)}</g>`;

  // Body geometry
  let bodyShape = "";
  if (sp.arch) {
    bodyShape = ARCH_RECTS.map(([x, y, w, h, c]) => svgRect(x, y, w, h, c)).join("");
  } else if (sp.round) {
    bodyShape = PENGUIN_RECTS.map(([x, y, w, h, c]) => svgRect(x, y, w, h, c)).join("");
  } else if (sp.bot) {
    bodyShape = [
      svgRect(25, 24, 200, 104, BODY), svgRect(55, 2, 56, 30, BODY), svgRect(122, 0, 64, 34, BODY), svgRect(176, 12, 40, 24, BODY),
      svgRect(25, 128, 200, 72, BODY), svgRect(40, 30, 34, 10, "#8E9CFF"),
      svgRect(46, 36, 158, 78, sp.screen), svgRect(96, 142, 58, 40, sp.screen),
      svgRect(104, 150, 8, 8, sp.glyph), svgRect(112, 158, 8, 8, sp.glyph), svgRect(104, 166, 8, 8, sp.glyph), svgRect(126, 164, 20, 6, sp.glyph),
    ].join("");
  } else {
    bodyShape = svgRect(25, 0, 200, 200, BODY);
  }
  if (sp.face) {
    bodyShape += svgRect(64, 22, 112, 88, sp.face) + svgRect(14, 40, 26, 18, sp.face) + svgRect(200, 40, 26, 18, sp.face);
  }
  if (sp.wings) {
    bodyShape += svgRect(25, 0, 200, 24, "#E8B04A") + svgRect(25, 24, 200, 6, "#B8862E") + svgRect(115, 0, 20, 24, "#F4CB6E");
    const wing = (side) => {
      const rx = (v, w) => (side < 0 ? v : 250 - v - w);
      return `<g class="${still ? "" : "phq-claw-l"}">${svgRect(rx(0, 25), 2, 25, 10, "#F5F1E6")}${svgRect(rx(5, 20), 12, 20, 10, "#F5F1E6")}${svgRect(rx(11, 14), 22, 14, 8, "#C9C3B4")}</g>`;
    };
    bodyShape += wing(-1) + wing(1);
  }
  const badgeHtml = !sp.bot && !sp.arch && !sp.round
    ? svgRect(181, 82, 6, 38, "#8C4A33") + svgRect(163, 120, 42, 56, BADGE) + svgRect(163, 120, 42, 12, "#8C4A33") + svgRect(174, 140, 20, 16, SHADE) + svgRect(170, 162, 28, 6, SHADE)
    : "";

  // Props relative to body group
  let propsHtml = "";
  if (typing) {
    const SILVER = "#c9ced6", EDGE = "#a7adb8", DECK = "#aeb4c0";
    const lid = sp.arch
      ? svgRect(120, 130, 12, 4, "#FC413D") + svgRect(116, 134, 20, 4, "#F5A83A") + svgRect(112, 138, 28, 4, "#9BCB4E") +
        svgRect(110, 142, 10, 12, "#3186FF") + svgRect(132, 142, 10, 12, "#3186FF") + svgRect(114, 142, 24, 4, "#3186FF")
      : svgRect(126, 128, 6, 4, "#ffffff") + svgRect(114, 134, 24, 4, "#ffffff") + svgRect(110, 138, 32, 12, "#ffffff") +
        svgRect(114, 150, 24, 6, "#ffffff") + svgRect(138, 138, 6, 6, SILVER);
    propsHtml = [
      svgRect(40, 56, 170, 44, "#8fd0ff", still ? `opacity="0.16"` : `opacity="0.18" class="phq-twinkle" style="--per:0.9s"`),
      svgRect(36, 100, 178, 88, SILVER), svgRect(36, 100, 178, 4, "#e6e9ee"), svgRect(36, 184, 178, 4, EDGE),
      svgRect(36, 104, 4, 80, "#d9dde3"), svgRect(210, 104, 4, 80, EDGE),
      `<g class="${still ? "" : "phq-twinkle"}" style="--per:1.4s">${lid}</g>`,
      svgRect(22, 188, 206, 10, DECK), svgRect(22, 198, 206, 4, "#8d93a0"),
    ].join("");
  } else if (waving) {
    const bar = (x) => svgRect(x, 6, 16, 52, "#F2C94C") + svgRect(x, 66, 16, 16, "#F2C94C");
    propsHtml = `<g class="${still ? "" : "phq-blink"}" style="--per:${urgent ? 280 : 560}ms">${urgent ? bar(-84) + bar(-58) : bar(-70)}</g>`;
  } else if (cheer) {
    const star = (x, y) => svgRect(x, y + 12, 36, 12, "#F2C94C") + svgRect(x + 12, y, 12, 36, "#F2C94C");
    propsHtml = `<g class="${still ? "" : "phq-twinkle"}" style="--per:420ms">${star(-80, 20)}${star(-46, 78)}</g>`;
  } else if (urging) {
    const ALARM = "#fab387", DARK = "#181825", BELL = "#f9e2af", LEG = "#b5593b";
    propsHtml = [
      `<g class="${still ? "" : "phq-bob-urge"}">`,
      svgRect(-84, 120, 52, 48, ALARM), svgRect(-78, 114, 40, 60, ALARM), svgRect(-76, 122, 36, 44, DARK),
      svgRect(-60, 132, 4, 16, BELL), svgRect(-56, 140, 12, 4, BELL), svgRect(-60, 140, 4, 4, "#ff5370"),
      svgRect(-86, 102, 18, 10, BELL), svgRect(-82, 96, 10, 6, ALARM), svgRect(-38, 102, 18, 10, BELL), svgRect(-34, 96, 10, 6, ALARM),
      svgRect(-62, 100, 12, 8, "#cdd6f4"), svgRect(-82, 172, 8, 14, LEG), svgRect(-34, 172, 8, 14, LEG),
      `</g>`,
      `<g class="${still ? "" : "phq-blink"}" style="--per:200ms">`,
      svgRect(-94, 124, 4, 14, BELL), svgRect(-102, 118, 4, 26, ALARM), svgRect(-16, 124, 4, 14, BELL), svgRect(-8, 118, 4, 26, ALARM),
      `</g>`,
    ].join("");
  } else if (snoozing) {
    const zRect = (x, y, w, col) =>
      svgRect(x, y, w, Math.max(2, Math.round(w * 0.22)), col) +
      svgRect(x + Math.round(w * 0.52), y + Math.round(w * 0.22), Math.max(2, Math.round(w * 0.26)), Math.max(2, Math.round(w * 0.26)), col) +
      svgRect(x + Math.round(w * 0.24), y + Math.round(w * 0.48), Math.max(2, Math.round(w * 0.26)), Math.max(2, Math.round(w * 0.26)), col) +
      svgRect(x, y + Math.round(w * 0.74), w, Math.max(2, Math.round(w * 0.22)), col);
    propsHtml = [
      `<g class="${still ? "" : "phq-zzz"}">${zRect(-72, 84, 16, "#b4befe")}${zRect(-52, 54, 22, "#cdd6f4")}${zRect(-28, 20, 28, "#89b4fa")}</g>`,
      svgRect(-86, 132, 56, 54, "#F4E9DC"), svgRect(-30, 142, 16, 28, "#F4E9DC"), svgRect(-76, 142, 36, 8, "#3c3836"),
    ].join("");
  } else {
    propsHtml = [
      `<g class="${still ? "" : "phq-steam"}">${svgRect(-76, 96, 8, 28, "#ffffff")}${svgRect(-56, 84, 8, 36, "#ffffff")}</g>`,
      svgRect(-86, 132, 56, 54, "#F4E9DC"), svgRect(-30, 142, 16, 28, "#F4E9DC"), svgRect(-76, 142, 36, 8, "#6B3F2A"),
    ].join("");
  }

  const legsHtml = sp.round
    ? PENGUIN_FEET.map(([x, y, w, h, c]) => svgRect(ROOM + x, y, w, h, c)).join("")
    : (sp.legs ?? [45, 90, 145, 190]).map((x) => svgRect(ROOM + x, 200, sp.legW ?? 22, 40, SHADE)).join("");

  const groupCls = still ? "" : cheer ? "phq-bob-hop" : urging ? "phq-bob-urge" : snoozing ? "phq-bob-snooze" : typing ? "phq-bob-type" : "phq-bob-rest";
  return `<svg class="phq-pet-svg" viewBox="0 0 ${WIDTH} ${HEIGHT}" shape-rendering="crispEdges">
    ${legsHtml}
    <g transform="translate(${ROOM}, 0)" class="${groupCls}">
      ${leftClaw}${rightClaw}${bodyShape}${eyesHtml}${badgeHtml}${propsHtml}
    </g>
  </svg>`;
}

// ---------------- Wall & Environment Scene Builder ----------------
const PHASES = {
  night: { sky: "#0e1226", city: "#161b36", pool: "rgba(255,255,255,0.03)", stars: true, body: "#d9cf9a" },
  dawn: { sky: "#3d2f5e", city: "#1f2342", pool: "rgba(255,217,160,0.05)", stars: false, body: "#fab387" },
  day: { sky: "#4f86c6", city: "#2d3d6b", pool: "rgba(255,255,255,0.08)", stars: false, body: "#f9e2af" },
  dusk: { sky: "#5a3358", city: "#22213f", pool: "rgba(255,179,138,0.05)", stars: false, body: "#fab387" },
};

function phaseOf(date) {
  const h = date.getHours() + date.getMinutes() / 60;
  const name = h >= 5 && h < 7.5 ? "dawn" : h >= 7.5 && h < 17.5 ? "day" : h >= 17.5 && h < 20.5 ? "dusk" : "night";
  const progress = name === "night" ? (((h - 20.5) + 24) % 24) / 8.5 : (h - 5) / 15.5;
  return { name, progress: Math.max(0, Math.min(1, progress)) };
}

function ellipseRects(cx, cy, rx, ry, color) {
  let out = "";
  for (let dy = -ry; dy < ry; dy += U) {
    const half = snap(rx * Math.sqrt(Math.max(0, 1 - ((dy + U / 2) / ry) ** 2)));
    if (half > 0) out += svgRect(cx - half, cy + dy, half * 2, U, color);
  }
  return out;
}

function computeSceneLayout(W, H) {
  W = Math.max(360, snap(W));
  H = Math.max(170, snap(H));
  const yH = snap(Math.max(92, Math.min(136, H * 0.40)));
  const base = yH - 8;
  const rackW = Math.max(64, Math.min(114, snap(W * 0.23)));
  const rackX = W - rackW - 12;
  const cw = Math.max(120, rackX - 30);
  const x0 = 38;
  const usable = Math.max(72, cw - 12 - x0);
  const two = usable >= 180;
  const gap = two ? Math.max(36, Math.min(92, snap(usable * 0.24))) : 0;
  const wA = two ? snap((usable - gap) / 2) : usable;
  const wB = two ? usable - wA - gap : 0;
  const winY = 8;
  const winH = Math.max(36, Math.min(54, snap(yH * 0.56)));
  const wins = [
    { x: x0, w: wA, seed: 1, y: winY, h: winH },
    ...(two ? [{ x: x0 + wA + gap, w: wB, seed: 4, y: winY, h: winH }] : []),
  ];
  const buildings = wins.flatMap((wn) => {
    const bw = Math.max(10, snap(wn.w / 6));
    return Array.from({ length: 6 }, (_, i) => {
      const bh = snap(12 + rnd(i + wn.seed * 7) * wn.h * 0.54);
      return { x: wn.x + i * bw, y: wn.y + wn.h - bh, w: Math.max(6, bw - 2), h: bh, i, seed: wn.seed };
    });
  });
  const cx = two ? x0 + wA + Math.floor(gap / 2) : snap(W * 0.5);
  const rr = Math.max(8, Math.min(13, two ? Math.floor(gap / 2) - 4 : 11));
  const sign = two && gap >= 44 && base - (winY + rr * 2) >= 24 ? { x: cx - 16, y: 36, w: 32, h: 28 } : null;
  const sill = winY + winH + 4;
  const bx = x0 - 2;
  const bw = Math.max(0, cw - 8 - bx);
  const board = base - sill >= 20 && bw >= 120 ? { x: bx, y: Math.max(sill + 3, base - 19), w: bw, h: 16 } : null;
  return {
    W, H, yH, base, rackX, rackW, cw, wins, buildings, two, cx, cy: 20, rr, sign, board,
    cooler: { x: cw, y: base - 54, w: 20, h: 54 },
    plant: { x: 4, y: base - 80, w: 30, h: 80 },
  };
}

function renderCornerHardware(x, w, base, isMusicPlaying, load) {
  const LIGHTS = ["#f4723a", "#f9d23c", "#8fcb4f", "#37c5d6", "#c678dd", "#f38ba8"];
  const CODE = ["#cba6f7", "#89b4fa", "#a6e3a1", "#f9e2af", "#f5c2e7", "#94e2d5"];
  const top = 14;
  const rw = w >= 64 ? snap(Math.min(28, w * 0.34)) : snap(w);
  const rh = snap(Math.min(base - top, 76));
  const rt = base - rh;
  let out = "";

  // Server rack cabinet
  out += svgRect(x - 2, rt - 2, rw + 4, rh + 2, "#0a0c1a");
  out += svgRect(x, rt, rw, rh, "#1a1f3d");
  out += svgRect(x + rw - 3, rt, 3, rh, "#12152c");
  out += svgRect(x, rt, 1, rh, "#2c3366");
  out += svgRect(x, rt, rw, 3, "#2c3366");
  out += svgRect(x + 3, rt + 4, rw - 8, 5, "#0a0d26");
  out += svgRect(x + 3, rt + 4, rw - 8, 1, "#3a4180");
  out += svgRect(x, base - 5, rw, 5, "#10132a");
  out += svgRect(x + 1, base - 1, 4, 1, "#3a3f66") + svgRect(x + rw - 5, base - 1, 4, 1, "#3a3f66");
  for (let c = 0; c < Math.floor((rw - 12) / 2); c++) {
    const h = 1 + Math.floor(rnd(c * 3 + 1) * 3);
    out += svgRect(x + 5 + c * 2, rt + 8 - h, 1, h, c % 4 === 3 ? "#f9e2af" : "#a6e3a1");
  }
  const units = Math.max(3, Math.floor((rh - 18) / 11));
  for (let k = 0; k < units; k++) {
    const uy = rt + 11 + k * 11, ux = x + 3, uw = rw - 8, kind = k % 4, ledC = LIGHTS[[2, 2, 0, 3, 2, 1][k % 6]];
    out += svgRect(ux, uy, uw, 9, "#252b52") + svgRect(ux, uy, uw, 1, "#3a4180") + svgRect(ux, uy + 8, uw, 1, "#0f1226");
    if (kind === 0) {
      for (let b = 0; b < Math.min(3, Math.floor((uw - 10) / 5)); b++) {
        out += svgRect(ux + 8 + b * 5, uy + 2, 4, 5, "#323a70") + svgRect(ux + 8 + b * 5, uy + 2, 4, 1, "#4a529a");
      }
    } else if (kind === 3) {
      for (let q = 0; q < Math.floor((uw - 10) / 3); q++) {
        const pc = rnd(k * 9 + q) > 0.5 ? "#8fcb4f" : "#f4a23a";
        out += svgRect(ux + 8 + q * 3, uy + 6, 2, 1, "#10132a");
        out += svgRect(ux + 8 + q * 3, uy + 3, 2, 3, pc, (q + k) % 3 === 0 ? `class="phq-blink" style="--per:${380 + ((q * 150) % 420)}ms"` : "");
      }
    } else {
      for (let v = 0; v < Math.floor((uw - 10) / 3); v++) out += svgRect(ux + 8 + v * 3, uy + 2, 1, 5, "#10132a");
    }
    const busy = k < load;
    out += svgRect(ux + 2, uy + 3, 3, 3, busy ? "#a6e3a1" : ledC, busy || k % 3 === 1 ? `class="phq-blink" style="--per:${busy ? 260 + k * 70 : 750 + k * 210}ms"` : "");
  }

  // Boombox sitting on top of rack
  if (w >= 64) {
    const rx = x + 3, ry = Math.max(2, rt - 11);
    out += svgRect(rx, ry + 2, 18, 9, "#313244") + svgRect(rx + 4, ry, 10, 2, "#45475a");
    out += svgRect(rx + 2, ry + 4, 4, 5, "#181825") + svgRect(rx + 3, ry + 5, 2, 3, isMusicPlaying ? "#89b4fa" : "#45475a");
    out += svgRect(rx + 12, ry + 4, 4, 5, "#181825") + svgRect(rx + 13, ry + 5, 2, 3, isMusicPlaying ? "#89b4fa" : "#45475a");
    out += svgRect(rx + 7, ry + 4, 4, 4, "#11111b") + svgRect(rx + 15, ry - 3, 1, 3, "#89b4fa");
    out += svgRect(rx + 8, ry + 2, 2, 1, isMusicPlaying ? "#a6e3a1" : "#585b70");
    if (isMusicPlaying) {
      out += `<g class="phq-twinkle" style="--per:1.4s">${svgRect(rx + 4, ry - 6, 2, 2, "#cba6f7")}${svgRect(rx + 5, ry - 9, 1, 4, "#cba6f7")}</g>`;
      out += `<g class="phq-twinkle" style="--per:1.7s">${svgRect(rx + 11, ry - 9, 2, 2, "#89b4fa")}${svgRect(rx + 12, ry - 12, 1, 4, "#89b4fa")}</g>`;
      out += svgRect(rx + 17, ry - 5, 2, 2, "#f5c2e7", `class="phq-twinkle" style="--per:1.2s"`);
    }
  }

  // Mini programmer desk + glowing monitor right of rack
  if (w >= 68) {
    const mx = x + rw + 6, mw = Math.max(24, snap(w - rw - 6)), deskY = base - 16;
    const mh = Math.max(22, Math.min(deskY - 14, Math.round(mw * 0.78)));
    const my = deskY - 10 - mh, sy = my + mh + 3;
    out += svgRect(mx - 4, my - 5, mw + 8, mh + 10, "rgba(137,180,250,0.06)");
    out += svgRect(mx - 4, deskY, mw + 8, 3, "#dfe3f2") + svgRect(mx - 4, deskY + 3, mw + 8, 1, "#9aa1c2");
    out += svgRect(mx - 2, deskY + 4, 2, base - deskY - 4, "#2a2e4a") + svgRect(mx + mw, deskY + 4, 2, base - deskY - 4, "#2a2e4a");
    out += svgRect(mx - 2, deskY + 4, mw + 4, 1, "#6fe0f0", `class="phq-twinkle" style="--per:2.2s"`);
    out += svgRect(mx - 3, my - 3, mw + 6, mh + 6, "#0a0c1a") + svgRect(mx, my, mw, mh, "#10143a");
    out += svgRect(mx + Math.floor(mw / 2) - 2, sy, 4, deskY - sy, "#0a0c1a") + svgRect(mx + Math.floor(mw / 2) - 8, deskY - 3, 16, 3, "#0a0c1a");
    out += svgRect(mx, my, mw, 4, "#232a5c") + svgRect(mx + 2, my + 1, 2, 2, "#f38ba8") + svgRect(mx + 6, my + 1, 2, 2, "#f9e2af") + svgRect(mx + 10, my + 1, 2, 2, "#a6e3a1");
    out += svgRect(mx, my + mh - 3, mw, 3, "#1d2250") + svgRect(mx + 2, my + mh - 2, 7, 1, "#89b4fa") + svgRect(mx + 11, my + mh - 2, 5, 1, "#a6e3a1", `class="phq-blink" style="--per:800ms"`);
    const rows = Math.max(2, Math.floor((mh - 10) / 4));
    for (let row = 0; row < rows; row++) {
      const ry = my + 6 + row * 4;
      let cx = mx + 4 + ((row % 3) * 3);
      for (let part = 0; part < 2; part++) {
        const pw = 4 + Math.floor(rnd(row * 7 + part * 3) * 9);
        if (cx + pw > mx + mw - 4) break;
        out += svgRect(cx, ry, pw, 2, CODE[(row + part) % CODE.length]);
        cx += pw + 2;
      }
    }
    out += svgRect(mx + 3, deskY - 2, Math.min(mw - 12, 22), 2, "#2a2f4f") + svgRect(mx + mw - 5, deskY - 4, 4, 4, "#e8e2d0");
  }
  return out;
}

function renderWallSvg(W, H, opts) {
  const Lo = computeSceneLayout(W, H);
  const now = opts.now ?? new Date();
  const ph = phaseOf(now);
  const P = PHASES[ph.name];
  let out = "";

  // Wall + baseboard
  out += svgRect(0, 0, Lo.W, Lo.yH, "#262a42") + svgRect(0, 0, Lo.W, 4, "#161827");
  out += svgRect(0, Lo.yH - 28, Lo.W, 20, "#2c3150") + svgRect(0, Lo.yH - 28, Lo.W, 3, "#363c5f") + svgRect(0, Lo.base, Lo.W, 8, "#171a2c");

  // Windows & stars
  for (const wn of Lo.wins) {
    out += svgRect(wn.x - 4, wn.y - 4, wn.w + 8, wn.h + 8, "#0c0e1c") + svgRect(wn.x, wn.y, wn.w, wn.h, P.sky);
    if (P.stars) {
      for (let i = 0; i < 6; i++) {
        out += svgRect(wn.x + 6 + (i % 4) * snap(wn.w / 4), wn.y + 4 + snap(rnd(i + wn.seed) * wn.h * 0.3), U, U, "#f5e9b0", `class="phq-twinkle" style="--per:${1400 + i * 380}ms"`);
      }
    }
  }

  // Sun / Moon arc
  const span = Lo.wins.reduce((n, wn) => n + Math.max(12, wn.w - 20), 0);
  let along = ph.progress * span;
  const sunWin = Lo.wins.find((w) => {
    const s = Math.max(12, w.w - 20);
    if (along <= s) return true;
    along -= s;
    return false;
  }) ?? Lo.wins[Lo.wins.length - 1];
  const bx = snap(sunWin.x + 10 + Math.min(along, Math.max(4, sunWin.w - 20)));
  const by = snap(sunWin.y + 10 + (1 - Math.sin(Math.PI * ph.progress)) * sunWin.h * 0.25);
  out += ellipseRects(bx, by, 8, 8, P.body);

  // City skyline buildings
  const spaceList = opts.spaces ?? [];
  Lo.buildings.forEach((b, idx) => {
    const sp = spaceList[idx] ?? null;
    const st = sp?.status ?? null;
    out += svgRect(b.x, b.y, b.w, b.h, P.city);
    if (sp?.active) out += svgRect(b.x, b.y, b.w, 2, "#89b4fa");
    const rows = Math.max(1, Math.min(3, Math.floor((b.h - 6) / 9)));
    for (let q = 0; q < rows * 2; q++) {
      const lx = b.x + 3 + (q % 2) * 7, ly = b.y + 5 + Math.floor(q / 2) * 9;
      if (lx + U > b.x + b.w - 1) continue;
      const seed = rnd(q + b.i * 13 + b.seed * 5);
      const lit = st === "working" ? seed > 0.2 : st === "blocked" ? seed > 0.5 : st ? q === 0 : P.stars ? seed > 0.62 : false;
      if (!lit) continue;
      out += svgRect(lx, ly, U, U, "#e0b94a", `class="phq-twinkle" style="--per:${st === "working" ? 700 + ((q * 137) % 500) : 2000 + q * 500}ms"`);
    }
    if (st === "blocked") out += svgRect(b.x + Math.floor(b.w / 2) - 2, b.y - 4, 4, 4, "#f38ba8", `class="phq-blink" style="--per:480ms"`);
    else if (st === "done") out += svgRect(b.x + Math.floor(b.w / 2) - 2, b.y - 4, 4, 4, "#a6e3a1");
  });

  // Window mullions & sills
  for (const wn of Lo.wins) {
    out += svgRect(wn.x + wn.w / 2 - 2, wn.y, 4, wn.h, "#0c0e1c") + svgRect(wn.x, wn.y + wn.h / 2 - 2, wn.w, 4, "#0c0e1c");
    out += svgRect(wn.x - 6, wn.y + wn.h + 4, wn.w + 12, 4, "#7e86ad");
  }

  // Analog clock
  const hand = (len, ang, c, t) => {
    let h = "";
    for (let st = 1; st <= len; st += 2) h += svgRect(Math.round(Lo.cx + Math.sin(ang) * st - t / 2), Math.round(Lo.cy - Math.cos(ang) * st - t / 2), t, t, c);
    return h;
  };
  const mins = now.getMinutes(), hrs = (now.getHours() % 12) + mins / 60;
  out += ellipseRects(Lo.cx, Lo.cy, Lo.rr, Lo.rr, "#8e94b2") + ellipseRects(Lo.cx, Lo.cy, Lo.rr - 4, Lo.rr - 4, "#d8dcee");
  out += hand(Math.max(3, Lo.rr - 5), (mins / 60) * 2 * Math.PI, "#2a2d44", 2) + hand(Math.max(2, Lo.rr - 7), (hrs / 12) * 2 * Math.PI, "#2a2d44", 3);
  out += svgRect(Lo.cx - 2, Lo.cy - 2, 4, 4, "#c0424e");

  // NEED YOU blinking sign
  if ((opts.needYou ?? 0) > 0) {
    if (Lo.sign) {
      const { x, y, w, h } = Lo.sign;
      out += svgRect(x - 2, y - 2, w + 4, h + 4, "#f38ba8", `class="phq-twinkle" style="--per:900ms"`) + svgRect(x, y, w, h, "#3b1d2b");
      out += `<text x="${x + w / 2}" y="${y + 16}" text-anchor="middle" fill="#f38ba8" font-size="13" font-weight="700" font-family="JetBrains Mono, monospace">${opts.needYou > 99 ? "99+" : opts.needYou}</text>`;
      out += `<text x="${x + w / 2}" y="${y + 24}" text-anchor="middle" fill="#f5c2e7" font-size="5.5" font-weight="700" font-family="JetBrains Mono, monospace">NEED YOU</text>`;
    } else {
      const bx2 = Lo.cx + Lo.rr - 4, by2 = Lo.cy + Lo.rr - 6;
      out += svgRect(bx2, by2, 14, 10, "#f38ba8", `class="phq-twinkle" style="--per:900ms"`);
      out += `<text x="${bx2 + 7}" y="${by2 + 8}" text-anchor="middle" fill="#2a0f16" font-size="7.5" font-weight="700" font-family="JetBrains Mono, monospace">${opts.needYou}</text>`;
    }
  }

  // Water cooler + rising bubble
  const cwx = Lo.cooler.x, cbase = Lo.base;
  out += svgRect(cwx + 2, cbase - 52, 16, 20, "#6fa8d6") + svgRect(cwx + 4, cbase - 50, 4, 10, "#a9d0ee");
  out += svgRect(cwx, cbase - 32, 20, 32, "#b7bfd6") + svgRect(cwx, cbase - 32, 20, 4, "#d3d8ea") + svgRect(cwx + 8, cbase - 24, 4, 4, "#e8744f");
  out += svgRect(cwx + 10, cbase - 36, 2, 2, "#e6f2fb", `class="phq-bubble"`);

  // Growing potted tree on left baseboard
  const shipped = Math.max(0, opts.shipped ?? 0);
  const droop = Boolean(opts.droop);
  const bark = "#6b4a32", barkHi = "#8a6444";
  const dark = droop ? "#6e7a3a" : "#2f6e3b", mid = droop ? "#7d8a40" : "#3a8247", lite = droop ? "#a3a852" : "#5fb06b";
  const px = 6, sag = droop ? 3 : 0, tx = px + 12;
  const BRANCHES = [
    [tx, -38, tx + 1, -48, 3], [tx, -28, px + 1, -34, 2], [tx + 2, -31, px + 21, -37, 2],
    [tx, -40, px + 1, -48, 2], [tx + 2, -43, px + 22, -51, 2], [tx, -48, px + 5, -58, 2], [tx + 2, -50, px + 20, -61, 2],
  ];
  const STEPS = [1, 4, 8, 13, 19, 26];
  const grown = 1 + STEPS.filter((n) => shipped >= n).length;
  out += svgRect(tx, cbase - 38, 3, 20, bark) + svgRect(tx, cbase - 38, 1, 20, barkHi) + svgRect(tx - 1, cbase - 20, 5, 4, bark);
  BRANCHES.slice(0, grown).forEach(([fx, fy, ex, ey, size], i) => {
    const ty = cbase + ey + (i ? sag * (i % 2 ? 1 : 2) : sag);
    if (i) {
      const steps = Math.max(Math.abs(ex - fx), Math.abs(ey - fy)) / 2;
      for (let k = 0; k <= steps; k++) {
        out += svgRect(Math.round(fx + ((ex - fx) * k) / steps), Math.round(cbase + fy + ((ty - cbase - fy) * k) / steps), 2, 2, bark);
      }
    }
    const cw = size === 3 ? 16 : 11, ch = size === 3 ? 12 : 9, lx = ex - Math.floor(cw / 2), ly = ty - Math.floor(ch / 2);
    out += svgRect(lx + 2, ly, cw - 4, ch, dark) + svgRect(lx, ly + 2, cw, ch - 4, dark) + svgRect(lx + 2, ly + 1, cw - 5, ch - 4, mid) + svgRect(lx + 1, ly + 3, cw - 4, ch - 6, mid);
    out += svgRect(lx + 3, ly + 1, 3, 2, lite) + svgRect(lx + cw - 6, ly + 3, 3, 2, lite);
    if (shipped >= 30 && !droop) out += svgRect(lx + 2 + ((i * 5) % Math.max(1, cw - 4)), ly + 2, 3, 3, "#f5c2e7", `class="phq-twinkle" style="--per:1600ms"`);
  });
  out += svgRect(px + 2, cbase - 18, 24, 18, "#8a5a3c") + svgRect(px, cbase - 18, 28, 4, "#a06c48") + svgRect(px + 4, cbase - 14, 20, 1, "#6f472f");

  // Server rack + mini editor + boombox
  out += renderCornerHardware(Lo.rackX, Lo.rackW, Lo.base, Boolean(opts.music), Math.max(0, opts.load ?? 0));

  // Tiled floor & window pools
  out += svgRect(0, Lo.yH, Lo.W, Lo.H - Lo.yH, "#242843");
  for (let x = 0; x < Lo.W; x += 24) out += svgRect(x, Lo.yH, 2, Lo.H - Lo.yH, "#1c1f36");
  for (let y = Lo.yH + 4; y < Lo.H; y += 24) out += svgRect(0, y, Lo.W, 2, "#1c1f36");
  for (const wn of Lo.wins) {
    for (let i = 0; i < 8; i++) out += svgRect(wn.x + i * 5, Lo.yH + 6 + i * 7, Math.round(wn.w * 0.85), 7, P.pool);
  }
  out += svgRect(0, Lo.yH, 4, Lo.H - Lo.yH, "#0d0f1a") + svgRect(Lo.W - 4, Lo.yH, 4, Lo.H - Lo.yH, "#0d0f1a") + svgRect(0, Lo.H - 4, Lo.W, 4, "#0d0f1a");

  return {
    layout: Lo,
    html: `<svg class="phq-wall-svg" viewBox="0 0 ${Lo.W} ${Lo.H}" preserveAspectRatio="none" shape-rendering="crispEdges">${out}</svg>`,
  };
}

// Derive Pixel HQ desk roster + metrics directly from Pralite live /api/state, /api/channels, /api/delegations, /api/fs/info
function deriveCompanyState({ state, channels, delegations, fsInfo, selectedGoalId, currentPage }, settledSet) {
  const goals = state?.goals ?? [];
  const beads = state?.beads ?? [];
  const runs = state?.runs ?? [];
  const now = Date.now();
  const contextTotal = Number(state?.memory?.context?.total) > 0 ? Number(state.memory.context.total) : 128000;

  const runsByGoal = new Map();
  for (const r of runs) {
    if (!runsByGoal.has(r.goal_id)) runsByGoal.set(r.goal_id, []);
    runsByGoal.get(r.goal_id).push(r);
  }
  const kidsByEpic = new Map();
  for (const b of beads) {
    const pid = b.parent_id || b.dependencies?.find((d) => d.type === "parent-child")?.depends_on_id;
    if (!pid) continue;
    if (!kidsByEpic.has(pid)) kidsByEpic.set(pid, []);
    kidsByEpic.get(pid).push(b);
  }

  const dayStart = new Date();
  dayStart.setHours(0, 0, 0, 0);
  const startMs = dayStart.getTime();
  let shippedToday = 0;
  for (const b of beads) {
    if (b.status === "closed" && (Date.parse(b.updated_at || "") || 0) >= startMs) shippedToday++;
  }
  for (const g of goals) {
    if (g.status === "done" && (Date.parse(g.updated_at || g.created_at || "") || 0) >= startMs) shippedToday++;
  }

  const agents = [];
  for (const g of goals) {
    if (settledSet.has(`goal:${g.id}`) && g.status === "done") continue;
    const gRuns = runsByGoal.get(g.id) ?? [];
    const activeRun = gRuns.find((r) => r.status === "running");
    const lastRun = activeRun ?? gRuns[0];
    const ageDone = g.status === "done" ? now - (Date.parse(g.updated_at || g.created_at) || now) : 0;
    if (g.status === "done" && ageDone > DONE_GRACE_MS) continue;

    const status =
      g.status === "done" ? "done"
      : ["needs_review", "failed", "budget_exhausted"].includes(g.status) ? "blocked"
      : (g.status === "active" && (g.running || activeRun)) ? "working"
      : "idle";

    const rawKids = kidsByEpic.get(g.epic_id) ?? [];
    const activeKids = rawKids
      .filter((b) => b.status === "in_progress" || b.status === "blocked")
      .map((b) => ({
        id: b.id,
        goalId: g.id,
        title: b.title,
        status: b.status === "blocked" ? "blocked" : "working",
        species: speciesOfAgent({ profile: g.profile, provider: lastRun?.provider, model: g.model }),
      }));

    // HP bar = Context window saturation (%) from last run tokens vs configured context budget
    let ctxPct = null;
    if (lastRun) {
      const ctxUsed = (Number(lastRun.tokens_in) || 0) + (Number(lastRun.tokens_cache_read) || 0);
      if (ctxUsed > 0) ctxPct = Math.max(5, Math.min(100, Math.round((ctxUsed / contextTotal) * 100)));
    }
    if (ctxPct == null && g.budget_tokens > 0 && g.used_tokens > 0) {
      ctxPct = Math.max(5, Math.min(100, Math.round((g.used_tokens / g.budget_tokens) * 100)));
    }

    // SP bar = Remaining budget / stamina (%)
    const spPct = g.budget_tokens > 0
      ? Math.max(0, Math.min(100, Math.round(100 - (Number(g.used_tokens || 0) / g.budget_tokens) * 100)))
      : null;

    const provider = lastRun?.provider ?? (g.model?.split("/")?.[0] || "opencode");
    const modelName = lastRun?.model || g.model || "";

    agents.push({
      address: `goal:${g.id}`,
      kind: "goal",
      goalId: g.id,
      status,
      name: g.title,
      profile: g.profile ?? "coder",
      branch: fsInfo?.branch || g.profile || "coder",
      provider,
      model: modelName.split("/").pop() || modelName,
      species: speciesOfAgent({ kind: "goal", provider, model: modelName, profile: g.profile }),
      since: activeRun ? Date.parse(activeRun.started_at) : (Date.parse(g.updated_at || g.created_at) || now),
      focused: currentPage === "goal" && g.id === selectedGoalId,
      interns: activeKids,
      jobs: activeRun ? 1 : 0,
      ctxPct,
      spPct,
      progressText: g.progress?.total ? `${g.progress.closed ?? 0}/${g.progress.total}` : "",
    });
  }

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
      profile: asst.profile ?? "asisten",
      branch: ses?.channel ?? "telegram",
      provider: ses?.provider ?? "hermes",
      model: (asst.model ?? ses?.model ?? "").split("/").pop() || "asisten",
      species: "herald",
      since: lastAt || now,
      focused: currentPage === "chat",
      interns: [],
      jobs: isFresh ? 1 : 0,
      ctxPct: Math.min(85, Math.max(8, Math.round(((ses?.messages ?? 1) * 4)))),
      spPct: null,
      progressText: ses?.open ? `${ses.messages} pesan` : "siaga",
    });
  }

  const pendingDelegations = (delegations?.list ?? []).filter((d) =>
    ["created", "pending_confirm", "running"].includes(d.status),
  );

  // Cohesive spaces for skyline buildings
  const byProfile = new Map();
  for (const a of agents) {
    const k = a.profile || "workspace";
    const prev = byProfile.get(k);
    const rank = { blocked: 4, done: 3, working: 2, idle: 1 };
    if (!prev || (rank[a.status] || 0) > (rank[prev.status] || 0)) {
      byProfile.set(k, { id: k, name: k, status: a.status, active: a.focused });
    }
  }
  const spaces = byProfile.size ? [...byProfile.values()] : [{ id: "pralite", name: "pralite", status: "idle", active: true }];

  // Board ticker items
  const events = [];
  const blockedList = agents.filter((a) => a.status === "blocked");
  const workingList = agents.filter((a) => a.status === "working");
  const doneList = agents.filter((a) => a.status === "done");
  for (const b of blockedList.slice(0, 2)) events.push({ cls: "is-blocked", text: `${b.name.toUpperCase()} NEEDS YOU` });
  for (const w of workingList.slice(0, 2)) events.push({ cls: "is-working", text: `${w.name} typing${w.progressText ? ` · ${w.progressText}` : ""}` });
  for (const d of doneList.slice(0, 2)) events.push({ cls: "is-done", text: `${d.name} ✓ shipped` });
  if (pendingDelegations.length) events.push({ cls: "is-info", text: `${pendingDelegations.length} delegasi aktif` });
  if (!events.length) events.push({ cls: "is-info", text: `HQ siap · ${shippedToday} selesai hari ini` });

  const load = agents.reduce((n, a) => n + a.interns.length + a.jobs, 0) + pendingDelegations.length;
  return {
    agents,
    spaces,
    shippedToday,
    needYou: blockedList.length,
    load,
    events,
    pendingDelegations: pendingDelegations.length,
    droop: blockedList.some((a) => now - a.since >= IDLE_URGE_MS),
  };
}

function durationShort(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h`;
}

// ---------------- Controller ----------------
export function createPixelHqController({
  container,
  onFocusGoal,
  onFocusBead,
  onFocusChat,
  onFocusDelegations,
  onOpenMemory,
  onToggleVisible,
  onHeightChange,
}) {
  let active = false;
  let collapsed = localStorage.getItem("pralite.office.collapsed") === "1";
  let musicEnabled = true;
  let musicOverride = null; // null | boolean (local boombox toggle)
  let built = false;
  let sceneEl = null;
  let wallEl = null;
  let desksEl = null;
  let boardEl = null;
  let hudEl = null;
  let resizerEl = null;
  let tipEl = null;
  let clockTimer = null;
  let ro = null;

  let sceneSize = { width: 1200, height: Number(localStorage.getItem("pralite.office.height")) || 244 };
  let lastInput = { state: null, channels: null, delegations: null, fsInfo: null, selectedGoalId: "", currentPage: "goal" };
  const settled = new Set();
  const nudgedUntil = new Map();

  function getStageContainer() {
    return container?.closest?.(".office-stage") ?? container;
  }

  function ensureDom() {
    if (built && sceneEl?.isConnected) return;
    built = true;
    container.innerHTML = `<div class="phq-scene">
      <div class="phq-wall"></div>
      <div class="phq-board" role="status" aria-label="Papan status Pixel HQ"></div>
      <div class="phq-desks"></div>
      <div class="phq-tooltip"></div>
      <div class="of-hud">
        <button type="button" data-phq-act="music" title="Nyala/matikan boombox Pixel HQ">🎵</button>
        <button type="button" data-phq-act="hide" title="Sembunyikan Pixel HQ (Ctrl+Shift+I)">Sembunyikan</button>
      </div>
      <div class="of-resizer" role="separator" title="Geser untuk ubah tinggi Pixel HQ · klik ganda untuk reset"></div>
    </div>`;
    sceneEl = container.querySelector(".phq-scene");
    wallEl = container.querySelector(".phq-wall");
    boardEl = container.querySelector(".phq-board");
    desksEl = container.querySelector(".phq-desks");
    tipEl = container.querySelector(".phq-tooltip");
    hudEl = container.querySelector(".of-hud");
    resizerEl = container.querySelector(".of-resizer");

    const stageEl = getStageContainer();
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
      const btn = ev.target.closest("button");
      if (!btn) return;
      if (btn.dataset.phqAct === "hide") onToggleVisible?.(false);
      else if (btn.dataset.phqAct === "music") {
        musicOverride = !(musicOverride ?? musicEnabled);
        render();
      }
    });

    sceneEl.addEventListener("click", (ev) => {
      const settleBtn = ev.target.closest("[data-phq-settle]");
      if (settleBtn) {
        ev.stopPropagation();
        settled.add(settleBtn.dataset.phqSettle);
        render();
        return;
      }
      const pileEl = ev.target.closest("[data-phq-pile]");
      if (pileEl) {
        ev.stopPropagation();
        const gid = pileEl.dataset.phqGoal;
        if (onOpenMemory && gid) onOpenMemory(gid);
        else if (gid) onFocusGoal?.(gid);
        return;
      }
      const internEl = ev.target.closest("[data-phq-bead]");
      if (internEl) {
        ev.stopPropagation();
        onFocusBead?.(internEl.dataset.phqGoal, internEl.dataset.phqBead);
        return;
      }
      const boomEl = ev.target.closest("[data-phq-hotspot='boombox']");
      if (boomEl) {
        musicOverride = !(musicOverride ?? musicEnabled);
        render();
        return;
      }
      const rackEl = ev.target.closest("[data-phq-hotspot='rack']");
      if (rackEl) {
        onFocusDelegations?.();
        return;
      }
      const deskEl = ev.target.closest("[data-phq-agent]");
      if (!deskEl) return;
      const addr = deskEl.dataset.phqAgent;
      if (addr === "assistant:main") {
        onFocusChat?.();
        return;
      }
      if (addr.startsWith("goal:")) {
        const gid = addr.slice(5);
        const goalObj = (lastInput.state?.goals ?? []).find((x) => x.id === gid);
        if (goalObj?.status === "done") settled.add(addr);
        else if (goalObj?.status === "active") nudgedUntil.set(addr, Date.now() + 2600);
        onFocusGoal?.(gid);
        render();
      }
    });

    sceneEl.addEventListener("pointerover", (ev) => {
      const hit = ev.target.closest("[data-phq-tip]");
      if (!hit || !tipEl) return;
      tipEl.textContent = hit.dataset.phqTip;
      const box = sceneEl.getBoundingClientRect();
      const hb = hit.getBoundingClientRect();
      const x = Math.max(8, Math.min(box.width - 288, hb.left - box.left));
      const y = Math.max(8, Math.min(box.height - 60, hb.top - box.top - 32));
      tipEl.style.left = `${Math.round(x)}px`;
      tipEl.style.top = `${Math.round(y)}px`;
      tipEl.classList.add("is-open");
    });

    sceneEl.addEventListener("pointerout", (ev) => {
      if (!tipEl) return;
      const to = ev.relatedTarget?.closest?.("[data-phq-tip]");
      if (!to) tipEl.classList.remove("is-open");
    });

    if (typeof ResizeObserver === "function") {
      ro = new ResizeObserver(() => {
        if (!active || collapsed) return;
        const nextW = container.clientWidth;
        const nextH = getStageContainer().clientHeight || container.clientHeight;
        if (nextW && nextH && (Math.abs(nextW - sceneSize.width) > 2 || Math.abs(nextH - sceneSize.height) > 2)) {
          sceneSize = { width: nextW, height: nextH };
          render();
        }
      });
      ro.observe(container);
    }
  }

  function renderDeskUnit(a, left, top, petW, petH, now) {
    const kk = (n) => Math.max(1, Math.round((n * petH) / 68));
    const ctr = Math.round(((118 + 125) / 368) * petW);
    const waited = Math.max(0, now - (a.since || now));
    const isNudged = (nudgedUntil.get(a.address) ?? 0) > now;
    const m = moodOf(isNudged ? "done" : a.status, waited);
    const isUrge = a.status === "idle" && waited >= IDLE_URGE_MS;
    const isSnooze = a.status === "idle" && waited >= IDLE_SNOOZE_MS && !isUrge;
    const hot = a.ctxPct != null && a.ctxPct >= 80;
    const full = a.ctxPct != null && a.ctxPct >= 95;

    // Office chair behind pet
    const chair = [
      `<div style="position:absolute;left:${ctr - Math.round(petW * 0.4) - kk(2)}px;top:${-kk(10)}px;width:${Math.round(petW * 0.8) + kk(4)}px;height:${Math.round(petH * 0.88)}px;border-radius:8px 8px 0 0;background:#1c1e2c;"></div>`,
      `<div style="position:absolute;left:${ctr - kk(14)}px;top:${-kk(14)}px;width:${kk(28)}px;height:${kk(10)}px;border-radius:5px 5px 0 0;background:#1c1e2c;"></div>`,
      `<div style="position:absolute;left:${ctr - kk(12)}px;top:${-kk(12)}px;width:${kk(24)}px;height:${kk(8)}px;border-radius:4px 4px 0 0;background:#4d5273;"></div>`,
      `<div style="position:absolute;left:${ctr - Math.round(petW * 0.38)}px;top:${-kk(8)}px;width:${Math.round(petW * 0.76)}px;height:${Math.round(petH * 0.84)}px;border-radius:6px 6px 0 0;background:#3c4054;"></div>`,
      `<div style="position:absolute;left:${ctr - Math.round(petW * 0.32)}px;top:0px;width:${Math.round(petW * 0.64)}px;height:${Math.round(petH * 0.68)}px;border-radius:4px 4px 0 0;background:#474c66;"></div>`,
      `<div style="position:absolute;left:${ctr - kk(2)}px;top:${Math.round(petH * 0.84) + kk(6)}px;width:${kk(4)}px;height:${kk(8)}px;background:#2b2f45;"></div>`,
      `<div style="position:absolute;left:${ctr - kk(14)}px;top:${Math.round(petH * 0.84) + kk(14)}px;width:${kk(28)}px;height:${kk(3)}px;background:#2b2f45;"></div>`,
      `<div style="position:absolute;left:${ctr - kk(15)}px;top:${Math.round(petH * 0.84) + kk(17)}px;width:${kk(4)}px;height:${kk(3)}px;background:#14172a;"></div>`,
      `<div style="position:absolute;left:${ctr + kk(11)}px;top:${Math.round(petH * 0.84) + kk(17)}px;width:${kk(4)}px;height:${kk(3)}px;background:#14172a;"></div>`,
    ].join("");

    // Cubicle dividers
    const panels = [
      `<div style="position:absolute;left:${-kk(8)}px;top:${Math.round(petH * 0.34)}px;width:${kk(5)}px;height:${Math.round(petH * 0.62)}px;background:#8b92b4;"></div>`,
      `<div style="position:absolute;left:${-kk(8)}px;top:${Math.round(petH * 0.34)}px;width:${kk(2)}px;height:${Math.round(petH * 0.62)}px;background:#aab1d2;"></div>`,
      `<div style="position:absolute;left:${petW + kk(3)}px;top:${Math.round(petH * 0.34)}px;width:${kk(5)}px;height:${Math.round(petH * 0.62)}px;background:#8b92b4;"></div>`,
      `<div style="position:absolute;left:${petW + kk(6)}px;top:${Math.round(petH * 0.34)}px;width:${kk(2)}px;height:${Math.round(petH * 0.62)}px;background:#6f7698;"></div>`,
    ].join("");

    // Steel-grey desk front panel + mouse
    const deskTop = Math.round(petH * 0.84);
    const desk = [
      `<div style="position:absolute;left:${-kk(5)}px;top:${deskTop}px;width:${petW + kk(10)}px;height:${kk(8)}px;background:#646a8c;"></div>`,
      `<div style="position:absolute;left:${-kk(5)}px;top:${deskTop}px;width:${petW + kk(10)}px;height:${kk(2)}px;background:#7a81a6;"></div>`,
      `<div style="position:absolute;left:${-kk(5)}px;top:${deskTop + kk(8)}px;width:${petW + kk(10)}px;height:${kk(2)}px;background:#454a68;"></div>`,
      `<div style="position:absolute;left:${-kk(2)}px;top:${deskTop + kk(10)}px;width:${petW + kk(4)}px;height:${kk(8)}px;background:#3b3f5a;"></div>`,
      `<div style="position:absolute;left:${ctr - kk(7)}px;top:${deskTop + kk(12)}px;width:${kk(14)}px;height:${kk(2)}px;background:#262a40;"></div>`,
      `<div style="position:absolute;left:${petW - kk(6)}px;top:${deskTop - kk(4)}px;width:${kk(6)}px;height:${kk(4)}px;border-radius:2px;background:#c9cee6;"></div>`,
    ].join("");

    // Side rack LED when running
    const sideRack = a.jobs > 0 ? `<div style="position:absolute;left:${petW + kk(2)}px;top:${Math.round(petH * 0.32)}px;width:${kk(8)}px;height:${Math.round(petH * 0.62)}px;background:#161827;border:1px solid #2e3250;">
      <div class="phq-blink" style="--per:360ms;position:absolute;left:${kk(2)}px;top:${kk(3)}px;width:${kk(4)}px;height:${Math.max(2, kk(3))}px;background:#a6e3a1;"></div>
    </div>` : "";

    // Confetti on done
    const confetti = a.status === "done" ? [
      ["#f9e2af", 0.12, "0.9s"], ["#f38ba8", 0.28, "1.3s"], ["#a6e3a1", 0.44, "1.0s"],
      ["#89b4fa", 0.60, "1.4s"], ["#cba6f7", 0.76, "1.1s"], ["#94e2d5", 0.88, "0.95s"],
    ].map(([c, fx, dur]) => `<div class="phq-confetti" style="left:${Math.round(petW * fx)}px;top:0;background:${c};--dur:${dur};--drop:${Math.round(petH * 0.6)}px;"></div>`).join("") : "";

    // Paper pile scaled to ctxPct (1 sheet per 10%, pink >= 80%, bobbing >= 95%)
    let pileHtml = "";
    if (a.ctxPct != null && a.ctxPct >= 5) {
      const sheetsCount = Math.max(1, Math.min(10, Math.ceil(a.ctxPct / 10)));
      const sh = Math.max(2, kk(2));
      const pw = kk(14);
      const pileH = sheetsCount * sh + kk(4);
      const sheets = Array.from({ length: sheetsCount }, (_, k) => {
        const bg = k >= sheetsCount - 2 && hot ? (k === sheetsCount - 1 ? "#f5b8c0" : "#f0cbd0") : (k % 2 ? "#e9e2d4" : "#f6f1e7");
        const off = ((k * 7) % 3 - 1) * 1;
        return `<div style="position:absolute;left:${1 + off}px;top:${(sheetsCount - 1 - k) * sh + 2}px;width:${pw - 2}px;height:${sh}px;background:${bg};border-bottom:1px solid #b9b19f;"></div>`;
      }).join("");
      pileHtml = `<div class="phq-pile${full ? " is-full" : ""}" data-phq-pile="1" data-phq-goal="${esc(a.goalId ?? "")}" data-phq-tip="Konteks terpakai ~${a.ctxPct}% · klik untuk buka Memori" style="left:${petW - kk(21)}px;top:${deskTop - pileH}px;width:${pw}px;height:${pileH}px;">${sheets}</div>`;
    }

    // Active bead interns sitting in front of desk
    let internsHtml = "";
    if (a.interns.length > 0) {
      const ih = Math.max(14, Math.round(petH * 0.42));
      const iw = Math.round((ih * 368) / 240);
      const topI = deskTop + kk(16) - ih;
      const shown = a.interns.slice(0, 3);
      internsHtml = `<div class="phq-interns" style="left:${kk(2)}px;top:${topI}px;">
        ${shown.map((it) => `<div class="phq-intern" style="width:${iw}px;height:${ih}px;" data-phq-bead="${esc(it.id)}" data-phq-goal="${esc(it.goalId)}" data-phq-tip="Bead ${esc(it.id)} · ${esc(it.title)}">${renderPetSvg(moodOf(it.status, 0), it.species, { still: false })}</div>`).join("")}
        ${a.interns.length > 3 ? `<span style="background:#0f111acc;color:#cdd6f4;font-size:8.5px;padding:1px 3px;">+${a.interns.length - 3}</span>` : ""}
      </div>`;
    }

    const settleBtn = a.status === "done"
      ? `<button type="button" class="phq-settle" data-phq-settle="${esc(a.address)}" title="Selesaikan & simpan meja" style="left:${-kk(3)}px;top:${-kk(10)}px;width:${kk(12)}px;height:${kk(12)}px;font-size:${Math.max(8, kk(8))}px;">✓</button>`
      : "";

    // Plate classes & HP/SP bars
    const plateCls = a.focused ? "is-focused" : a.status === "blocked" ? "is-blocked" : hot ? "is-hot" : isUrge ? "is-urge" : isSnooze ? "is-snooze" : a.status === "done" ? "is-done" : "";
    const statusSuffix = a.status === "blocked" ? " · !" : isUrge ? ` · ⏰ ${durationShort(waited)}` : isSnooze ? ` · zzz` : a.status === "working" ? ` · ${durationShort(waited)}` : "";

    const hpCol = a.ctxPct == null ? "#a6e3a1" : a.ctxPct >= 80 ? "#f38ba8" : a.ctxPct >= 60 ? "#f9e2af" : "#a6e3a1";
    const spCol = a.spPct == null ? "#89b4fa" : a.spPct <= 10 ? "#f38ba8" : a.spPct <= 30 ? "#f9e2af" : "#89b4fa";
    const vitals = (a.ctxPct != null || a.spPct != null)
      ? `<div class="phq-vitals" style="width:${Math.max(petW + 12, 74)}px;">
          ${a.ctxPct != null ? `<div class="phq-bar-track" title="Konteks ${a.ctxPct}%"><div class="phq-bar-fill" style="width:${a.ctxPct}%;background:${hpCol};"></div></div>` : ""}
          ${a.spPct != null ? `<div class="phq-bar-track" title="Sisa kuota token ${a.spPct}%"><div class="phq-bar-fill" style="width:${a.spPct}%;background:${spCol};"></div></div>` : ""}
        </div>`
      : "";

    const tipText = [
      `${a.name} (${a.profile})`,
      a.status === "working" ? "sedang mengetik" : a.status === "blocked" ? "membutuhkan tindakanmu" : a.status === "done" ? "selesai dikerjakan" : `istirahat (${durationShort(waited)})`,
      a.model || a.provider,
      a.ctxPct != null ? `Konteks ~${a.ctxPct}%` : null,
      a.spPct != null ? `Sisa budget ${a.spPct}%` : null,
      a.interns.length ? `${a.interns.length} bead aktif` : null,
    ].filter(Boolean).join(" · ");

    const deskBody = `<div class="phq-seat" style="width:${petW}px;height:${petH + kk(16)}px;">
      ${chair}${panels}
      <div class="phq-pet-slot" style="width:${petW}px;height:${petH}px;">
        ${renderPetSvg(m, a.species, { pace: 1 + Math.min(1, 0.25 * (a.interns.length + a.jobs)) })}
      </div>
      ${confetti}${desk}${sideRack}${internsHtml}${pileHtml}${settleBtn}
    </div>
    <div class="phq-plate ${plateCls}">${esc(a.name)}${esc(statusSuffix)}</div>
    <div class="phq-meta">
      <span class="phq-branch">${esc(a.branch)}</span>
      ${a.model ? `<span>· ${esc(a.model)}</span>` : ""}
    </div>
    ${vitals}`;

    return `<div class="phq-desk-wrap" data-phq-agent="${esc(a.address)}" data-phq-tip="${esc(tipText)}" style="left:${Math.round(left)}px;top:${Math.round(top)}px;width:${Math.max(petW + 18, 92)}px;">${deskBody}</div>`;
  }

  function render() {
    if (!active || collapsed || !sceneEl) return;
    const now = Date.now();
    const company = deriveCompanyState(lastInput, settled);

    // Ensure at least 1 friendly standby station if workspace has zero goals and assistant isn't alive yet
    const list = company.agents.length
      ? company.agents
      : [{
          address: "standby:hq",
          kind: "standby",
          status: "idle",
          name: "Markas Siaga",
          profile: "workspace",
          branch: lastInput.fsInfo?.branch || "main",
          provider: "opencode",
          model: lastInput.state?.model?.split("/")?.pop() || "standby",
          species: "crab",
          since: now - 30_000,
          focused: false,
          interns: [],
          jobs: 0,
          ctxPct: 12,
          spPct: 100,
        }];

    // Responsive desk sizing & staggered floor layout
    const W = Math.max(container.clientWidth || sceneSize.width, Math.max(640, list.length * 145 + 140));
    const H = Math.max(170, getStageContainer().clientHeight || container.clientHeight || sceneSize.height);
    sceneEl.style.width = `${W}px`;

    const isMusic = musicOverride ?? musicEnabled;
    const wall = renderWallSvg(W, H, {
      now: new Date(now),
      spaces: company.spaces,
      needYou: company.needYou,
      load: company.load,
      shipped: company.shippedToday,
      droop: company.droop,
      music: isMusic && (company.agents.some((a) => a.status === "working") || list.length > 0),
    });
    wallEl.innerHTML = wall.html;

    // Position ticker board along wall wainscoting if Lo.board fits
    const Lo = wall.layout;
    if (Lo.board) {
      boardEl.style.display = "flex";
      boardEl.style.left = `${Lo.board.x}px`;
      boardEl.style.top = `${Lo.board.y}px`;
      boardEl.style.width = `${Lo.board.w}px`;
      boardEl.style.height = `${Lo.board.h}px`;
      boardEl.innerHTML = `<span class="phq-board-tag">HQ</span>${company.events
        .map((e, i) => `${i > 0 ? '<span class="phq-board-sep">·</span>' : ""}<span class="phq-board-ev ${e.cls}">${esc(e.text)}</span>`)
        .join("")}`;
    } else {
      boardEl.style.display = "none";
    }

    // Update music button active state in HUD
    const musicBtn = hudEl?.querySelector("[data-phq-act='music']");
    if (musicBtn) musicBtn.style.opacity = isMusic ? "1" : "0.45";

    // Calculate grid across the tiled floor below wall.yH
    const floorTop = Lo.yH + 10;
    const floorH = Math.max(82, H - floorTop - 10);
    const rows = H >= 330 && list.length > 4 ? 2 : 1;
    const cols = Math.ceil(list.length / rows);
    const petH = Math.max(40, Math.min(58, Math.round((floorH / rows) * 0.49)));
    const petW = Math.round((petH * 368) / 240);
    const deskAreaLeft = 42;
    const deskAreaRight = Math.max(deskAreaLeft + 180, Lo.rackX - 18);
    const usableW = deskAreaRight - deskAreaLeft;
    const colW = usableW / Math.max(1, cols);
    const rowH = floorH / rows;

    const desksHtml = list
      .map((a, idx) => {
        const col = rows === 1 ? idx : idx % cols;
        const row = rows === 1 ? 0 : Math.floor(idx / cols);
        const staggerY = rows === 1 ? (idx % 2 === 1 ? 4 : 0) : (idx % 2 === 1 ? 3 : 0);
        const unitW = Math.max(petW + 18, 92);
        const cx = deskAreaLeft + col * colW + Math.max(0, (colW - unitW) / 2);
        const cy = floorTop + row * rowH + staggerY;
        return renderDeskUnit(a, cx, cy, petW, petH, now);
      })
      .join("");

    // Wall interactive hotspots (plant tree stats, boombox toggle, rack delegations)
    const hotspotsHtml = [
      `<div class="phq-hotspot" data-phq-tip="${company.shippedToday} tugas selesai hari ini · pohon Pixel HQ tumbuh seiring progres" style="left:${Lo.plant.x}px;top:${Lo.plant.y}px;width:${Lo.plant.w}px;height:${Lo.plant.h}px;"></div>`,
      `<div class="phq-hotspot" data-phq-hotspot="boombox" data-phq-tip="Boombox Pixel HQ · klik untuk toggle not musik" style="left:${Lo.rackX}px;top:4px;width:30px;height:28px;"></div>`,
      `<div class="phq-hotspot" data-phq-hotspot="rack" data-phq-tip="Server rack: ${company.load} beban aktif${company.pendingDelegations ? ` (${company.pendingDelegations} delegasi remote)` : ""} · klik untuk Delegasi" style="left:${Lo.rackX}px;top:34px;width:${Lo.rackW}px;height:${Math.max(40, Lo.yH - 36)}px;"></div>`,
    ].join("");

    desksEl.innerHTML = desksHtml + hotspotsHtml;
  }

  return {
    setConfig({ enabled, isCollapsed, music }) {
      musicEnabled = music !== false;
      collapsed = Boolean(isCollapsed);
      active = Boolean(enabled);
      const shown = active && !collapsed;
      container.classList.toggle("hidden", !shown);
      if (shown) {
        ensureDom();
        if (!clockTimer) clockTimer = setInterval(() => { if (active && !collapsed) render(); }, 15000);
        requestAnimationFrame(() => render());
      } else {
        if (clockTimer) {
          clearInterval(clockTimer);
          clockTimer = null;
        }
      }
    },
    update(nextData) {
      lastInput = { ...lastInput, ...nextData };
      if (active && !collapsed) render();
    },
    triggerCelebrate(goalId) {
      if (goalId) settled.delete(`goal:${goalId}`);
      if (active && !collapsed) render();
    },
    isShown: () => active && !collapsed,
    isEnabled: () => active,
    destroy() {
      if (clockTimer) {
        clearInterval(clockTimer);
        clockTimer = null;
      }
      ro?.disconnect();
    },
  };
}
