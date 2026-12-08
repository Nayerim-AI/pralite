/**
 * Entry point bundled into `dashboard/vendor/cm.js` via `bun run build:editor`.
 * Keeps a single shared CodeMirror 6 instance and maps syntax/UI styling to Pralite CSS tokens.
 */
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { css } from "@codemirror/lang-css";
import { go } from "@codemirror/lang-go";
import { html } from "@codemirror/lang-html";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { python } from "@codemirror/lang-python";
import { rust } from "@codemirror/lang-rust";
import { sql } from "@codemirror/lang-sql";
import { xml } from "@codemirror/lang-xml";
import { yaml } from "@codemirror/lang-yaml";
import {
  bracketMatching,
  foldGutter,
  foldKeymap,
  HighlightStyle,
  indentOnInput,
  syntaxHighlighting,
} from "@codemirror/language";
import { highlightSelectionMatches, openSearchPanel, search, searchKeymap } from "@codemirror/search";
import { Compartment, EditorState } from "@codemirror/state";
import {
  crosshairCursor,
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection,
} from "@codemirror/view";
import {
  classHighlighter,
  highlightCode,
  tags,
} from "@lezer/highlight";

export { Compartment, EditorState, EditorView, keymap, openSearchPanel };

export const praliteEditorTheme = EditorView.theme({
  "&": {
    color: "var(--text)",
    backgroundColor: "var(--code, var(--bg))",
    fontFamily: "var(--mono)",
    fontSize: "var(--font-size, 13px)",
    height: "100%",
  },
  ".cm-scroller": {
    overflow: "auto",
    fontFamily: "var(--mono)",
    lineHeight: "1.55",
  },
  ".cm-content": {
    caretColor: "var(--cursor, var(--accent))",
    padding: "10px 0 36px",
    minHeight: "100%",
  },
  ".cm-cursor, .cm-dropCursor": {
    borderLeftColor: "var(--cursor, var(--accent))",
    borderLeftWidth: "2px",
  },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection": {
    backgroundColor: "var(--selection) !important",
  },
  ".cm-gutters": {
    backgroundColor: "var(--s1, var(--chrome))",
    color: "var(--dim)",
    borderRight: "1px solid var(--line)",
    userSelect: "none",
  },
  ".cm-lineNumbers .cm-gutterElement": {
    padding: "0 10px 0 12px",
    minWidth: "38px",
  },
  ".cm-foldGutter .cm-gutterElement": {
    padding: "0 4px",
  },
  ".cm-activeLine": {
    backgroundColor: "color-mix(in srgb, var(--hover) 72%, transparent)",
  },
  ".cm-activeLineGutter": {
    backgroundColor: "var(--s2)",
    color: "var(--text-2)",
  },
  ".cm-selectionMatch": {
    backgroundColor: "color-mix(in srgb, var(--accent) 18%, transparent)",
    borderRadius: "2px",
  },
  "&.cm-focused .cm-matchingBracket, &.cm-focused .cm-nonmatchingBracket": {
    backgroundColor: "color-mix(in srgb, var(--accent) 24%, transparent)",
    outline: "1px solid color-mix(in srgb, var(--accent) 55%, transparent)",
  },
  ".cm-searchMatch": {
    backgroundColor: "var(--amber-bg)",
    outline: "1px solid var(--amber-line)",
  },
  ".cm-searchMatch.cm-searchMatch-selected": {
    backgroundColor: "color-mix(in srgb, var(--accent) 28%, transparent)",
    outline: "1px solid var(--accent)",
  },
  ".cm-panels": {
    backgroundColor: "var(--chrome)",
    color: "var(--text)",
    borderColor: "var(--line)",
  },
  ".cm-panels.cm-panels-top": {
    borderBottom: "1px solid var(--line)",
  },
  ".cm-panels.cm-panels-bottom": {
    borderTop: "1px solid var(--line)",
  },
  ".cm-search": {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "6px",
    padding: "6px 10px",
    fontSize: "12px",
  },
  ".cm-search input, .cm-search button": {
    font: "inherit",
    fontSize: "12px",
    minHeight: "26px",
    borderRadius: "min(var(--radius, 6px), 6px)",
  },
  ".cm-search input": {
    backgroundColor: "var(--bg)",
    color: "var(--text)",
    border: "1px solid var(--line-2)",
    padding: "2px 8px",
  },
  ".cm-search button": {
    backgroundImage: "none",
    backgroundColor: "var(--s1)",
    color: "var(--text)",
    border: "1px solid var(--line-2)",
    padding: "2px 8px",
    cursor: "pointer",
  },
  ".cm-search button:hover": {
    borderColor: "var(--accent)",
  },
  ".cm-tooltip": {
    backgroundColor: "var(--popover)",
    color: "var(--text)",
    border: "1px solid var(--line-2)",
    borderRadius: "min(var(--radius, 8px), 8px)",
  },
  ".cm-tooltip-autocomplete > ul > li[aria-selected]": {
    backgroundColor: "var(--selected)",
    color: "var(--text)",
  },
  ".cm-foldPlaceholder": {
    backgroundColor: "var(--s2)",
    border: "1px solid var(--line)",
    color: "var(--muted)",
    borderRadius: "3px",
    padding: "0 4px",
  },
});

/**
 * Syntax highlighting mapped directly to Pralite theme tokens so every
 * built-in and custom Gallery theme yields high-contrast, harmonious code colors.
 */
