/** Key layanan web (Brave Search, Jina Reader) dari dashboard: status, uji lalu simpan, hapus. Key tidak pernah dikirim balik. */
import type { Config } from "./config.ts";
import type { AuthStore } from "./providers/auth-store.ts";
import { braveSearch, jinaRead, searchOrder, WEB_KEY_NAMES, webConfig, WebApiError, webKeys, type WebKeyId } from "./web.ts";

const FIELD = { brave: "braveKey", jina: "jinaKey" } as const;
const TEST_TIMEOUT_MS = 20_000;

export function parseWebKeyId(id: string): WebKeyId {
  if (id !== "brave" && id !== "jina") throw new Error("layanan harus brave atau jina");
  return id;
}

export function webKeysReport(cfg: Config) {
  const w = webConfig(cfg);
  const keys = webKeys(cfg);
  return {
    enabled: w.enabled,
    order: searchOrder(cfg, keys),
    keys: (["brave", "jina"] as const).map((id) => ({
      id, name: WEB_KEY_NAMES[id], configured: !!keys[id],
      // key di config.json menang atas dashboard, jadi diubah di sana
      editable: !(id === "brave" && w.braveKey),
      /** dipakai mencari? (Jina tetap dipakai membaca halaman walau tidak ada di urutan cari) */
      searching: searchOrder(cfg, keys).includes(id) && !!keys[id],
    })),
  };
}

/** satu permintaan kecil ke layanannya; key salah → error */
const probe = (id: WebKeyId, key: string) => {
  const signal = AbortSignal.timeout(TEST_TIMEOUT_MS);
  return id === "brave" ? braveSearch("pralite", key, 1, signal) : jinaRead("https://example.com/", key, signal);
};

/** uji lalu simpan. Key yang ditolak tidak menimpa key lama; gangguan lain (kuota, jaringan) tetap disimpan + peringatan. */
export async function saveWebKey(cfg: Config, store: AuthStore, id: WebKeyId, raw: string): Promise<{ warning?: string }> {
  if (id === "brave" && webConfig(cfg).braveKey) throw new Error("key Brave diatur di ~/.pralite/config.json (tools.web.braveKey); ubah atau hapus dari sana");
  const key = raw.trim();
  if (!/^[\x21-\x7e]{8,300}$/.test(key)) throw new Error("key tidak valid — tempel key-nya saja, tanpa spasi");
  let warning: string | undefined;
  try {
    await probe(id, key);
  } catch (e: any) {
    if (e instanceof WebApiError && e.kind === "auth") throw new Error(`${e.message} — tidak disimpan`);
    warning = `Key disimpan, tapi belum bisa dipastikan: ${e?.message ?? e}`;
  }
  store.update((d) => { d.web = { ...d.web, [FIELD[id]]: key }; });
  return { warning };
}

export function clearWebKey(store: AuthStore, id: WebKeyId) {
  store.update((d) => {
    delete d.web?.[FIELD[id]];
    if (d.web && !Object.keys(d.web).length) delete d.web;
  });
}
