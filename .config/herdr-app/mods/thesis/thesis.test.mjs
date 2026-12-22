// Run: node --test mods/thesis/thesis.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { lineStarts, lineOf, stripComments } from "./text.js";
import { parseLatexLog } from "./log.js";
import { audit, refsIn } from "./audit.js";
import { parseOutline, plainTitle } from "./outline.js";

test("text helpers keep line numbers", () => {
  const text = "a\nb\nc";
  const starts = lineStarts(text);
  assert.equal(lineOf(starts, 0), 1);
  assert.equal(lineOf(starts, 2), 2);
  assert.equal(lineOf(starts, 4), 3);
});

test("comments go, escaped percent stays", () => {
  assert.equal(stripComments("50\\% % note\nx"), "50\\% \nx");
  assert.equal(stripComments("a % b\nc"), "a \nc");
});

test("log: error, file, line, citation, pages, boxes", () => {
  const log = [
    "(./main.tex",
    "LaTeX Warning: Citation `foo' on page 2 undefined on input line 42.",
    "(./figs/a.tex",
    "! Undefined control sequence.",
    "l.12 \\bad",
    ")",
    "Overfull \\hbox (12.0pt too wide) in paragraph at lines 88--90",
    "LaTeX Warning: Reference `sec:x' on page 4 undefined on input line 90.",
    "Output written on main.pdf (33 pages, 81400 bytes).",
    "Rerun to get cross-references right.",
  ].join("\n");
  const r = parseLatexLog(log, { sources: ["main.tex", "figs/a.tex"] });
  assert.equal(r.pages, 33);
  assert.equal(r.rerun, true);
  assert.equal(r.boxes.overfull, 1);
  assert.equal(r.errors, 1);
  assert.equal(r.warnings, 3); // citation, reference, overfull box

  const error = r.diagnostics.find((d) => d.kind === "latex");
  assert.equal(error.file, "figs/a.tex");
  assert.equal(error.line, 12);
  assert.match(error.message, /Undefined control sequence/);

  const cite = r.diagnostics.find((d) => d.kind === "citation");
  assert.equal(cite.line, 42);
  assert.equal(cite.page, 2);
  assert.match(cite.message, /foo/);

  const ref = r.diagnostics.find((d) => d.kind === "reference");
  assert.equal(ref.line, 90);
  assert.equal(ref.page, 4);
});

test("log: no diagnostics is empty", () => {
  const r = parseLatexLog("Output written on main.pdf (1 page, 10 bytes).");
  assert.equal(r.pages, 1);
  assert.equal(r.errors, 0);
  assert.equal(r.warnings, 0);
  assert.deepEqual(r.diagnostics, []);
});

test("log: packages and prose do not steal the attribution", () => {
  const log = [
    "(main.tex",
    "(preamble (microtype.sty (microtype.cfg",
    "Package microtype Info: patch (item) applied",
    "! Undefined control sequence.",
    "l.9 \\bad",
  ].join("\n");
  const r = parseLatexLog(log, {
    sources: ["main.tex", "preamble.tex"],
    sourceTexts: {
      "main.tex": "\\begin{document}",
      "preamble.tex": "line\n".repeat(8) + "\\bad command here",
    },
  });
  assert.equal(r.diagnostics[0].file, "preamble.tex");
  assert.equal(r.diagnostics[0].line, 9);
});

test("log: the context line beats a stale file scope", () => {
  const log = [
    "(main.tex",
    "(preamble.tex",
    "(fonts.tex",
    "! Package microtype Error: Font expansion does not work with xetex.",
    "l.21 \\begin{document}",
  ].join("\n");
  const r = parseLatexLog(log, {
    sources: ["main.tex", "preamble.tex", "fonts.tex"],
    sourceTexts: {
      "main.tex": "line\n".repeat(20) + "\\begin{document}",
      "preamble.tex": "\\usepackage{fonts}",
      "fonts.tex": "\\usepackage{microtype}",
    },
  });
  assert.equal(r.diagnostics[0].file, "main.tex");
  assert.equal(r.diagnostics[0].line, 21);
});

test("audit finds missing, unused, duplicates and bad labels", () => {
  const main = [
    "\\section{Intro}\\label{sec:intro}",
    "Text \\cite{a, b} and \\cite{c}.",
    "See \\ref{sec:intro} and \\ref{sec:nope}.",
    "\\label{sec:intro}",
  ].join("\n");
  const bib = [
    "@article{a,",
    "  title = {A},",
    "}",
    "@book{d,",
    "  title = {D},",
    "}",
    "@misc{d,",
    "  title = {Again},",
    "}",
  ].join("\n");
  const r = audit({ sources: [{ file: "main.tex", text: main }], bibText: bib });
  assert.deepEqual(r.missing.map((m) => m.key), ["b", "c"]);
  assert.deepEqual(r.unused.map((u) => u.key), ["d"]);
  assert.deepEqual(r.duplicateEntries.map((d) => d.key), ["d"]);
  assert.deepEqual(r.undefinedLabels.map((d) => d.key), ["sec:nope"]);
  assert.deepEqual(r.duplicateLabels.map((d) => d.key), ["sec:intro"]);
  assert.equal(r.counts.missing, 2);
});

test("audit: nocite{*} marks every entry used", () => {
  const r = audit({
    sources: [{ file: "main.tex", text: "\\nocite{*}" }],
    bibText: "@article{a,}",
  });
  assert.equal(r.unused.length, 0);
});

test("refs: inputs and bibliography, comments skipped", () => {
  const tex = [
    "\\input{preamble}",
    "% \\input{front}",
    "\\include{figs/a} % trailing",
    "\\bibliography{references,extra}",
  ].join("\n");
  assert.deepEqual(refsIn(tex), {
    inputs: ["preamble", "figs/a"],
    bibliographies: ["references", "extra"],
  });
});

test("outline: levels, nested braces, comments and labels", () => {
  const tex = [
    "\\part{Intro}",
    "% \\chapter{Hidden}",
    "\\chapter{Models}\\label{ch:models}",
    "\\section{A \\emph{nested} title}",
    "\\subsection{Small}",
  ].join("\n");
  const rows = parseOutline(tex);
  assert.deepEqual(rows.map((r) => [r.level, r.title]),
    [[0, "Intro"], [1, "Models"], [2, "A nested title"], [3, "Small"]]);
  assert.equal(rows[1].line, 3);
  assert.equal(rows[1].label, "ch:models");
  assert.equal(plainTitle("\\textbf{Bold}"), "Bold");
});
