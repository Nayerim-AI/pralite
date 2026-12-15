// Pralite Gallery UI — terinspirasi https://herdr.dev/gallery/

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const isLightHex = (hex) => {
  const m = /^#?([0-9a-f]{6})/i.exec(String(hex || ""));
  if (!m) return false;
  const n = parseInt(m[1], 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.5;
};

const themeColorsForPreview = (themeSpec, overrides = {}) => {
  const t = themeSpec ?? {};
  const c = { ...(t.colors ?? {}), ...(overrides ?? {}) };
  const bg = c.background ?? c.bg ?? t.background ?? "#151717";
  const light = isLightHex(bg);
  const s1 = c.surface ?? c.s1 ?? (light ? "#f3f4f6" : "#1b1e23");
  const canvas = c.canvas ?? (light ? "#e7e8ec" : "#0b0c0e");
  const chrome = c.chrome ?? (light ? "#eceef2" : "#111317");
  const line = c.border ?? c.line ?? (light ? "#d4d7dd" : "#2b2f36");
  const text = c.foreground ?? c.text ?? (light ? "#1f2328" : "#e6e8ec");
  const muted = c.muted ?? (light ? "#636c76" : "#8b949e");
  const accent = c.accent ?? c.green ?? t.ansi?.[2] ?? "#7ee2a8";
  const done = c.done ?? c.green ?? t.ansi?.[2] ?? accent;
  const amber = c.working ?? c.amber ?? t.ansi?.[3] ?? "#e8b35a";
  const red = c.blocked ?? c.red ?? t.ansi?.[1] ?? "#f07a7a";
  const blue = c.blue ?? t.ansi?.[4] ?? "#7ab8f0";
  return { bg, s1, canvas, chrome, line, text, muted, accent, done, amber, red, blue, light, ansi: t.ansi ?? [] };
};

function renderLayoutPreview(layout, catalog, preferredApp) {
  const themesById = new Map(catalog.themes.map((t) => [t.id, t]));
  const themeId = typeof layout.theme === "string" ? layout.theme : layout.theme?.[preferredApp] ?? layout.theme?.dark ?? "graphite";
  const p = themeColorsForPreview(themesById.get(themeId), layout.colors);
  const surface = layout.look?.surface ?? "flat";
  const st = layout.structure ?? {};
  const side = st.sidebar ?? "left";
  const insp = st.inspector ?? "right";
  const r = Math.min(layout.look?.radius ?? 0, 8);
  const gap = Math.min(layout.look?.gap ?? 0, 6);
  const desk = layout.look?.backdrop || (surface === "flat" ? p.bg : p.canvas);
  const cols =
    side === "hidden" && insp !== "right" ? "1fr"
    : side === "hidden" && insp === "right" ? "1fr 27%"
    : side !== "hidden" && insp !== "right" ? (side === "right" ? "1fr 24%" : "24% 1fr")
    : side === "right" ? "1fr 22% 26%"
    : "22% 1fr 26%";
  const topBg = surface === "retro" ? p.accent : p.chrome;
  const topFg = surface === "retro" ? "#ffffff" : p.text;
  const paneStyle = `background:${p.bg};border:1px solid ${p.line};border-radius:${r}px;`;
  const sideStyle = `background:${surface === "islands" || surface === "retro" || surface === "glass" ? p.s1 : p.chrome};border:1px solid ${p.line};border-radius:${r}px;`;
  const stageKind = st.stage === "pokedex" || layout.id === "pokedex"
    ? "pokedex"
    : st.stage === "eva" || layout.id === "eva"
      ? "eva"
      : st.stage === "pixel-hq" || layout.id === "pixel-hq"
        ? "pixel-hq"
        : (st.stage === "office" || st.office || layout.id === "office")
          ? "office"
          : "";
  const sideBlock = side === "hidden" ? "" : stageKind === "pokedex"
    ? `<div class="mini-pane" style="background:linear-gradient(180deg,#c41e3a,#9c142b);border:1px solid #4d0815;border-right:4px solid #7a0e22;border-radius:${r}px;padding:4px;"><div style="background:#0c1713;border:2.5px solid #e6e0d0;border-radius:4px;padding:4px;display:flex;flex-direction:column;gap:3px;height:100%;"><div class="mini-line" style="width:72%;background:#2cc8ff"></div><div class="mini-line" style="width:88%;background:#d6ecb6"></div><div class="mini-line" style="width:64%;background:#9bb5a5"></div></div></div>`
    : `<div class="mini-pane" style="${sideStyle}${side === "right" ? "order:2;" : ""}"><div class="mini-line" style="width:72%;background:${p.accent}"></div><div class="mini-line" style="width:88%;background:${p.muted}"></div><div class="mini-line" style="width:64%;background:${p.muted}"></div><div class="mini-line" style="width:76%;background:${p.muted}"></div></div>`;
  const inspBlock = insp === "hidden" ? "" : `<div class="mini-pane" style="${sideStyle}${insp === "bottom" ? "grid-column:1 / -1;height:24px;" : "order:3;"}"><div class="mini-line" style="width:45%;background:${p.blue}"></div><div class="mini-line" style="width:80%;background:${p.muted}"></div><div class="mini-line" style="width:65%;background:${p.muted}"></div></div>`;
  const nbBlock = `<div class="mini-pane" style="${paneStyle}order:1;"><div class="mini-line" style="width:55%;height:5px;background:${p.text}"></div><div class="mini-card" style="background:${p.s1};border:1px solid ${p.line};border-radius:${Math.max(2, r - 2)}px;"><div class="mini-line" style="width:40%;background:${p.done}"></div><div class="mini-line" style="width:90%;background:${p.muted}"></div></div><div class="mini-card" style="background:${p.s1};border:1px solid ${p.line};border-radius:${Math.max(2, r - 2)}px;"><div class="mini-line" style="width:32%;background:${p.amber}"></div><div class="mini-line" style="width:78%;background:${p.muted}"></div></div></div>`;
  const officeStrip = stageKind === "pokedex"
    ? `<div style="position:relative;overflow:hidden;border:1px solid #4d0815;background:linear-gradient(180deg, #b81933, #9c142b);display:flex;align-items:center;gap:5px;padding:3px 6px;">
        <span style="width:12px;height:12px;border-radius:50%;background:#2cc8ff;border:2px solid #f8f2e4;flex:none;"></span>
        <span style="flex:1;height:18px;background:#0c1713;border:1px solid #2b4d3e;border-radius:3px;display:flex;align-items:center;gap:3px;padding:0 3px;">
          <span style="flex:1;height:11px;background:#d6ecb6;border-radius:2px;"></span>
          <span style="flex:1;height:11px;background:#d6ecb6;border-radius:2px;"></span>
          <span style="flex:1;height:11px;background:#ffe9c2;border-radius:2px;"></span>
        </span>
      </div>`
    : stageKind === "eva"
    ? `<div style="position:relative;overflow:hidden;border:1px solid #6b3fa0;border-top:2px solid #e0002a;background:#0f0a18;display:flex;align-items:center;justify-content:space-between;padding:2px 6px;gap:4px;">
        <span style="font-size:8px;font-weight:900;color:#f2f2f2;letter-spacing:.04em;">中央</span>
        <span style="flex:1;height:14px;border-top:1px solid #4a3670;border-bottom:1px solid #4a3670;background:linear-gradient(90deg, rgba(255,106,0,.38), rgba(154,107,214,.42), rgba(255,106,0,.35));"></span>
        <span style="display:flex;gap:3px;">
          <span style="width:12px;height:10px;border:1px solid #8fd14f;background:#0f0a18;"></span>
          <span style="width:12px;height:10px;border:1px solid #ff6a00;background:#0f0a18;"></span>
        </span>
      </div>`
    : stageKind === "pixel-hq"
      ? `<div style="position:relative;overflow:hidden;border:1px solid ${p.line};border-radius:${Math.min(r, 3)}px;background:linear-gradient(to bottom, #262a42 46%, #171a2c 46%, #171a2c 50%, #242843 50%);display:flex;align-items:flex-end;justify-content:space-around;padding:3px 6px;">
          <span style="width:15px;height:12px;background:#0e1226;border:2px solid #0c0e1c;align-self:flex-start;box-shadow:inset 4px -4px 0 #e0b94a;"></span>
          <span style="width:13px;height:11px;background:#D97757;border-bottom:3px solid #646a8c;"></span>
          <span style="width:13px;height:11px;background:#5B6CF0;border-bottom:3px solid #646a8c;"></span>
          <span style="width:15px;height:12px;background:#0e1226;border:2px solid #0c0e1c;align-self:flex-start;box-shadow:inset -4px -3px 0 #89b4fa;"></span>
          <span style="width:10px;height:18px;background:#1a1f3d;border:1px solid #3a4180;"></span>
        </div>`
      : stageKind === "office"
        ? `<div style="position:relative;overflow:hidden;border:1px solid ${p.line};border-radius:${Math.min(r, 5)}px;background:linear-gradient(to bottom, #f8ecdb 64%, #b8906e 64%, #b8906e 68%, #dcae7e 68%);display:flex;align-items:flex-end;justify-content:space-around;padding:3px 6px;">
            <span style="width:16px;height:14px;background:#9cc3e6;border:2px solid #fffaf2;border-radius:2px;align-self:flex-start;"></span>
            <span style="width:14px;height:10px;background:#7fd1b9;border:1px solid #5b4a5e;border-radius:2px;"></span>
            <span style="width:14px;height:10px;background:#f2b866;border:1px solid #5b4a5e;border-radius:2px;"></span>
            <span style="width:16px;height:14px;background:#9cc3e6;border:2px solid #fffaf2;border-radius:2px;align-self:flex-start;"></span>
            <span style="width:14px;height:10px;background:#9b8fd6;border:1px solid #5b4a5e;border-radius:2px;"></span>
          </div>`
        : "";

  const isPillBar = st.tabPills === "pills" || st.tabPills === "joined" || layout.id === "islands";
  const topBar = isPillBar
    ? `<div class="mini-top" style="background:transparent;border:0;padding:0;gap:4px;">
        <span style="padding:1px 6px;border-radius:4px;background:${p.chrome};border:1px solid ${p.line};font-weight:700;color:${p.text};">pralite</span>
        <span style="padding:1px 6px;border-radius:4px;background:${p.s1};border:1px solid ${p.accent};color:${p.accent};font-weight:600;">goal</span>
        <span style="padding:1px 6px;border-radius:4px;background:${p.s1};border:1px solid ${p.line};color:${p.muted};">chat</span>
        <span style="margin-left:auto;padding:1px 5px;border-radius:4px;background:${p.s1};border:1px solid ${p.line};color:${p.muted};">panel</span>
      </div>`
    : `<div class="mini-top" style="background:${topBg};color:${topFg};border:1px solid ${p.line};border-radius:${Math.min(r, 6)}px;">
        <span class="mini-dots"><i style="background:${p.red}"></i><i style="background:${p.amber}"></i><i style="background:${p.done}"></i></span>
        <span style="opacity:.9;font-weight:700;">pralite</span>
        <span style="margin-left:auto;width:28px;height:4px;border-radius:99px;background:${surface === "retro" ? "#fff" : p.accent};"></span>
      </div>`;

  return `<div class="mini-win" style="background:${desk};color:${p.text};gap:${Math.max(3, gap)}px;${stageKind ? "grid-template-rows:16px 32px 1fr 10px;" : ""}">
    ${topBar}
    ${officeStrip}
    <div class="mini-body" style="grid-template-columns:${cols};gap:${Math.max(3, gap)}px;">
      ${sideBlock}${nbBlock}${inspBlock}
    </div>
    <div class="mini-foot" style="background:${p.chrome};border:1px solid ${p.line};border-radius:${Math.min(r, 5)}px;color:${p.muted};opacity:${st.statusBar === false ? "0.25" : "1"}">
      <span>${esc(surface)}</span><span style="color:${p.accent}">● live</span>
    </div>
  </div>`;
}

function renderThemePreview(theme) {
  const p = themeColorsForPreview(theme);
  const ansi = (p.ansi.length >= 8 ? p.ansi.slice(0, 8) : [p.bg, p.red, p.done, p.amber, p.blue, p.accent, p.text, p.muted]);
  return `<div class="mini-theme" style="background:${p.canvas};color:${p.text};">
    <div class="mini-term" style="background:${p.bg};border:1px solid ${p.line};color:${theme.foreground};">
      <div><span style="color:${p.accent}">❯</span> pralite goal run hx-1</div>
      <div style="color:${p.done}">✓ bead hx-1.1 selesai</div>
      <div style="color:${p.amber}">■ menunggu review</div>
      <div style="background:${theme.selection};padding:1px 4px;border-radius:3px;">seleksi teks · ${esc(theme.background)}</div>
    </div>
    <div class="mini-ansi">${ansi.map((c) => `<span style="background:${c}"></span>`).join("")}</div>
  </div>`;
}

function renderModPreview(mod, enabled) {
  const miniStrip = mod.id === "pixel-hq"
    ? `<div style="height:26px;margin-bottom:6px;border:1px solid #313244;background:linear-gradient(to bottom, #262a42 48%, #171a2c 48%, #171a2c 53%, #242843 53%);display:flex;align-items:flex-end;justify-content:space-around;padding:2px 6px;">
        <span style="width:11px;height:10px;background:#D97757;border-bottom:2px solid #646a8c;"></span>
        <span style="width:11px;height:10px;background:#5B6CF0;border-bottom:2px solid #646a8c;"></span>
        <span style="width:11px;height:10px;background:#3186FF;border-bottom:2px solid #646a8c;"></span>
        <span style="width:8px;height:14px;background:#1a1f3d;border:1px solid #89b4fa;"></span>
      </div>`
    : mod.id === "office"
      ? `<div style="height:26px;margin-bottom:6px;border-radius:5px;border:1px solid var(--line);background:linear-gradient(to bottom, #f8ecdb 64%, #b8906e 64%, #b8906e 68%, #dcae7e 68%);display:flex;align-items:flex-end;justify-content:space-around;padding:2px 6px;">
          <span style="width:12px;height:10px;background:#7fd1b9;border-radius:2px;"></span>
          <span style="width:12px;height:10px;background:#f2b866;border-radius:2px;"></span>
          <span style="width:12px;height:10px;background:#9b8fd6;border-radius:2px;"></span>
        </div>`
      : mod.id === "islands-pills"
        ? `<div style="height:26px;margin-bottom:6px;border-radius:6px;background:var(--canvas);border:1px solid var(--line);display:flex;align-items:center;gap:4px;padding:0 6px;">
            <span style="height:14px;padding:0 5px;border-radius:4px;background:var(--chrome);border:1px solid var(--line);font-size:8px;line-height:12px;color:var(--text);">pralite</span>
            <span style="height:14px;padding:0 5px;border-radius:4px;background:var(--s1);border:1px solid var(--accent);font-size:8px;line-height:12px;color:var(--accent);">goal</span>
            <span style="height:14px;padding:0 5px;border-radius:4px;background:var(--s1);border:1px solid var(--line);font-size:8px;line-height:12px;color:var(--muted);">chat</span>
          </div>`
        : mod.id === "eva-deck"
          ? `<div style="height:26px;margin-bottom:6px;background:#0f0a18;border:1px solid #6b3fa0;border-top:2px solid #e0002a;display:flex;align-items:center;gap:6px;padding:0 6px;">
              <span style="font-size:9px;font-weight:900;color:#f2f2f2;">中央管制</span>
              <span style="flex:1;height:10px;border-top:1px solid #4a3670;border-bottom:1px solid #4a3670;background:linear-gradient(90deg, #ff6a0066, #9a6bd666, #ff6a0066);"></span>
              <span style="width:12px;height:12px;border:1px solid #8fd14f;background:#0a0a0a;"></span>
            </div>`
          : mod.id === "eva-hud"
            ? `<div style="height:26px;margin-bottom:6px;background:#0a0a0a;border:1px solid #3a2a55;border-top:2px solid #ff6a00;display:flex;align-items:center;gap:4px;padding:0 6px;">
                <span style="background:#ff6a00;color:#0a0a0a;font-size:8px;font-weight:700;padding:1px 5px;">OP // HUD</span>
                <span style="background:#6b3fa0;color:#e6dcf5;font-size:8px;padding:1px 5px;border-left:2px solid #ff6a00;">稼働</span>
              </div>`
            : mod.id === "pokedex-deck"
              ? `<div style="height:26px;margin-bottom:6px;background:linear-gradient(180deg, #b81933, #9c142b);border:1px solid #4d0815;display:flex;align-items:center;gap:5px;padding:0 6px;">
                  <span style="width:11px;height:11px;border-radius:50%;background:#2cc8ff;border:1.5px solid #f8f2e4;flex:none;"></span>
                  <span style="flex:1;height:15px;background:#0c1713;border:1px solid #2b4d3e;border-radius:3px;display:flex;align-items:center;gap:3px;padding:0 3px;">
                    <span style="flex:1;height:9px;background:#d6ecb6;border-radius:1px;"></span>
                    <span style="flex:1;height:9px;background:#d6ecb6;border-radius:1px;"></span>
                  </span>
                </div>`
              : mod.id === "pokedex-bezel"
                ? `<div style="height:26px;margin-bottom:6px;background:#9c142b;border:1px solid #4d0815;display:flex;align-items:center;gap:5px;padding:0 6px;">
                    <span style="background:#252a30;color:#f8f2e4;border:1px solid #14171b;font-size:8px;padding:1px 5px;border-radius:3px;">MK-I</span>
                    <span style="background:#d6ecb6;color:#173026;font-size:8px;font-weight:700;padding:1px 5px;border-radius:3px;">KANTO DEX</span>
                  </div>`
                : "";
  return `<div class="mini-mod">
    ${miniStrip}
    <div class="mini-mod-slot">slot: ${esc(mod.slot)} ${enabled ? "· terpasang" : ""}</div>
    <p>${esc(mod.description)}</p>
    <div style="display:flex;gap:6px;flex-wrap:wrap;">${mod.tags.slice(0, 3).map((t) => `<span class="gal-badge">${esc(t)}</span>`).join("")}</div>
  </div>`;
}

export function createGalleryController({ api, onApplyLook, onRunPrompt, showToast }) {
  const dlg = document.getElementById("galleryDlg");
  const detailDlg = document.getElementById("galleryDetailDlg");
  let lookData = null;
  let activeTab = "layouts"; // layouts | mods | themes | customize
  let filter = "all"; // all | builtin | custom | dark | light
  let query = "";
  let sortBy = "featured";
  let openDetail = null; // { kind, id }

  const effectiveApp = () => {
    const app = lookData?.resolved?.appearance ?? "auto";
    if (app === "light" || app === "dark") return app;
    return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
  };

  function setLook(next) {
    lookData = next;
    onApplyLook(next);
    if (dlg.open) render();
    if (detailDlg.open && openDetail) renderDetail();
  }

  function filteredItems(kind) {
    if (!lookData) return [];
    const c = lookData.catalog;
    const raw = kind === "layouts" ? c.layouts : kind === "mods" ? c.mods : c.themes;
    const themesById = new Map(c.themes.map((t) => [t.id, t]));
    const q = query.trim().toLowerCase();

    const list = raw.filter((item) => {
      if (filter === "builtin" && item.source !== "builtin") return false;
      if (filter === "custom" && item.source === "builtin") return false;
      if (filter === "dark" || filter === "light") {
        if (kind === "themes") {
          if (isLightHex(item.background) !== (filter === "light")) return false;
        } else if (kind === "layouts") {
          const tid = typeof item.theme === "string" ? item.theme : item.theme?.[filter];
          const t = themesById.get(tid);
          const light = t ? isLightHex(t.background) : false;
          if (typeof item.theme === "string" && light !== (filter === "light")) return false;
        }
      }
      if (!q) return true;
      const hay = `${item.id} ${item.title} ${item.author} ${item.description} ${(item.tags ?? []).join(" ")}`.toLowerCase();
      return hay.includes(q);
    });

    if (sortBy === "name") list.sort((a, b) => a.title.localeCompare(b.title));
    else if (sortBy === "new") list.sort((a, b) => (b.updated ?? "").localeCompare(a.updated ?? ""));
    return list;
  }

  function renderCardsHtml() {
    const items = filteredItems(activeTab);
    if (!items.length) {
      return `<div class="gal-empty">Tidak ada ${activeTab} yang cocok dengan filter saat ini.</div>`;
    }
    const app = effectiveApp();
    const activeLayout = lookData.resolved.layoutId;
    const activeTheme = lookData.resolved.variants[app]?.themeId;
    const activeMods = new Set((lookData.settings.enabledMods ?? []));

    return `<div class="gal-grid">${items
      .map((item) => {
        const isActive =
          activeTab === "layouts" ? item.id === activeLayout
          : activeTab === "themes" ? item.id === activeTheme
          : activeMods.has(item.id);
        const shot =
          activeTab === "layouts" ? renderLayoutPreview(item, lookData.catalog, app)
          : activeTab === "themes" ? renderThemePreview(item)
          : renderModPreview(item, isActive);
        const badgeText = isActive ? (activeTab === "mods" ? "terpasang" : "aktif") : item.source !== "builtin" ? item.source : item.kind;
        const p =
          activeTab === "themes" ? themeColorsForPreview(item)
          : activeTab === "layouts" ? themeColorsForPreview(lookData.catalog.themes.find((t) => t.id === (typeof item.theme === "string" ? item.theme : item.theme?.[app] ?? "graphite")), item.colors)
          : null;
        const avStyle = p ? `background:${p.bg};color:${p.accent};` : `background:var(--s2);color:var(--accent);`;
        const avText = esc(item.title.slice(0, 2).toUpperCase());

        return `<button class="gal-card ${isActive ? "active" : ""}" data-open-kind="${activeTab.slice(0, -1)}" data-open-id="${esc(item.id)}">
          <div class="gal-shot">${shot}</div>
          <div class="gal-meta">
            <span class="gal-av" style="${avStyle}">${avText}</span>
            <div class="gal-who">
              <b>${esc(item.title)}</b>
              <span>${esc(item.author)} · ${esc((item.tags ?? []).slice(0, 2).join(" · ") || item.source)}</span>
            </div>
            <span class="gal-badge ${isActive ? "on" : ""}">${esc(badgeText)}</span>
          </div>
        </button>`;
      })
      .join("")}</div>`;
  }

  function renderCustomizeHtml() {
    const r = lookData.resolved;
    const s = lookData.settings;
    const layout = lookData.catalog.layouts.find((l) => l.id === r.layoutId);
    const app = effectiveApp();
    const activeVars = r.variants[app].vars;

    const layoutOptionsHtml = layout?.options
      ? Object.entries(layout.options)
          .map(([key, def]) => {
            const cur = r.appliedOptions[key];
            if (def.kind === "switch") {
              return `<div class="cust-row">
                <div><strong>${esc(def.label)}</strong>${def.description ? `<div class="muted small">${esc(def.description)}</div>` : ""}</div>
                <div class="cust-seg">
                  <button data-opt-key="${esc(key)}" data-opt-val="true" class="${cur ? "on" : ""}">Nyala</button>
                  <button data-opt-key="${esc(key)}" data-opt-val="false" class="${!cur ? "on" : ""}">Mati</button>
                </div>
              </div>`;
            }
            return `<div class="cust-row">
              <div><strong>${esc(def.label)}</strong>${def.description ? `<div class="muted small">${esc(def.description)}</div>` : ""}</div>
              <div class="cust-seg">${def.choices.map((c) => `<button data-opt-key="${esc(key)}" data-opt-val="${esc(c.value)}" class="${cur === c.value ? "on" : ""}">${esc(c.label)}</button>`).join("")}</div>
            </div>`;
          })
          .join("")
      : `<p class="muted small">Layout ini tidak memiliki opsi khusus tambahan.</p>`;

    return `<div class="cust-grid">
      <section class="cust-card">
        <h3>Opsi Layout Aktif · ${esc(r.layoutTitle)}</h3>
        ${layoutOptionsHtml}
        <div class="cust-row">
          <div><strong>Mode Penampilan</strong><div class="muted small">Ikuti tema OS atau kunci Gelap / Terang</div></div>
          <div class="cust-seg">
            ${[["auto", "Auto"], ["dark", "Gelap"], ["light", "Terang"]].map(([v, l]) => `<button data-set-app="${v}" class="${r.appearance === v ? "on" : ""}">${l}</button>`).join("")}
          </div>
        </div>
        <div class="cust-field">
          <span>Override Tema Palet</span>
          <select id="custThemeSelect">
            <option value="">Ikut bawaan layout</option>
            ${lookData.catalog.themes.map((t) => `<option value="${esc(t.id)}" ${s.theme === t.id ? "selected" : ""}>${esc(t.title)} (${t.id})</option>`).join("")}
          </select>
        </div>
      </section>

      <section class="cust-card">
        <h3>Tipografi & Geometri</h3>
        <div class="cust-field">
          <span>Ukuran Font (${r.fontSize}px)</span>
          <input type="range" id="custFontSize" min="11" max="17" step="0.5" value="${r.fontSize}" />
        </div>
        <div class="cust-field">
          <span>Sudut Membulat / Radius (${r.radius}px)</span>
          <input type="range" id="custRadius" min="0" max="18" step="1" value="${r.radius}" />
        </div>
        <div class="cust-field">
          <span>Jarak Panel / Gap (${r.gap}px)</span>
          <input type="range" id="custGap" min="0" max="18" step="1" value="${r.gap}" />
        </div>
        <div class="cust-field">
          <span>Font Monospace</span>
          <input id="custMonoFont" value="${esc(r.monoFont)}" placeholder='"JetBrains Mono", monospace' />
        </div>
        <div class="cust-field">
          <span>Font UI / Markdown</span>
          <input id="custUiFont" value="${esc(r.uiFont)}" placeholder='"Geist", system-ui, sans-serif' />
        </div>
      </section>

      <section class="cust-card">
        <h3>Struktur Jendela</h3>
        <div class="cust-row">
          <span>Posisi Sidebar</span>
          <div class="cust-seg">
            ${[["left", "Kiri"], ["right", "Kanan"], ["hidden", "Sembunyi"]].map(([v, l]) => `<button data-set-struct="sidebar" data-struct-val="${v}" class="${r.structure.sidebar === v ? "on" : ""}">${l}</button>`).join("")}
          </div>
        </div>
        <div class="cust-row">
          <span>Posisi Inspektur</span>
          <div class="cust-seg">
            ${[["right", "Kanan"], ["bottom", "Bawah"], ["hidden", "Sembunyi"]].map(([v, l]) => `<button data-set-struct="inspector" data-struct-val="${v}" class="${r.structure.inspector === v ? "on" : ""}">${l}</button>`).join("")}
          </div>
        </div>
        <div class="cust-row">
          <span>Kepadatan</span>
          <div class="cust-seg">
            ${[["compact", "Padat"], ["comfortable", "Nyaman"], ["spacious", "Lega"]].map(([v, l]) => `<button data-set-struct="density" data-struct-val="${v}" class="${r.structure.density === v ? "on" : ""}">${l}</button>`).join("")}
          </div>
        </div>
        <div class="cust-row">
          <span>Progress Rail & Status Bar</span>
          <div class="row">
            <button data-toggle-struct="rail" class="${r.structure.rail ? "primary" : ""}">Rail ${r.structure.rail ? "On" : "Off"}</button>
            <button data-toggle-struct="statusBar" class="${r.structure.statusBar ? "primary" : ""}">Status ${r.structure.statusBar ? "On" : "Off"}</button>
          </div>
        </div>
      </section>

      <section class="cust-card">
        <h3>Override Warna & Pemulihan</h3>
        <div class="cust-colors">
          ${[["accent", "Aksen"], ["bg", "Background"], ["s1", "Surface"], ["chrome", "Chrome"], ["canvas", "Canvas"]].map(([k, lbl]) => {
            const hex = (s.colors?.[k] ?? activeVars[`--${k}`] ?? "#7ee2a8").slice(0, 7);
            return `<label class="cust-color"><input type="color" data-color-key="${k}" value="${/^#[0-9a-f]{6}$/i.test(hex) ? hex : "#7ee2a8"}" /><span>${lbl}</span><span class="muted">${esc(hex)}</span></label>`;
          })}
        </div>
        <div class="row">
          <button id="custClearColors">Hapus Override Warna</button>
          <button id="custCheckFiles">Periksa File Tema</button>
          <button id="custResetAll" class="warn">Reset ke Default Pralite</button>
        </div>
      </section>
    </div>`;
  }

  function renderShareHtml() {
    const prompt = "Baca docs/THEMING.md, lalu buatkan tema atau layout baru di .pralite/layouts/<nama>.json sesuai selera saya.";
    return `<section class="gal-share">
      <div>
        <h3>Buat & bagikan tampilan Anda</h3>
        <p>Terinspirasi Herdr Gallery: setiap tema, layout, dan mod hanyalah file JSON/CSS di <code>.pralite/</code> atau <code>~/.pralite/</code> yang langsung hidup tanpa restart.</p>
        <ol>
          <li><b>Duplikat atau suruh agen membuatkannya.</b> Pakai tombol <em>Duplikat & Ubah</em> pada kartu mana saja, atau kirim prompt di kanan ke agen Pralite.</li>
          <li><b>Edit file JSON/CSS secara langsung.</b> File watcher Pralite akan otomatis me-reload tampilan begitu file disimpan.</li>
          <li><b>Impor / ekspor antar workspace.</b> Tempel JSON tema/layout/mod di form sebelah untuk memasangnya seketika.</li>
        </ol>
      </div>
      <div class="gal-import">
        <div class="gd-agent-h"><span>SURUH AGEN MEMBUAT TAMPILAN</span><button data-copy-text="${esc(prompt)}">Copy</button></div>
        <code class="small">${esc(prompt)}</code>
        <hr style="border:0;border-top:1px solid var(--line);margin:4px 0;">
        <div class="row">
          <select id="impKind"><option value="layout">Layout JSON</option><option value="theme">Theme JSON</option><option value="mod">Mod JSON</option></select>
          <select id="impScope"><option value="workspace">Workspace (.pralite)</option><option value="global">Global (~/.pralite)</option></select>
          <input id="impId" placeholder="id opsional (mis. nord)" style="flex:1;min-width:120px;" />
        </div>
        <textarea id="impJson" placeholder='Tempel JSON tema, layout, atau mod di sini...'></textarea>
        <div class="row"><button id="impSubmit" class="primary">Impor & Pasang</button><button id="impDispatch" title="Minta agen Pralite membuat tema/layout">Minta Agen Buat</button></div>
      </div>
    </section>`;
  }

  function render() {
    if (!lookData) return;
    const c = lookData.catalog;
    const headings = {
      layouts: ["Whole new windows.", "Layout mengatur posisi panel, bentuk kartu, tipografi, dan palet sekaligus. Klik kartu untuk pratinjau atau terapkan seketika."],
      mods: ["Pieces for your window.", "Mod adalah potongan modular (timer, meteran token, overlay CRT, strip pintasan) yang bisa dipasang di atas layout mana saja."],
      themes: ["Palettes & colors.", "Palet warna terminal & antarmuka yang langsung menurunkan warna permukaan, batas, dan status secara konsisten."],
      customize: ["Your look.", "Sesuaikan opsi layout aktif, ukuran font, sudut membulat, tata letak kolom, atau kembalikan ke bawaan aman."],
    };
    const [hSub, hDesc] = headings[activeTab];
    const errsHtml = c.errors.length
      ? `<div class="gal-errbox"><strong>${c.errors.length} file kustom bermasalah</strong> (diabaikan agar dashboard tetap aman):<br>${c.errors.map((e) => `<code>${esc(e.file)}</code> — ${esc(e.error)}`).join("<br>")}</div>`
      : "";

    const barHtml =
      activeTab === "customize"
        ? ""
        : `<div class="gal-bar">
            <div class="gal-filters" role="tablist">
              ${[
                ["all", "Semua"],
                ["builtin", "Bawaan"],
                ["custom", "Kustom"],
                ...(activeTab !== "mods" ? [["dark", "Gelap"], ["light", "Terang"]] : []),
              ]
                .map(([k, lbl]) => `<button data-gal-filter="${k}" class="${filter === k ? "on" : ""}">${lbl}</button>`)
                .join("")}
            </div>
            <div class="gal-tools">
              <div class="gal-search"><span>/</span><input id="galQuery" value="${esc(query)}" placeholder="Cari ${activeTab}..." autocomplete="off" /></div>
              <select id="galSort">
                <option value="featured" ${sortBy === "featured" ? "selected" : ""}>Pilihan</option>
                <option value="new" ${sortBy === "new" ? "selected" : ""}>Terbaru</option>
                <option value="name" ${sortBy === "name" ? "selected" : ""}>Nama A–Z</option>
              </select>
            </div>
          </div>`;

    dlg.innerHTML = `<div class="gal-topbar">
        <div class="crumb"><strong>Galeri Pralite</strong><span>·</span><span>${esc(lookData.resolved.layoutTitle)}</span><span class="muted">(${esc(lookData.resolved.variants[effectiveApp()].themeId)})</span></div>
        <div class="actions">
          <button id="galCycleBtn" title="Ganti layout berikutnya (Ctrl+Shift+L)">Ganti Cepat</button>
          <button id="galResetBtn" title="Reset tampilan (Ctrl+Alt+Shift+Esc)">Reset</button>
          <button id="galCloseBtn">Tutup (Esc)</button>
        </div>
      </div>
      <div class="gal-wrap">
        <header class="gal-hero">
          <h2>Galeri<span>${esc(hSub)}</span></h2>
          <p>${esc(hDesc)}</p>
        </header>
        <div class="gal-types" role="tablist">
          <button data-gal-tab="layouts" class="${activeTab === "layouts" ? "on" : ""}">Layouts <i>${c.layouts.length}</i></button>
          <button data-gal-tab="mods" class="${activeTab === "mods" ? "on" : ""}">Mods <i>${c.mods.length}</i></button>
          <button data-gal-tab="themes" class="${activeTab === "themes" ? "on" : ""}">Themes <i>${c.themes.length}</i></button>
          <button data-gal-tab="customize" class="${activeTab === "customize" ? "on" : ""}">Atur <i>${lookData.resolved.enabledMods.length}</i></button>
        </div>
        ${errsHtml}
        ${barHtml}
        ${activeTab === "customize" ? renderCustomizeHtml() : renderCardsHtml()}
        ${renderShareHtml()}
      </div>`;
  }

  function renderDetail() {
    if (!openDetail || !lookData) return;
    const { kind, id } = openDetail;
    const c = lookData.catalog;
    const item =
      kind === "layout" ? c.layouts.find((x) => x.id === id)
      : kind === "theme" ? c.themes.find((x) => x.id === id)
      : c.mods.find((x) => x.id === id);
    if (!item) { detailDlg.close(); return; }

    const app = effectiveApp();
    const isActive =
      kind === "layout" ? lookData.resolved.layoutId === item.id
      : kind === "theme" ? lookData.resolved.variants[app].themeId === item.id
      : (lookData.settings.enabledMods ?? []).includes(item.id);
    const preview =
      kind === "layout" ? renderLayoutPreview(item, c, app)
      : kind === "theme" ? renderThemePreview(item)
      : renderModPreview(item, isActive);

    const p =
      kind === "theme" ? themeColorsForPreview(item)
      : kind === "layout" ? themeColorsForPreview(c.themes.find((t) => t.id === (typeof item.theme === "string" ? item.theme : item.theme?.[app] ?? "graphite")), item.colors)
      : null;
    const swatches = p ? [
      ["bg", p.bg], ["s1", p.s1], ["accent", p.accent], ["done", p.done], ["amber", p.amber], ["red", p.red],
    ] : [];

    const primaryLabel =
      kind === "mod" ? (isActive ? "Lepas Mod" : "Pasang Mod")
      : isActive ? "✓ Sedang Aktif"
      : kind === "layout" ? "Terapkan Layout"
      : "Pakai Tema Ini";

    const specs =
      kind === "layout" ? `Tema: ${typeof item.theme === "string" ? item.theme : JSON.stringify(item.theme)}\nSurface: ${item.look?.surface ?? "flat"} · Radius: ${item.look?.radius ?? 0}px · Gap: ${item.look?.gap ?? 0}px\nSidebar: ${item.structure?.sidebar ?? "left"} · Inspektur: ${item.structure?.inspector ?? "right"}${item.recipe ? `\n\n${item.recipe}` : ""}`
      : kind === "theme" ? `Background: ${item.background} · Foreground: ${item.foreground}\nSelection: ${item.selection}${item.colors ? `\nOverrides: ${JSON.stringify(item.colors)}` : ""}`
      : `Slot: ${item.slot}${item.widget ? ` · Widget: ${item.widget}` : ""}${item.recipe ? `\n\n${item.recipe}` : ""}`;

    const agentPrompt = `Baca docs/THEMING.md, lalu duplikat ${kind} "${item.id}" ke .pralite/${kind === "mod" ? "mods" : kind + "s"}/ dan sesuaikan tampilannya.`;

    detailDlg.innerHTML = `<div class="gd-top">
        <span>${esc(kind)} / ${esc(item.author)} · ${esc(item.source)}</span>
        <button id="gdCloseBtn">Tutup (Esc)</button>
      </div>
      <div class="gd-body">
        <div class="gd-cols">
          <div>
            <h3>${esc(item.title)}</h3>
            <div class="gd-by">
              <span class="gal-badge">${esc(item.author)}</span>
              <span class="gal-badge">${esc(item.source)}</span>
              ${(item.tags ?? []).map((t) => `<span class="gal-badge">${esc(t)}</span>`).join("")}
            </div>
            <div class="gd-full">${preview}</div>
            ${swatches.length ? `<div class="gd-swatches">${swatches.map(([k, hex]) => `<button class="gd-swatch" data-copy-text="${esc(hex)}" title="Klik untuk salin ${esc(hex)}"><i style="background:${esc(hex)}"></i><span>${k}</span><span class="muted">${esc(hex)}</span></button>`).join("")}</div>` : ""}
            <p class="gd-blurb">${esc(item.description)}</p>
          </div>
          <div>
            <div class="gd-actions">
              <button id="gdApplyBtn" class="primary" ${kind !== "mod" && isActive ? "disabled" : ""}>${primaryLabel}</button>
              <button id="gdCloneBtn">Duplikat & Ubah</button>
              <button id="gdExportBtn">Ekspor JSON</button>
              <button id="gdRecipeBtn">Salin RECIPE.md</button>
              ${item.source !== "builtin" ? `<button id="gdDeleteBtn" class="warn">Hapus</button>` : ""}
            </div>
            <div class="gd-agent" style="margin-bottom:16px;">
              <div class="gd-agent-h"><span>SURUH AGEN ANDA</span><button data-copy-text="${esc(agentPrompt)}">Copy</button></div>
              <code>${esc(agentPrompt)}</code>
              <button id="gdDispatchBtn">Kirim ke Agen Pralite</button>
            </div>
            <div class="gd-spec">${esc(specs)}</div>
          </div>
        </div>
      </div>`;
  }

  async function patchLook(body, toastMsg) {
    const res = await api("/api/look", body);
    setLook(res);
    if (toastMsg) showToast(toastMsg);
  }

  async function cycleLayout() {
    if (!lookData) return;
    const list = lookData.catalog.layouts;
    const idx = list.findIndex((l) => l.id === lookData.resolved.layoutId);
    const next = list[(idx + 1) % list.length];
    await patchLook({ layout: next.id }, `Layout: ${next.title}`);
  }

  dlg.addEventListener("click", async (ev) => {
    if (ev.target === dlg) return dlg.close();
    const t = ev.target.closest("button");
    if (!t) return;
    const d = t.dataset;
    try {
      if (t.id === "galCloseBtn") return dlg.close();
      if (t.id === "galCycleBtn") return await cycleLayout();
      if (t.id === "galResetBtn" || t.id === "custResetAll") return await patchLook({ op: "reset" }, "Tampilan di-reset ke default");
      if (d.galTab) { activeTab = d.galTab; filter = "all"; return render(); }
      if (d.galFilter) { filter = d.galFilter; return render(); }
      if (d.openKind && d.openId) { openDetail = { kind: d.openKind, id: d.openId }; renderDetail(); detailDlg.showModal(); return; }
      if (d.optKey) {
        const lid = lookData.resolved.layoutId;
        const val = d.optVal === "true" ? true : d.optVal === "false" ? false : d.optVal;
        return await patchLook({ layoutOptions: { [lid]: { [d.optKey]: val } } });
      }
      if (d.setApp) return await patchLook({ appearance: d.setApp });
      if (d.setStruct) return await patchLook({ structure: { [d.setStruct]: d.structVal } });
      if (d.toggleStruct) return await patchLook({ structure: { [d.toggleStruct]: !lookData.resolved.structure[d.toggleStruct] } });
      if (t.id === "custClearColors") return await patchLook({ colors: null }, "Override warna dihapus");
      if (t.id === "custCheckFiles") {
        const chk = await api("/api/look/check", {});
        showToast(chk.ok ? `✓ Semua ${chk.counts.layouts + chk.counts.themes + chk.counts.mods} item valid` : `✗ ${chk.errors.length} file bermasalah`);
        return setLook(await (await fetch("/api/look")).json());
      }
      if (d.copyText) {
        await navigator.clipboard.writeText(d.copyText);
        showToast(`Disalin: ${d.copyText.slice(0, 48)}`);
        return;
      }
      if (t.id === "impSubmit") {
        const kind = dlg.querySelector("#impKind").value;
        const scope = dlg.querySelector("#impScope").value;
        const id = dlg.querySelector("#impId").value.trim() || undefined;
        const raw = dlg.querySelector("#impJson").value.trim();
        if (!raw) throw new Error("Tempel JSON dulu");
        const data = JSON.parse(raw);
        const r = await api("/api/look/import", { kind, scope, id, data, overwrite: true });
        setLook(r.look);
        activeTab = kind + "s";
        render();
        showToast(`✓ ${kind} "${r.id}" dipasang`);
        return;
      }
      if (t.id === "impDispatch") {
        const prompt = "Baca docs/THEMING.md, lalu buatkan tampilan/tema baru di .pralite/layouts/ atau .pralite/themes/ yang rapi dan elegan.";
        dlg.close();
        await onRunPrompt(prompt);
      }
    } catch (e) {
      showToast(`Gagal: ${e.message}`);
    }
  });

  dlg.addEventListener("input", (ev) => {
    if (ev.target.id === "galQuery") {
      query = ev.target.value;
      const pos = ev.target.selectionStart;
      render();
      const qEl = dlg.querySelector("#galQuery");
      if (qEl) { qEl.focus(); qEl.setSelectionRange(pos, pos); }
    }
  });

  dlg.addEventListener("change", async (ev) => {
    const t = ev.target;
    try {
      if (t.id === "galSort") { sortBy = t.value; return render(); }
      if (t.id === "custThemeSelect") return await patchLook({ theme: t.value || null });
      if (t.id === "custFontSize") return await patchLook({ fontSize: Number(t.value) });
      if (t.id === "custRadius") return await patchLook({ radius: Number(t.value) });
      if (t.id === "custGap") return await patchLook({ gap: Number(t.value) });
      if (t.id === "custMonoFont") return await patchLook({ monoFont: t.value || null });
      if (t.id === "custUiFont") return await patchLook({ uiFont: t.value || null });
      if (t.dataset.colorKey) return await patchLook({ colors: { [t.dataset.colorKey]: t.value } });
    } catch (e) {
      showToast(`Gagal: ${e.message}`);
    }
  });

  dlg.addEventListener("keydown", (ev) => {
    if (ev.key === "/" && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName ?? "")) {
      const qEl = dlg.querySelector("#galQuery");
      if (qEl) { ev.preventDefault(); qEl.focus(); }
    }
  });

  detailDlg.addEventListener("click", async (ev) => {
    if (ev.target === detailDlg) return detailDlg.close();
    const t = ev.target.closest("button");
    if (!t) return;
    try {
      if (t.id === "gdCloseBtn") return detailDlg.close();
      if (t.dataset.copyText) {
        await navigator.clipboard.writeText(t.dataset.copyText);
        return showToast(`Disalin: ${t.dataset.copyText}`);
      }
      if (!openDetail) return;
      const { kind, id } = openDetail;
      if (t.id === "gdApplyBtn") {
        if (kind === "layout") await patchLook({ layout: id }, `Layout diterapkan: ${id}`);
        else if (kind === "theme") await patchLook({ theme: id }, `Tema diterapkan: ${id}`);
        else {
          const cur = new Set(lookData.settings.enabledMods ?? []);
          if (cur.has(id)) cur.delete(id); else cur.add(id);
          await patchLook({ enabledMods: [...cur] }, `Mod ${id} ${cur.has(id) ? "dipasang" : "dilepas"}`);
        }
        return;
      }
      if (t.id === "gdCloneBtn") {
        const r = await api("/api/look/clone", { kind, id, scope: "workspace" });
        setLook(r.look);
        openDetail = { kind, id: r.id };
        renderDetail();
        showToast(`Diduplikat ke ${r.id}`);
        return;
      }
      if (t.id === "gdExportBtn") {
        const c = lookData.catalog;
        const item = (kind === "layout" ? c.layouts : kind === "theme" ? c.themes : c.mods).find((x) => x.id === id);
        const a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob([JSON.stringify(item, null, 2)], { type: "application/json" }));
        a.download = `${id}.json`;
        a.click();
        URL.revokeObjectURL(a.href);
        return;
      }
      if (t.id === "gdRecipeBtn") {
        const r = await (await fetch(`/api/look/recipe?kind=${encodeURIComponent(kind)}&id=${encodeURIComponent(id)}`)).json();
        await navigator.clipboard.writeText(r.markdown);
        return showToast("RECIPE.md disalin");
      }
      if (t.id === "gdDeleteBtn") {
        const r = await api("/api/look/delete", { kind, id });
        detailDlg.close();
        setLook(r.look);
        return showToast(`Dihapus: ${id}`);
      }
      if (t.id === "gdDispatchBtn") {
        const prompt = `Baca docs/THEMING.md, lalu duplikat ${kind} "${id}" ke .pralite/${kind === "mod" ? "mods" : kind + "s"}/ dan sesuaikan tampilannya.`;
        detailDlg.close();
        dlg.close();
        await onRunPrompt(prompt);
      }
    } catch (e) {
      showToast(`Gagal: ${e.message}`);
    }
  });

  return {
    setLook,
    open(tab) {
      if (tab) activeTab = tab;
      render();
      dlg.showModal();
    },
    toggle() {
      if (dlg.open) dlg.close();
      else { render(); dlg.showModal(); }
    },
    cycleLayout,
    isOpen: () => dlg.open || detailDlg.open,
  };
}
