#!/usr/bin/env bun
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const outDir = join(root, "dashboard", "vendor");
mkdirSync(outDir, { recursive: true });

const res = await Bun.build({
  entrypoints: [join(root, "scripts", "cm-entry.ts")],
  outdir: outDir,
  naming: "cm.js",
  target: "browser",
  format: "esm",
  minify: true,
});

if (!res.success) {
  for (const log of res.logs) console.error(log);
  process.exit(1);
}

for (const out of res.outputs) {
  console.log(`Built ${out.path} (${(out.size / 1024).toFixed(1)} KiB)`);
}
