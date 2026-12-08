// Diff viewer renderer for Pralite Workspace Inspector (Unified & Side-by-Side Split).
import { highlightCodeLines } from "./vendor/cm.js";
import { esc } from "./util.js";

const MAX_LCS_CELLS = 2_500_000;
const CONTEXT_LINES = 3;

function splitLines(text) {
  if (!text) return [];
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  if (lines.length && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/** Myers/DP line alignment for readable side-by-side & unified diffs. */
function diffOps(oldLines, newLines) {
  const m = oldLines.length;
  const n = newLines.length;
  if (m * n > MAX_LCS_CELLS) return null;

  // Trim common prefix and suffix before DP to keep typical edits instant.
  let prefix = 0;
  while (prefix < m && prefix < n && oldLines[prefix] === newLines[prefix]) prefix++;
  let suffix = 0;
  while (suffix < m - prefix && suffix < n - prefix && oldLines[m - 1 - suffix] === newLines[n - 1 - suffix]) suffix++;

  const aMid = oldLines.slice(prefix, m - suffix);
  const bMid = newLines.slice(prefix, n - suffix);
  const am = aMid.length;
  const bm = bMid.length;

  const dp = new Int32Array((am + 1) * (bm + 1));
  const w = bm + 1;
  for (let i = am - 1; i >= 0; i--) {
    for (let j = bm - 1; j >= 0; j--) {
      dp[i * w + j] =
        aMid[i] === bMid[j]
          ? dp[(i + 1) * w + (j + 1)] + 1
          : Math.max(dp[(i + 1) * w + j], dp[i * w + (j + 1)]);
    }
  }

  const ops = [];
  for (let k = 0; k < prefix; k++) ops.push({ type: "eq", oldIdx: k, newIdx: k });

  let i = 0;
  let j = 0;
  while (i < am && j < bm) {
    if (aMid[i] === bMid[j]) {
      ops.push({ type: "eq", oldIdx: prefix + i, newIdx: prefix + j });
      i++;
      j++;
    } else if (dp[(i + 1) * w + j] >= dp[i * w + (j + 1)]) {
      ops.push({ type: "del", oldIdx: prefix + i });
      i++;
    } else {
      ops.push({ type: "add", newIdx: prefix + j });
      j++;
    }
  }
  while (i < am) ops.push({ type: "del", oldIdx: prefix + i++ });
  while (j < bm) ops.push({ type: "add", newIdx: prefix + j++ });

  for (let k = 0; k < suffix; k++) {
    ops.push({ type: "eq", oldIdx: m - suffix + k, newIdx: n - suffix + k });
  }
  return ops;
}

function collapseContext(ops, expandAll = false) {
  if (expandAll) return ops;
  const visible = new Uint8Array(ops.length);
  for (let i = 0; i < ops.length; i++) {
    if (ops[i].type !== "eq") {
      const from = Math.max(0, i - CONTEXT_LINES);
      const to = Math.min(ops.length - 1, i + CONTEXT_LINES);
      for (let k = from; k <= to; k++) visible[k] = 1;
    }
  }
  const out = [];
  for (let i = 0; i < ops.length; i++) {
    if (visible[i]) {
      out.push(ops[i]);
    } else {
      const start = i;
      while (i < ops.length && !visible[i]) i++;
      out.push({ type: "skip", count: i - start });
      i--;
    }
  }
  return out;
}

function pairSplitRows(ops) {
  const rows = [];
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i];
    if (op.type === "eq" || op.type === "skip") {
      rows.push(op);
      continue;
    }
    const dels = [];
    const adds = [];
    while (i < ops.length && (ops[i].type === "del" || ops[i].type === "add")) {
      if (ops[i].type === "del") dels.push(ops[i]);
      else adds.push(ops[i]);
      i++;
    }
    i--;
    const len = Math.max(dels.length, adds.length);
    for (let k = 0; k < len; k++) {
      rows.push({ type: "pair", del: dels[k] ?? null, add: adds[k] ?? null });
    }
  }
  return rows;
}

function parseRawUnifiedDiff(diffText, path) {
  const rawLines = String(diffText ?? "").split("\n");
  const rows = [];
  let oldLn = 0;
  let newLn = 0;
  for (const line of rawLines) {
    if (line.startsWith("diff --git") || line.startsWith("index ") || line.startsWith("--- ") || line.startsWith("+++ ")) continue;
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(line);
    if (hunk) {
      oldLn = Number(hunk[1]);
      newLn = Number(hunk[2]);
      rows.push({ type: "hunk", text: line });
      continue;
    }
    if (line.startsWith("+")) {
      const code = line.slice(1);
      rows.push({ type: "add", newLn: newLn++, html: highlightCodeLines(code, path)[0] ?? esc(code) });
    } else if (line.startsWith("-")) {
      const code = line.slice(1);
      rows.push({ type: "del", oldLn: oldLn++, html: highlightCodeLines(code, path)[0] ?? esc(code) });
    } else if (line.startsWith(" ")) {
      const code = line.slice(1);
      rows.push({ type: "eq", oldLn: oldLn++, newLn: newLn++, html: highlightCodeLines(code, path)[0] ?? esc(code) });
    } else if (line.startsWith("\\")) {
      rows.push({ type: "meta", text: line });
    }
  }
  return rows;
}

