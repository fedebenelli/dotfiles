// Pure parsing of a LaTeX log (tectonic --keep-logs). No herdr imports.
//
// A plain log has no `file:line: message` markers, so an error's `l.N` line
// belongs to whichever source TeX had open. TeX logs opens as `(name`, with
// no extension for .tex inputs; we remember the latest open that matches the
// thesis sources and ignore packages and prose. That guess can be stale (a
// file opened earlier stays current), so when the caller passes the source
// texts we settle it with the context line TeX prints after `l.N`: the file
// whose line N contains that text wins.

import { lineStarts, lineOf } from "./text.js";

const DEFAULT_FILE = "main.tex";
// LaTeX logs a file extension for packages (.sty, .cls, .def); a bare name
// is a source file: TeX writes `(preamble`, not `(preamble.tex`.
const HAS_EXT = /\.[a-z0-9]{1,5}$/i;

const clean = (p) => String(p)
  .replace(/^["']|["']$/g, "")
  .replace(/^\.\//, "");

const candidate = (p) => {
  const name = clean(p);
  return HAS_EXT.test(name) ? name : `${name}.tex`;
};

const stem = (p) => {
  const name = clean(p);
  return name.replace(/^.*\//, "").replace(/\.tex$/i, "");
};

const squash = (s) => String(s ?? "").replace(/\s+/g, "");

/**
 * Returns `(file, line, snippet) => file`: the source whose `line` contains
 * TeX's context snippet. Ties prefer the guessed file, then the main file.
 */
function resolveFile(texts, defaultFile) {
  const lines = new Map([...texts].map(([file, text]) => [
    file, String(text).split("\n"),
  ]));
  return (file, line, snippet) => {
    const needle = squash(snippet);
    if (!needle) return file;
    const hits = [...lines]
      .filter(([, ls]) => squash(ls[line - 1]).includes(needle))
      .map(([name]) => name);
    if (hits.includes(file)) return file;
    if (hits.includes(defaultFile)) return defaultFile;
    return hits[0] ?? file;
  };
}

/**
 * Returns `(line, current) => next`: the source a log line opens, when it
 * matches one of `sources`, else `current`.
 */
function sourceTracker(sources) {
  const exact = new Map(sources.map((s) => [clean(s), s]));
  const byStem = new Map(sources.map((s) => [stem(s), s]));
  return (line, current) => {
    const re = /\(([^\s()"']+)/g;
    let m, found = current;
    while ((m = re.exec(line))) {
      const name = candidate(m[1]);
      found = exact.get(name) ?? byStem.get(stem(name)) ?? found;
    }
    return found;
  };
}

/**
 * Parse a LaTeX log.
 *
 * Returns:
 *   diagnostics: [{ severity, kind, message, file, line, page }]
 *   errors, warnings: counts (warnings includes box warnings)
 *   boxes: { overfull, underfull }
 *   pages: number | null
 *   rerun: boolean
 */
export function parseLatexLog(text, opts = {}) {
  const src = String(text ?? "");
  const defaultFile = opts.defaultFile ?? DEFAULT_FILE;
  const starts = lineStarts(src);
  const diagnostics = [];
  const seen = new Set();
  const track = sourceTracker(
    Array.isArray(opts.sources) ? opts.sources : [defaultFile],
  );
  const texts = new Map(
    opts.sourceTexts instanceof Map
      ? opts.sourceTexts
      : Object.entries(opts.sourceTexts ?? {}),
  );
  const resolve = resolveFile(texts, defaultFile);
  const boxes = { overfull: 0, underfull: 0 };
  let current = defaultFile;
  let pending = null;
  let pages = null;
  let rerun = false;

  const add = (d) => {
    const message = String(d.message ?? "").trim();
    if (!message) return;
    const key = [d.severity, d.kind, message, d.file, d.line, d.page]
      .join("|");
    if (seen.has(key)) return;
    seen.add(key);
    diagnostics.push({ ...d, message });
  };

  const flush = () => {
    if (!pending) return;
    add(pending);
    pending = null;
  };

  for (const line of src.split("\n")) {
    current = track(line, current);
    const file = current;

    if (line.startsWith("! ")) {
      flush();
      pending = {
        severity: "error", kind: "latex", message: line.slice(2),
        file, line: null, page: null,
      };
      continue;
    }

    const at = /^l\.(\d+)\s?(.*)$/.exec(line);
    if (at && pending) {
      pending.line = Number(at[1]);
      pending.file = resolve(pending.file, pending.line, at[2]);
      flush();
      continue;
    }

    const out = /Output written on .*? \((\d+) pages?/.exec(line);
    if (out) pages = Number(out[1]);

    if (/Rerun to get cross-references right|Label\(s\) may have changed/
      .test(line)) rerun = true;

    const box = /^(Overfull|Underfull) \\[hv]box/.exec(line);
    if (box) {
      if (box[1] === "Overfull") boxes.overfull++;
      else boxes.underfull++;
      continue;
    }

    const cit = /Citation [`']([^`']+)[`'] on page (\d+) undefined(?: on input line (\d+))?/.exec(line);
    if (cit) {
      add({
        severity: "warning", kind: "citation",
        message: `Citation '${cit[1]}' undefined (page ${cit[2]})`,
        file, line: cit[3] ? Number(cit[3]) : null, page: Number(cit[2]),
      });
      continue;
    }

    const ref = /Reference [`']([^`']+)[`'] on page (\d+) undefined(?: on input line (\d+))?/.exec(line);
    if (ref) {
      add({
        severity: "warning", kind: "reference",
        message: `Reference '${ref[1]}' undefined (page ${ref[2]})`,
        file, line: ref[3] ? Number(ref[3]) : null, page: Number(ref[2]),
      });
      continue;
    }

    if (/There were undefined (references|citations)/.test(line)) continue;

    const warn = /\bWarning: (.*)$/.exec(line);
    if (warn) {
      const message = warn[1].trim();
      if (!message) continue;
      const where = /on input line (\d+)/.exec(message)
        ?? /at lines? (\d+)/.exec(message);
      add({
        severity: "warning",
        kind: /Font Warning/.test(line) ? "font" : "latex",
        message,
        // A warning with no line often comes from the end of the run, where
        // the file scope guess is stale; the main file is the safe default.
        file: where ? file : defaultFile,
        line: where ? Number(where[1]) : null,
        page: null,
      });
      continue;
    }

    const missing = /Missing character: There is no (.*?) in font/
      .exec(line);
    if (missing) {
      add({
        severity: "warning", kind: "font",
        message: `Missing character '${missing[1]}' in font`,
        file, line: null, page: null,
      });
    }
  }
  flush();

  const errors = diagnostics.filter((d) => d.severity === "error").length;
  const warnings = diagnostics.filter((d) => d.severity === "warning").length
    + boxes.overfull + boxes.underfull;

  return { diagnostics, errors, warnings, boxes, pages, rerun };
}

/** 1-based line for a character offset, for callers that have the text. */
export function logLineOf(text, index) {
  return lineOf(lineStarts(String(text ?? "")), index);
}
