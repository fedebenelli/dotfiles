// Pure citation and cross-reference audit for the thesis sources. No herdr
// imports. The caller reads the files and passes their text in.

import { lineStarts, lineOf, stripComments } from "./text.js";

const CITE_RE = /\\(?:[A-Za-z]*cite[A-Za-z]*)\*?(?:\s*\[[^\]]*\]){0,2}\s*\{([^}]*)\}/g;
const LABEL_RE = /\\label\s*\{([^}]*)\}/g;
const REF_RE = /\\(?:ref|eqref|pageref|nameref|autoref|[Cc]ref)\*?\s*\{([^}]*)\}/g;
const BIB_RE = /@([A-Za-z]+)\s*\{\s*([^,\s}]+)\s*,/g;
const BIB_SKIP = new Set(["string", "comment", "preamble"]);

function splitKeys(value) {
  return String(value ?? "").split(",").map((k) => k.trim())
    .filter(Boolean);
}

function groupBy(items, keyFn) {
  const map = new Map();
  for (const item of items) {
    const key = keyFn(item);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(item);
  }
  return map;
}

const INPUT_RE = /\\(?:input|include)\s*\{([^}]*)\}/g;
const BIB_CMD_RE = /\\(?:bibliography|addbibresource)\s*\{([^}]*)\}/g;

/** `\input`/`\include` and bibliography paths named by one source file. */
export function refsIn(text) {
  const src = stripComments(String(text ?? ""));
  const inputs = [], bibliographies = [];
  let m;
  INPUT_RE.lastIndex = 0;
  while ((m = INPUT_RE.exec(src))) {
    const value = m[1].trim();
    if (value) inputs.push(value);
  }
  BIB_CMD_RE.lastIndex = 0;
  while ((m = BIB_CMD_RE.exec(src))) {
    for (const value of splitKeys(m[1])) bibliographies.push(value);
  }
  return { inputs, bibliographies };
}

/** Parse `\cite`-family commands, with file and line for each key. */
export function extractCitations(sources) {
  const cites = [];
  let nociteAll = false;
  for (const { file, text } of sources) {
    const src = stripComments(text);
    const starts = lineStarts(src);
    let m;
    CITE_RE.lastIndex = 0;
    while ((m = CITE_RE.exec(src))) {
      const line = lineOf(starts, m.index);
      for (const key of splitKeys(m[1])) {
        if (key === "*") nociteAll = true;
        else cites.push({ key, file, line });
      }
    }
  }
  return { cites, nociteAll };
}

/** Parse `\label`, `\ref`, `\cref` and friends. */
export function extractLabels(sources) {
  const labels = [];
  const refs = [];
  for (const { file, text } of sources) {
    const src = stripComments(text);
    const starts = lineStarts(src);
    let m;
    LABEL_RE.lastIndex = 0;
    while ((m = LABEL_RE.exec(src))) {
      labels.push({ key: m[1].trim(), file, line: lineOf(starts, m.index) });
    }
    REF_RE.lastIndex = 0;
    while ((m = REF_RE.exec(src))) {
      const line = lineOf(starts, m.index);
      for (const key of splitKeys(m[1])) refs.push({ key, file, line });
    }
  }
  return { labels, refs };
}

/** Parse BibTeX keys with their line numbers. */
export function parseBib(text) {
  const src = String(text ?? "");
  const starts = lineStarts(src);
  const entries = [];
  let m;
  BIB_RE.lastIndex = 0;
  while ((m = BIB_RE.exec(src))) {
    const type = m[1].toLowerCase();
    if (BIB_SKIP.has(type)) continue;
    entries.push({
      key: m[2].trim(), type, line: lineOf(starts, m.index),
    });
  }
  return entries;
}

/**
 * Compare the sources with references.bib.
 *
 * Returns:
 *   missing: [{ key, places: [{file,line}] }]
 *   unused: [{ key, line }]
 *   duplicateEntries: [{ key, lines: [] }]
 *   undefinedLabels: [{ key, places }]
 *   duplicateLabels: [{ key, places }]
 *   counts: numbers for each list
 */
export function audit({ sources = [], bibText = "" } = {}) {
  const { cites, nociteAll } = extractCitations(sources);
  const { labels, refs } = extractLabels(sources);
  const entries = parseBib(bibText);
  const bibKeys = new Set(entries.map((e) => e.key));
  const citedKeys = new Set(cites.map((c) => c.key));

  const byCite = groupBy(cites, (c) => c.key);
  const missing = [...byCite.entries()]
    .filter(([key]) => !bibKeys.has(key))
    .map(([key, places]) => ({
      key, places: places.map(({ file, line }) => ({ file, line })),
    }))
    .sort((a, b) => a.key.localeCompare(b.key));

  const unused = nociteAll ? [] : [...new Map(
    entries.filter((e) => !citedKeys.has(e.key)).map((e) => [e.key, e]),
  ).values()].sort((a, b) => a.key.localeCompare(b.key));

  const duplicateEntries = [...groupBy(entries, (e) => e.key).entries()]
    .filter(([, group]) => group.length > 1)
    .map(([key, group]) => ({
      key, lines: group.map((e) => e.line),
    }))
    .sort((a, b) => a.key.localeCompare(b.key));

  const byLabel = groupBy(labels, (l) => l.key);
  const byRef = groupBy(refs, (r) => r.key);

  const undefinedLabels = [...byRef.entries()]
    .filter(([key]) => !byLabel.has(key))
    .map(([key, places]) => ({
      key, places: places.map(({ file, line }) => ({ file, line })),
    }))
    .sort((a, b) => a.key.localeCompare(b.key));

  const duplicateLabels = [...byLabel.entries()]
    .filter(([, group]) => group.length > 1)
    .map(([key, group]) => ({
      key, places: group.map(({ file, line }) => ({ file, line })),
    }))
    .sort((a, b) => a.key.localeCompare(b.key));

  return {
    missing,
    unused,
    duplicateEntries,
    undefinedLabels,
    duplicateLabels,
    counts: {
      missing: missing.length,
      unused: unused.length,
      duplicateEntries: duplicateEntries.length,
      undefinedLabels: undefinedLabels.length,
      duplicateLabels: duplicateLabels.length,
    },
  };
}
