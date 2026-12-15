// Pasang cache tema sebelum CSS dimuat (cegah kedip). File terpisah supaya CSP bisa melarang script inline.
(() => {
  try {
    if (new URLSearchParams(location.search).has("safe")) return;
    const raw = localStorage.getItem("pralite.look.cache");
    if (!raw) return;
    const c = JSON.parse(raw);
    const root = document.documentElement;
    if (c.vars) for (const [k, v] of Object.entries(c.vars)) root.style.setProperty(k, v);
    if (c.colorScheme) root.style.colorScheme = c.colorScheme;
    if (c.attrs) for (const [k, v] of Object.entries(c.attrs)) root.dataset[k] = v;
  } catch {}
})();
