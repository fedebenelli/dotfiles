// Pure outline parser for the thesis main file. No herdr imports.

import { lineStarts, lineOf, stripComments } from "./text.js";

const LEVELS = { part: 0, chapter: 1, section: 2, subsection: 3 };

const COMMAND_RE = /\\(part|chapter|section|subsection)\*?\s*\{/g;

/** Read a balanced {...} group starting just after its opening brace. */
function readGroup(src, start) {
  let depth = 1, i = start;
  for (; i < src.length; i++) {
    const ch = src[i];
    if (ch === "\\") { i++; continue; }
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) {
        return { value: src.slice(start, i), end: i + 1 };
      }
    }
  }
  return null;
}

/** Drop common formatting commands so the sidebar reads like a title. */
export function plainTitle(title) {
  let out = String(title ?? "");
  for (let i = 0; i < 3; i++) {
    out = out.replace(
      /\\(?:textbf|textit|emph|texttt|textsc|textsf|textrm|text|mathrm|mathbf)\s*\{([^{}]*)\}/g,
      "$1",
    );
  }
  return out.replace(/[{}]/g, "").replace(/\s+/g, " ").trim();
}

/**
 * Parse part/chapter/section/subsection headings from a .tex source.
 * Each row: { level, kind, title, line, label }.
 */
export function parseOutline(text) {
  const src = stripComments(String(text ?? ""));
  const starts = lineStarts(src);
  const out = [];
  let m;
  COMMAND_RE.lastIndex = 0;
  while ((m = COMMAND_RE.exec(src))) {
    const group = readGroup(src, COMMAND_RE.lastIndex);
    if (!group) break;
    const line = lineOf(starts, m.index);
    const eol = src.indexOf("\n", group.end);
    const rest = src.slice(group.end, eol === -1 ? src.length : eol);
    const label = /\\label\s*\{([^}]*)\}/.exec(rest);
    out.push({
      level: LEVELS[m[1]],
      kind: m[1],
      title: plainTitle(group.value),
      line,
      label: label ? label[1].trim() : null,
    });
    COMMAND_RE.lastIndex = group.end;
  }
  return out;
}
