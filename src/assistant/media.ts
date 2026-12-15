import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import type { ImageRef } from "../providers/types.ts";

export type { ImageRef };

/** batas ukuran gambar yang disimpan & dikirim ke model (batas API Claude 5 MB) */
export const MAX_IMAGE_BYTES = 5_000_000;
const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif" };
const MIME = Object.fromEntries(Object.entries(EXT).map(([m, e]) => [e, m]));
const ID_RE = /^img_[a-f0-9]{10}$/;

export const mediaDir = (dataDir: string) => join(dataDir, "media");
export const isImageMime = (mime?: string | null) => !!mime && mime.split(";")[0].trim().toLowerCase() in EXT;

/** simpan gambar ke <dataDir>/media/<id>.<ext>; gambar besar / format lain ditolak */
export function saveImage(dataDir: string, buf: Uint8Array, mime: string): ImageRef {
  const m = mime.split(";")[0].trim().toLowerCase();
  if (!(m in EXT)) throw new Error(`format gambar ${mime} belum didukung`);
  if (buf.byteLength > MAX_IMAGE_BYTES) throw new Error(`gambar terlalu besar (${Math.round(buf.byteLength / 1e6)} MB, maks 5 MB)`);
  const dir = mediaDir(dataDir);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const id = `img_${randomBytes(5).toString("hex")}`;
  const path = join(dir, `${id}.${EXT[m]}`);
  writeFileSync(path, buf, { mode: 0o600 });
  return { id, path, mime: m };
}

/** gambar tersimpan menurut ID (undefined kalau tidak ada) */
export function imageById(dataDir: string, id: string): ImageRef | undefined {
  if (!ID_RE.test(id)) return undefined;
  for (const [ext, mime] of Object.entries(MIME)) {
    const path = join(mediaDir(dataDir), `${id}.${ext}`);
    if (existsSync(path)) return { id, path, mime };
  }
  return undefined;
}

/** penanda di teks pesan supaya model tahu ID gambar (untuk disimpan ke catatan / dikirim ulang) */
export const imageMarker = (refs: ImageRef[]) => (refs.length ? `[gambar terlampir: ${refs.map((r) => r.id).join(", ")}]` : "");

/** isi base64 gambar untuk dikirim ke model; undefined kalau file hilang / terlalu besar */
export function readImage(ref: ImageRef): { mime: string; data: string } | undefined {
  try {
    if (statSync(ref.path).size > MAX_IMAGE_BYTES) return undefined;
    return { mime: ref.mime, data: readFileSync(ref.path).toString("base64") };
  } catch {
    return undefined;
  }
}