export function renderDiffHtml(diffResult, opts = {}) {
  const { path, diff, binary, truncated, oldContent, newContent } = diffResult;
  const mode = opts.mode === "split" ? "split" : "unified";
  const wrapCls = opts.wrap ? "is-wrap" : "";
  const expandAll = Boolean(opts.expandAll);

  if (binary) {
    return `<div class="diff-empty muted">File biner — pratinjau diff teks tidak tersedia.</div>`;
  }

  const canCompute = oldContent != null && newContent != null;
  if (canCompute) {
    const oldLines = splitLines(oldContent);
    const newLines = splitLines(newContent);
    const ops = diffOps(oldLines, newLines);
    if (ops) {
      if (!ops.some((o) => o.type !== "eq")) {
        return `<div class="diff-empty muted">Tidak ada perbedaan isi teks.</div>`;
      }
      const oldHtml = oldLines.length ? highlightCodeLines(oldLines.join("\n"), path) : [];
      const newHtml = newLines.length ? highlightCodeLines(newLines.join("\n"), path) : [];
      const visibleOps = collapseContext(ops, expandAll);

      if (mode === "split") {
        const rows = pairSplitRows(visibleOps);
        const body = rows
          .map((r) => {
            if (r.type === "skip") {
              return `<tr class="diff-skip"><td colspan="6"><button type="button" class="link" data-diff-expand>⋯ tampilkan ${r.count} baris sama</button></td></tr>`;
            }
            if (r.type === "eq") {
              const code = newHtml[r.newIdx] ?? esc(newLines[r.newIdx] ?? "");
              return `<tr class="diff-eq"><td class="dl">${r.oldIdx + 1}</td><td class="ds"></td><td class="dc">${code}</td><td class="dl">${r.newIdx + 1}</td><td class="ds"></td><td class="dc">${code}</td></tr>`;
            }
            const dl = r.del ? r.del.oldIdx + 1 : "";
            const ds = r.del ? "−" : "";
            const dc = r.del ? (oldHtml[r.del.oldIdx] ?? esc(oldLines[r.del.oldIdx] ?? "")) : "";
            const al = r.add ? r.add.newIdx + 1 : "";
            const as = r.add ? "+" : "";
            const ac = r.add ? (newHtml[r.add.newIdx] ?? esc(newLines[r.add.newIdx] ?? "")) : "";
            return `<tr class="diff-pair"><td class="dl ${r.del ? "is-del" : "is-pad"}">${dl}</td><td class="ds ${r.del ? "is-del" : "is-pad"}">${ds}</td><td class="dc ${r.del ? "is-del" : "is-pad"}">${dc}</td><td class="dl ${r.add ? "is-add" : "is-pad"}">${al}</td><td class="ds ${r.add ? "is-add" : "is-pad"}">${as}</td><td class="dc ${r.add ? "is-add" : "is-pad"}">${ac}</td></tr>`;
          })
          .join("");
        return `<div class="diff-wrap ${wrapCls}"><table class="diff-tbl is-split"><tbody>${body}</tbody></table></div>`;
      }

      const body = visibleOps
        .map((r) => {
          if (r.type === "skip") {
            return `<tr class="diff-skip"><td colspan="4"><button type="button" class="link" data-diff-expand>⋯ tampilkan ${r.count} baris sama</button></td></tr>`;
          }
          if (r.type === "eq") {
            const code = newHtml[r.newIdx] ?? esc(newLines[r.newIdx] ?? "");
            return `<tr class="diff-eq"><td class="dl">${r.oldIdx + 1}</td><td class="dl">${r.newIdx + 1}</td><td class="ds"></td><td class="dc">${code}</td></tr>`;
          }
          if (r.type === "del") {
            const code = oldHtml[r.oldIdx] ?? esc(oldLines[r.oldIdx] ?? "");
            return `<tr class="diff-del"><td class="dl">${r.oldIdx + 1}</td><td class="dl"></td><td class="ds">−</td><td class="dc">${code}</td></tr>`;
          }
          const code = newHtml[r.newIdx] ?? esc(newLines[r.newIdx] ?? "");
          return `<tr class="diff-add"><td class="dl"></td><td class="dl">${r.newIdx + 1}</td><td class="ds">+</td><td class="dc">${code}</td></tr>`;
        })
        .join("");
      return `<div class="diff-wrap ${wrapCls}"><table class="diff-tbl is-uni"><tbody>${body}</tbody></table></div>`;
    }
  }

  // Fallback for huge patches or missing blobs
  if (!diff || !diff.trim()) {
    return `<div class="diff-empty muted">Tidak ada diff yang dapat ditampilkan.</div>`;
  }
  const rows = parseRawUnifiedDiff(diff, path);
  const body = rows
    .map((r) => {
      if (r.type === "hunk") return `<tr class="diff-hunk"><td colspan="4">${esc(r.text)}</td></tr>`;
      if (r.type === "meta") return `<tr class="diff-skip"><td colspan="4">${esc(r.text)}</td></tr>`;
      if (r.type === "add") return `<tr class="diff-add"><td class="dl"></td><td class="dl">${r.newLn}</td><td class="ds">+</td><td class="dc">${r.html}</td></tr>`;
      if (r.type === "del") return `<tr class="diff-del"><td class="dl">${r.oldLn}</td><td class="dl"></td><td class="ds">−</td><td class="dc">${r.html}</td></tr>`;
      return `<tr class="diff-eq"><td class="dl">${r.oldLn}</td><td class="dl">${r.newLn}</td><td class="ds"></td><td class="dc">${r.html}</td></tr>`;
    })
    .join("");
  return `${truncated ? `<div class="diff-note">Diff dipotong pada batas 512 KB.</div>` : ""}<div class="diff-wrap ${wrapCls}"><table class="diff-tbl is-uni"><tbody>${body}</tbody></table></div>`;
}
