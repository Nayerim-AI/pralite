// Pralite × Code Garden: stand-in for the bits of Herdr's `herdr` module the sprites use.
// Shared state lives in localStorage (per browser), under "pralite.garden.<key>".

const KEY = (k) => `pralite.garden.${k}`;

export function shared(key) {
  try {
    const raw = localStorage.getItem(KEY(key));
    return raw ? JSON.parse(raw) : undefined;
  } catch {
    return undefined;
  }
}

export function setShared(key, value) {
  try {
    if (value === undefined || value === null) localStorage.removeItem(KEY(key));
    else localStorage.setItem(KEY(key), JSON.stringify(value));
  } catch {}
}
