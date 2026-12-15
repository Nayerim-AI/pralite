import { readImage } from "../assistant/media.ts";
import type { Msg } from "./types.ts";

/**
 * Gambar yang benar-benar dikirim ke model: hanya dari beberapa pesan user terakhir, maks `max` gambar
 * (gambar lama cukup diwakili penanda ID di teks) — supaya tiap giliran tidak membayar ulang semua gambar.
 */
export function pickImages(messages: Msg[], max = 4, recentUserMsgs = 3): Map<Msg, { mime: string; data: string }[]> {
  const out = new Map<Msg, { mime: string; data: string }[]>();
  let users = 0;
  let left = max;
  for (let i = messages.length - 1; i >= 0 && left > 0; i--) {
    const m = messages[i];
    if (m.role !== "user") continue;
    if (++users > recentUserMsgs) break;
    const imgs: { mime: string; data: string }[] = [];
    for (const ref of m.images ?? []) {
      if (left <= 0) break;
      const img = readImage(ref);
      if (img) { imgs.push(img); left--; }
    }
    if (imgs.length) out.set(m, imgs);
  }
  return out;
}
