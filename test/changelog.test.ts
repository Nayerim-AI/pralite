import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** `@nama` di luar kode → GitHub menganggapnya mention akun sungguhan saat teksnya jadi catatan rilis */
const bareMentions = (md: string) =>
  md.split(/\r?\n/).flatMap((line, i) => [...line.replace(/`[^`]*`/g, "").matchAll(/(?<![\w.@/])@[A-Za-z0-9][\w-]*/g)].map((m) => `baris ${i + 1}: ${m[0]}`));

test("CHANGELOG tidak memuat @nama di luar backtick (lihat AGENTS.md)", () => {
  expect(bareMentions('tag "@Nana" dan `@Asisten`, a@contoh.id')).toEqual(["baris 1: @Nana"]);
  expect(bareMentions(readFileSync(join(import.meta.dir, "..", "CHANGELOG.md"), "utf8"))).toEqual([]);
});