export const praliteHighlightStyle = HighlightStyle.define([
  { tag: [tags.keyword, tags.operatorKeyword, tags.controlKeyword, tags.moduleKeyword], color: "var(--syn-kw, var(--blue))", fontWeight: "600" },
  { tag: [tags.name, tags.deleted, tags.character, tags.macroName], color: "var(--text)" },
  { tag: [tags.propertyName, tags.attributeName], color: "var(--syn-prop, var(--text-2))" },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName), tags.labelName], color: "var(--syn-fn, var(--blue))" },
  { tag: [tags.color, tags.constant(tags.name), tags.standard(tags.name)], color: "var(--syn-num, var(--amber))" },
  { tag: [tags.definition(tags.name), tags.separator], color: "var(--text)" },
  { tag: [tags.typeName, tags.className, tags.number, tags.changed, tags.annotation, tags.modifier, tags.self, tags.namespace], color: "var(--syn-type, var(--amber))" },
  { tag: [tags.operator, tags.url, tags.escape, tags.regexp, tags.link, tags.special(tags.string)], color: "var(--syn-op, var(--accent))" },
  { tag: [tags.meta, tags.comment], color: "var(--syn-comment, var(--muted))", fontStyle: "italic" },
  { tag: tags.strong, fontWeight: "700", color: "var(--text)" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.strikethrough, textDecoration: "line-through", color: "var(--muted)" },
  { tag: tags.link, color: "var(--blue)", textDecoration: "underline" },
  { tag: tags.heading, fontWeight: "700", color: "var(--accent)" },
  { tag: [tags.atom, tags.bool, tags.special(tags.variableName)], color: "var(--syn-num, var(--amber))" },
  { tag: [tags.processingInstruction, tags.string, tags.inserted], color: "var(--syn-str, var(--green))" },
  { tag: [tags.tagName], color: "var(--syn-tag, var(--red))" },
  { tag: [tags.punctuation], color: "var(--muted)" },
  { tag: tags.invalid, color: "var(--red)", textDecoration: "underline wavy" },
]);

function langSupportByName(name: string) {
  const n = name.toLowerCase();
  if (/^(js|jsx|mjs|cjs|javascript)$/.test(n)) return javascript({ jsx: true });
  if (/^(ts|tsx|mts|cts|typescript)$/.test(n)) return javascript({ typescript: true, jsx: n.includes("x") });
  if (/^(json|jsonc|jsonl)$/.test(n)) return json();
  if (/^(md|markdown|mdx|mdown|mkdn)$/.test(n)) return markdown({ base: markdownLanguage, codeLanguages: (info) => langSupportByName(info)?.language ?? null });
  if (/^(html|htm|svelte|vue)$/.test(n)) return html();
  if (/^(css|scss|less)$/.test(n)) return css();
  if (/^(py|python)$/.test(n)) return python();
  if (/^(yml|yaml)$/.test(n)) return yaml();
  if (/^(sql|sqlite)$/.test(n)) return sql();
  if (/^(rs|rust)$/.test(n)) return rust();
  if (/^(go|golang)$/.test(n)) return go();
  if (/^(xml|svg|plist)$/.test(n)) return xml();
  return null;
}

export function languageForPath(path: string) {
  const support = resolveLanguageSupport(path);
  return support ?? [];
}

function resolveLanguageSupport(path: string) {
  const base = path.split("/").pop()?.toLowerCase() ?? "";
  const ext = base.includes(".") ? base.split(".").pop() ?? "" : "";
  if (ext === "tsx") return javascript({ typescript: true, jsx: true });
  if (ext === "ts" || ext === "mts" || ext === "cts") return javascript({ typescript: true });
  if (ext === "jsx") return javascript({ jsx: true });
  if (ext === "js" || ext === "mjs" || ext === "cjs") return javascript();
  if (ext === "json" || ext === "jsonl" || ext === "jsonc" || base === ".eslintrc" || base === ".prettierrc") return json();
  if (ext === "md" || ext === "markdown" || ext === "mdown" || ext === "mkdn" || ext === "mdx") {
    return markdown({ base: markdownLanguage, codeLanguages: (info) => langSupportByName(info)?.language ?? null });
  }
  if (ext === "html" || ext === "htm") return html();
  if (ext === "css" || ext === "scss") return css();
  if (ext === "py" || ext === "pyi") return python();
  if (ext === "yml" || ext === "yaml") return yaml();
  if (ext === "sql") return sql();
  if (ext === "rs") return rust();
  if (ext === "go") return go();
  if (ext === "xml" || ext === "svg") return xml();
  return null;
}

const escHtml = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c);

/** Highlights code string per line into safe HTML spans using `.tok-*` classes. */
export function highlightCodeLines(code: string, pathOrLang: string): string[] {
  const support = resolveLanguageSupport(pathOrLang) ?? langSupportByName(pathOrLang);
  if (!support) return code.split("\n").map(escHtml);
  const tree = support.language.parser.parse(code);
  const lines: string[] = [""];
  highlightCode(
    code,
    tree,
    classHighlighter,
    (text, classes) => {
      const safe = escHtml(text);
      lines[lines.length - 1] += classes ? `<span class="${classes}">${safe}</span>` : safe;
    },
    () => {
      lines.push("");
    },
  );
  return lines;
}

export function createBaseExtensions() {
  return [
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightSpecialChars(),
    history(),
    foldGutter(),
    drawSelection(),
    dropCursor(),
    EditorState.allowMultipleSelections.of(true),
    indentOnInput(),
    syntaxHighlighting(praliteHighlightStyle),
    bracketMatching(),
    closeBrackets(),
    autocompletion(),
    rectangularSelection(),
    crosshairCursor(),
    highlightActiveLine(),
    highlightSelectionMatches(),
    search({ top: true }),
    praliteEditorTheme,
    keymap.of([
      indentWithTab,
      ...closeBracketsKeymap,
      ...defaultKeymap,
      ...searchKeymap,
      ...historyKeymap,
      ...foldKeymap,
      ...completionKeymap,
    ]),
  ];
}
