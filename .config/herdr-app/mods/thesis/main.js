// Thesis cockpit: build diagnostics, citation audit, nomenclature and
// outline for one LaTeX thesis, in one panel.
//
// - Build runs `tectonic --keep-logs` by hand and parses `main.log`
//   (log.js). Sources are never built on save: a dot marks a stale build.
// - Cites audits the `\input` tree against `references.bib` (audit.js).
// - Nomen runs the tesis-redaccion nomenclatura script and groups its
//   findings.
// - Outline lists part/chapter/section headings (outline.js).
//
// Clicking a finding previews its source; the preview header opens it in
// Neovim at the line. Publishes shared("thesis.status") for other mods.
//
// Props: { folder, main, bib } (defaults below; "~" is your home).
import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import {
  props, theme, home, exec, readTextFile, watchFolder, run, shared,
  setShared, checking, nextCommand,
} from "herdr";
import { audit, refsIn } from "./audit.js";
import { parseOutline } from "./outline.js";
import { parseLatexLog } from "./log.js";

const DEFAULT_FOLDER = "~/docs/research/thermo/thesis";
const DEFAULT_MAIN = "main.tex";
const DEFAULT_BIB = "references.bib";
const NOMEN = "~/.claude/skills/tesis-redaccion/scripts/nomenclatura.py";
const BUILD_TIMEOUT_MS = 240 * 1000;
const NOMEN_TIMEOUT_MS = 120 * 1000;
const BUILD_CMD = ["--keep-logs", "--print"];
const TEXT_PX = 12.5;
const META_PX = 11;
const PREVIEW_LINES = 7;
const STATUS_KEY = "thesis.status";
const TABS = ["build", "cites", "nomen", "outline"];
const TAB_LABEL = {
  build: "Build", cites: "Cites", nomen: "Nomen", outline: "Outline",
};
const MAX_SOURCES = 200;

const expand = (p) => String(p ?? "").replace(/^~(?=\/|$)/, home());
const join = (a, b) => b.startsWith("/") ? b
  : `${a.replace(/\/+$/, "")}/${b}`;
const dirname = (p) => p.replace(/\/[^/]*$/, "") || "/";
const base = (p) => p.replace(/\/+$/, "").split("/").pop() || p;

/** "x" or "x.tex", resolved next to the file that named it. */
function sourcePath(from, ref) {
  const clean = ref.replace(/^\.\//, "");
  const path = join(dirname(from), clean);
  return path.endsWith(".tex") ? path : `${path}.tex`;
}

/** Launch a GUI program without tying up `exec` for its whole lifetime. */
function launch(cmd, args, cwd) {
  return exec("sh", ["-c", 'setsid -f "$@" >/dev/null 2>&1', "launch",
    cmd, ...args], { cwd });
}

/** First JSON array in a stream that may carry a banner. */
function firstJson(text) {
  const at = String(text ?? "").indexOf("[");
  if (at < 0) throw new Error("no JSON in nomenclatura output");
  return JSON.parse(text.slice(at));
}

export default class Thesis extends View {
  init(_props, cx) {
    const p = props() ?? {};
    this.folder = expand(p.folder ?? DEFAULT_FOLDER);
    this.mainPath = join(this.folder, p.main ?? DEFAULT_MAIN);
    this.bibPath = join(this.folder, p.bib ?? DEFAULT_BIB);
    this.tab = "build";
    this.sources = [];
    this.bibText = "";
    this.audit = null;
    this.outline = [];
    this.build = null;
    this.building = false;
    this.buildError = null;
    this.stale = false;
    this.loadError = null;
    this.sel = null;
    this.preview = null;
    this.nomen = null;
    this.nomenError = null;
    this.nomenRunning = false;
    this.token = 0;
    this.previewToken = 0;
    if (!checking()) {
      this.refresh(cx);
      this.watch(cx);
      this.listen(cx);
    }
  }

  /** Palette and key commands: "build", "nomen", "refresh". */
  listen(cx) {
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "build") this.buildNow(cx);
        else if (command === "nomen") this.runNomen(cx);
        else this.refresh(cx);
        cx.notify();
      }
    });
  }

  // ---- reading -------------------------------------------------------

  /** Every .tex reachable from main.tex through \input / \include. */
  async loadSources() {
    const seen = new Set(), out = [];
    const queue = [this.mainPath];
    while (queue.length && out.length < MAX_SOURCES) {
      const path = queue.shift();
      if (seen.has(path)) continue;
      seen.add(path);
      let text;
      try {
        text = await readTextFile(path);
      } catch {
        text = null;
      }
      if (text == null) continue;
      out.push({ file: path, text });
      for (const ref of refsIn(text).inputs) {
        queue.push(sourcePath(path, ref));
      }
    }
    return out;
  }

  refresh(cx) {
    const token = ++this.token;
    cx.spawn(async (cx) => {
      const sources = await this.loadSources();
      let bibText = null;
      try {
        bibText = await readTextFile(this.bibPath);
      } catch {
        bibText = null;
      }
      if (token !== this.token) return;
      this.sources = sources;
      this.bibText = bibText ?? "";
      this.loadError = bibText == null
        ? `No ${base(this.bibPath)} at ${this.bibPath}` : null;
      this.recount();
      cx.notify();
    });
  }

  /** Recompute the pure views over the sources already in memory. */
  recount() {
    const main = this.sources.find((s) => s.file === this.mainPath);
    this.audit = audit({
      sources: this.sources.map(({ file, text }) => ({
        file: this.rel(file), text,
      })),
      bibText: this.bibText,
    });
    this.outline = main ? parseOutline(main.text) : [];
    this.publish();
  }

  publish() {
    const b = this.build;
    const value = {
      errors: b?.errors ?? null,
      warnings: b?.warnings ?? null,
      pages: b?.pages ?? null,
      stale: this.stale,
      building: this.building,
      at: b?.at ?? null,
    };
    if (JSON.stringify(value) !== JSON.stringify(shared(STATUS_KEY) ?? null)) {
      setShared(STATUS_KEY, value);
    }
  }

  /** Follow edits made outside Herdr (Neovim, the sync timer). */
  watch(cx) {
    cx.spawn(async (cx) => {
      for (;;) {
        let paths = [];
        try {
          paths = await watchFolder(this.folder);
        } catch {
          return; // the build button still works without a watch
        }
        // Building writes the PDF and the log: only sources make a build stale.
        if (!paths.some((p) => /\.(tex|bib|cls|sty)$/i.test(p))) continue;
        this.stale = true;
        this.publish();
        this.refresh(cx);
        cx.notify();
      }
    });
  }

  // ---- actions -------------------------------------------------------

  rel(path) {
    const prefix = this.folder.replace(/\/+$/, "") + "/";
    return path.startsWith(prefix) ? path.slice(prefix.length) : path;
  }

  /** Point diagnostics with an impossible line back at the main file. */
  fixFiles(diagnostics) {
    const main = this.rel(this.mainPath);
    for (const d of diagnostics) {
      const src = this.sources.find((s) => this.rel(s.file) === d.file);
      if (!src) {
        d.file = main;
      } else if (d.line && d.line > src.text.split("\n").length) {
        d.file = main;
      }
    }
  }

  buildNow(cx) {
    if (this.building) return;
    this.building = true;
    this.buildError = null;
    this.publish();
    cx.spawn(async (cx) => {
      const args = [...BUILD_CMD, base(this.mainPath)];
      let result = null, failure = null;
      try {
        result = await exec("tectonic", args, {
          cwd: this.folder, timeout: BUILD_TIMEOUT_MS,
        });
      } catch (e) {
        failure = String(e);
      }
      let logText = null;
      try {
        logText = await readTextFile(
          join(this.folder, `${base(this.mainPath).replace(/\.tex$/, "")}.log`),
        );
      } catch {
        logText = null;
      }
      const parsed = parseLatexLog(logText ?? result?.stdout ?? "", {
        defaultFile: this.rel(this.mainPath),
        sources: this.sources.map((s) => this.rel(s.file)),
        sourceTexts: new Map(
          this.sources.map((s) => [this.rel(s.file), s.text]),
        ),
      });
      this.fixFiles(parsed.diagnostics);
      const ok = !failure && result?.code === 0 && parsed.errors === 0;
      this.build = {
        ...parsed,
        ok,
        code: result?.code ?? null,
        at: Date.now(),
        log: logText != null,
      };
      this.buildError = failure
        ?? (result && result.code !== 0 && !parsed.errors
          ? (result.stderr || result.stdout).trim().split("\n").slice(-3)
            .join(" ")
          : null);
      if (!failure && result?.code === 0) this.stale = false;
      this.building = false;
      this.publish();
      cx.notify();
    });
  }

  runNomen(cx) {
    if (this.nomenRunning) return;
    this.nomenRunning = true;
    this.nomenError = null;
    cx.spawn(async (cx) => {
      try {
        const r = await exec("python3", [
          "-I", expand(NOMEN), base(this.mainPath), "--tesis", ".",
          "--json",
        ], { cwd: this.folder, timeout: NOMEN_TIMEOUT_MS });
        if (r.code !== 0) throw new Error(r.stderr.trim().split("\n").pop());
        this.nomen = firstJson(r.stdout);
      } catch (e) {
        this.nomen = null;
        this.nomenError = `nomenclatura failed: ${e}`;
      }
      this.nomenRunning = false;
      cx.notify();
    });
  }

  openAt(file, line) {
    const path = file.startsWith("/") ? file : join(this.folder, file);
    const argv = line ? ["nvim", `+${line}`, path] : ["nvim", path];
    run("tab.new", { name: base(path), folder: this.folder, argv });
  }

  previewAt(file, line, cx) {
    const path = file.startsWith("/") ? file : join(this.folder, file);
    const token = ++this.previewToken;
    this.sel = { file, line };
    this.preview = { file, line, rows: null, error: null };
    cx.spawn(async (cx) => {
      let text;
      try {
        text = await readTextFile(path);
      } catch {
        text = null;
      }
      if (token !== this.previewToken) return;
      if (text == null) {
        this.preview = {
          file, line, rows: null, error: `Can't read ${file}`,
        };
        cx.notify();
        return;
      }
      const all = text.split("\n");
      const center = line ?? 1;
      const first = Math.max(1, center - PREVIEW_LINES);
      const last = Math.min(all.length, center + PREVIEW_LINES);
      this.preview = {
        file, line, error: null, first,
        rows: all.slice(first - 1, last),
      };
      cx.notify();
    });
  }

  copy(text, cx) {
    cx.write_to_clipboard(text);
  }

  openPdf(cx) {
    const pdf = join(this.folder,
      `${base(this.mainPath).replace(/\.tex$/, "")}.pdf`);
    launch("zathura", [pdf], this.folder).catch((e) => {
      this.buildError = `Can't open the PDF: ${e}`;
      cx.notify();
    });
  }

  select(tab, cx) {
    this.tab = tab;
    if (tab === "nomen" && this.nomen == null && !this.nomenRunning) {
      this.runNomen(cx);
    }
    cx.notify();
  }

  // ---- chrome --------------------------------------------------------

  button(t, label, on_click, opts = {}) {
    return div().id(`th-btn-${opts.id ?? label}`).flex_none().h(22).px(8)
      .rounded(5).cursor_pointer().text_size(META_PX + 0.5)
      .bg(opts.loud ? t.accent : t.raised)
      .text_color(opts.loud ? t.accent_foreground : t.muted)
      .hover((s) => s.text_color(opts.loud ? t.accent_foreground : t.accent))
      .tooltip(opts.tip ?? label)
      .on_click(on_click)
      .child(label);
  }

  badge(t, n, loud) {
    if (!n) return null;
    return div().flex_none().px(5).rounded(4).text_size(10)
      .bg(loud ? t.blocked : t.raised)
      .text_color(loud ? t.background : t.muted).child(String(n));
  }

  status(t) {
    if (this.building) return "building…";
    if (this.buildError) return this.buildError;
    const b = this.build;
    if (!b) return this.stale ? "sources changed" : "not built";
    const bits = [];
    if (b.pages != null) bits.push(`${b.pages} pp`);
    if (b.errors) bits.push(`${b.errors} err`);
    if (b.warnings) bits.push(`${b.warnings} warn`);
    if (b.rerun) bits.push("rerun");
    if (this.stale) bits.push("stale");
    return bits.join(" · ") || "built";
  }

  header(t) {
    const c = this.counts();
    return h_flex().flex_none().h(34).px(12).gap(8).items_center()
      .child(div().flex_none().font_medium().text_color(t.accent)
        .child("Thesis"))
      .child(div().flex_1().min_w(0).truncate().text_size(META_PX)
        .text_color(this.build?.ok === false || this.buildError
          ? t.blocked : t.dim)
        .tooltip(this.buildError ?? this.folder)
        .child(this.status(t)))
      .child(this.button(t, "Build", (_e, cx) => this.buildNow(cx), {
        id: "build", loud: this.stale || Boolean(this.buildError),
        tip: "tectonic --keep-logs",
      }))
      .child(this.button(t, "PDF", (_e, cx) => this.openPdf(cx), {
        id: "pdf", tip: "Open main.pdf in zathura",
      }))
      .child(this.button(t, "log", () => this.openAt(
        `${base(this.mainPath).replace(/\.tex$/, "")}.log`, null), {
        id: "log", tip: "Open the LaTeX log in Neovim",
      }))
      .when(c.build > 0, (el) => el.child(this.badge(t, c.build, true)));
  }

  counts() {
    const a = this.audit;
    return {
      build: (this.build?.errors ?? 0) + (this.build?.warnings ?? 0),
      cites: a ? Object.values(a.counts).reduce((n, v) => n + v, 0) : 0,
      nomen: this.nomen ? this.nomen.length : 0,
      outline: this.outline.length,
    };
  }

  tabs(t) {
    const c = this.counts();
    return h_flex().flex_none().h(28).px(8).gap(2).items_center()
      .children(TABS.map((tab) => {
        const on = tab === this.tab;
        const n = c[tab];
        return h_flex().id(`th-tab-${tab}`).flex_none().h(24).px(8).gap(5)
          .items_center().rounded(5).cursor_pointer()
          .bg(on ? t.selected : t.chrome)
          .text_color(on ? t.foreground : t.dim)
          .hover((s) => s.text_color(on ? t.foreground : t.accent))
          .on_click((_e, cx) => this.select(tab, cx))
          .child(TAB_LABEL[tab])
          .when(Boolean(n), (el) => el.child(this.badge(t, n,
            tab === "build" && Boolean(this.build?.errors))));
      }));
  }

  // ---- rows ----------------------------------------------------------

  /** One clickable finding line. `meta` goes right, dimmed. */
  row(t, opts) {
    const { id, label, meta, color, selected, on_click, tip } = opts;
    return h_flex().id(id).w_full().min_h(24).px(10).py(2).gap(8)
      .items_center().rounded(5).cursor_pointer()
      .when(Boolean(selected), (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover))
      .tooltip(tip ?? label)
      .on_click(on_click)
      .child(div().flex_1().min_w(0).truncate()
        .text_color(color ?? t.foreground).child(label))
      .when(Boolean(meta), (el) => el.child(
        div().flex_none().text_size(META_PX).text_color(t.dim)
          .child(meta)))
      .when(Boolean(opts.trailing), (el) => el.child(opts.trailing));
  }

  /** A small chip that copies text and keeps the click to itself. */
  copyChip(t, label, text, id) {
    return div().id(id).flex_none().h(18).px(5).rounded(4)
      .text_size(10).bg(t.raised).text_color(t.muted).cursor_pointer()
      .tooltip(`Copy ${text}`)
      .hover((s) => s.text_color(t.accent))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        this.copy(text, cx);
      })
      .child(label);
  }

  section(t, label, count, rows) {
    return v_flex().flex_none().gap(1)
      .child(h_flex().h(24).px(10).gap(6).items_center()
        .child(div().text_size(META_PX).text_color(t.muted).child(label))
        .child(div().text_size(META_PX).text_color(t.dim)
          .child(String(count))))
      .children(rows);
  }

  empty(t, text) {
    return div().px(12).py(8).text_size(TEXT_PX).text_color(t.dim)
      .child(text);
  }

  // ---- build tab -----------------------------------------------------

  renderBuild(t) {
    const b = this.build;
    if (this.building) return this.empty(t, "Building…");
    if (this.buildError) {
      return div().p(12).text_size(TEXT_PX).text_color(t.blocked)
        .child(this.buildError);
    }
    if (!b) {
      return this.empty(t, this.stale
        ? "Sources changed since the last build. Press Build."
        : "No build yet. Press Build to run tectonic.");
    }
    const rows = b.diagnostics.map((d, i) => {
      const line = d.line ? `:${d.line}` : "";
      const error = d.severity === "error";
      return this.row(t, {
        id: `th-diag-${i}`,
        label: d.message,
        meta: `${base(d.file ?? "")}${line}`,
        color: error ? t.blocked : d.kind === "font" ? t.dim : t.muted,
        selected: this.sel?.file === d.file && this.sel?.line === d.line,
        tip: `${d.severity} · ${d.kind} · ${d.file ?? ""}`,
        on_click: (_e, cx) => this.previewAt(d.file ?? base(this.mainPath),
          d.line, cx),
      });
    });
    const boxes = [];
    if (b.boxes?.overfull) boxes.push(`${b.boxes.overfull} overfull`);
    if (b.boxes?.underfull) boxes.push(`${b.boxes.underfull} underfull`);
    return v_flex().flex_none().gap(2).py(2)
      .when(b.diagnostics.length === 0, (el) => el.child(
        this.empty(t, b.ok ? "Clean build." : "No diagnostics parsed.")))
      .child(this.section(t, "Diagnostics", b.diagnostics.length, rows))
      .when(boxes.length > 0, (el) => el.child(
        div().px(12).py(4).text_size(META_PX).text_color(t.dim)
          .child(`Boxes: ${boxes.join(" · ")}`)))
      .when(b.rerun, (el) => el.child(
        div().px(12).py(4).text_size(META_PX).text_color(t.muted)
          .child("LaTeX asked for a rerun; build again.")));
  }

  // ---- cites tab -----------------------------------------------------

  placesMeta(places) {
    if (!places?.length) return "";
    const p = places[0];
    return `${base(p.file)}:${p.line}${places.length > 1
      ? ` +${places.length - 1}` : ""}`;
  }

  renderCites(t) {
    const a = this.audit;
    if (!a) return this.empty(t, "Reading sources…");
    const out = [];
    let i = 0;
    const group = (label, list, rowFor) => {
      if (!list.length) return null;
      out.push(this.section(t, label, list.length,
        list.map((entry) => rowFor(entry, i++))));
    };
    group("Missing from references.bib", a.missing, (entry, n) =>
      this.row(t, {
        id: `th-missing-${n}`,
        label: `\\cite{${entry.key}}`,
        meta: this.placesMeta(entry.places),
        color: t.blocked,
        tip: "Click for the source · copy \\cite",
        trailing: this.copyChip(t, "copy", `\\cite{${entry.key}}`,
          `th-copy-missing-${n}`),
        on_click: (_e, cx) => this.previewAt(entry.places[0].file,
          entry.places[0].line, cx),
      }));
    group("Unused entries", a.unused, (entry, n) =>
      this.row(t, {
        id: `th-unused-${n}`,
        label: entry.key,
        meta: `${base(this.bibPath)}:${entry.line}`,
        color: t.dim,
        on_click: (_e, cx) => this.previewAt(this.bibPath, entry.line, cx),
      }));
    group("Duplicate bib keys", a.duplicateEntries, (entry, n) =>
      this.row(t, {
        id: `th-dupentry-${n}`,
        label: entry.key,
        meta: entry.lines.join(", "),
        color: t.muted,
        on_click: (_e, cx) => this.previewAt(this.bibPath, entry.lines[0],
          cx),
      }));
    group("Undefined labels", a.undefinedLabels, (entry, n) =>
      this.row(t, {
        id: `th-badref-${n}`,
        label: entry.key,
        meta: this.placesMeta(entry.places),
        color: t.blocked,
        on_click: (_e, cx) => this.previewAt(entry.places[0].file,
          entry.places[0].line, cx),
      }));
    group("Duplicate labels", a.duplicateLabels, (entry, n) =>
      this.row(t, {
        id: `th-duplabel-${n}`,
        label: entry.key,
        meta: this.placesMeta(entry.places),
        color: t.muted,
        on_click: (_e, cx) => this.previewAt(entry.places[0].file,
          entry.places[0].line, cx),
      }));
    if (!out.length) {
      return v_flex().flex_none().gap(2)
        .child(this.empty(t, this.loadError ?? "No citation problems."))
        .when(!this.loadError, (el) => el.child(
          div().px(12).text_size(META_PX).text_color(t.dim)
            .child(`${this.sources.length} sources · ${
              a.counts.missing + a.counts.unused} bib notes`)));
    }
    return v_flex().flex_none().gap(2).py(2).children(out);
  }

  // ---- nomen tab -----------------------------------------------------

  renderNomen(t) {
    if (this.nomenRunning) return this.empty(t, "Running nomenclatura…");
    if (this.nomenError) {
      return v_flex().flex_none().gap(6).p(12)
        .child(div().text_size(TEXT_PX).text_color(t.blocked)
          .child(this.nomenError))
        .child(this.button(t, "Retry", (_e, cx) => this.runNomen(cx),
          { id: "nomen-retry" }));
    }
    if (!this.nomen) {
      return v_flex().flex_none().gap(6).p(12)
        .child(div().text_size(TEXT_PX).text_color(t.dim)
          .child("Checks symbols, acronyms and cross-references."))
        .child(this.button(t, "Run nomenclatura",
          (_e, cx) => this.runNomen(cx), { id: "nomen-run" }));
    }
    if (!this.nomen.length) return this.empty(t, "No nomenclature findings.");
    return v_flex().flex_none().gap(2).py(2)
      .children(this.nomen.map((g, gi) => v_flex().flex_none().gap(1)
        .child(h_flex().h(24).px(10).gap(6).items_center()
          .child(div().flex_none().text_size(META_PX).text_color(t.accent)
            .child(g.id ?? ""))
          .child(div().flex_1().min_w(0).truncate().text_size(META_PX)
            .text_color(t.muted).child(g.titulo ?? g.grupo ?? ""))
          .child(div().flex_none().text_size(META_PX).text_color(t.dim)
            .child(g.n != null ? `×${g.n}` : "")))
        .children((g.lugares ?? []).map((place, pi) => {
          const [file, line, snippet] = place;
          return this.row(t, {
            id: `th-nomen-${gi}-${pi}`,
            label: String(snippet ?? "").trim(),
            meta: `${base(file)}:${line}`,
            color: t.dim,
            selected: this.sel?.file === file && this.sel?.line === line,
            tip: g.sugerencia ?? g.titulo ?? "",
            on_click: (_e, cx) => this.previewAt(file, line, cx),
          });
        }))
        .when(Boolean(g.sugerencia), (el) => el.child(
          div().px(10).text_size(META_PX).text_color(t.dim)
            .child(g.sugerencia)))));
  }

  // ---- outline tab ---------------------------------------------------

  renderOutline(t) {
    if (!this.outline.length) {
      return this.empty(t, this.loadError ?? "No headings found.");
    }
    return v_flex().flex_none().gap(1).py(2)
      .children(this.outline.map((row, i) => this.row(t, {
        id: `th-outline-${i}`,
        label: row.title,
        meta: row.label ?? "",
        color: row.level <= 1 ? t.foreground : t.muted,
        selected: this.sel?.file === base(this.mainPath)
          && this.sel?.line === row.line,
        tip: `${row.kind} · line ${row.line}`,
        on_click: (_e, cx) => this.previewAt(base(this.mainPath), row.line,
          cx),
      })));
  }

  // ---- preview -------------------------------------------------------

  renderPreview(t) {
    const p = this.preview;
    if (!p) return null;
    const where = `${p.file}${p.line ? `:${p.line}` : ""}`;
    return v_flex().flex_none().border_t(1).border_color(t.border)
      .child(h_flex().flex_none().h(24).px(10).gap(8).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(META_PX)
          .text_color(t.muted).child(where))
        .child(this.button(t, "open ↗", () => this.openAt(p.file, p.line),
          { id: "preview-open", tip: "Open in Neovim at this line" })))
      .child(v_flex().flex_none().px(10).py(4).gap(0)
        .when(p.error != null, (el) => el.child(
          div().text_size(META_PX).text_color(t.blocked).child(p.error)))
        .children((p.rows ?? []).map((text, i) => {
          const n = (p.first ?? 1) + i;
          const on = p.line === n;
          return h_flex().id(`th-prev-${i}`).gap(8).h(16)
            .when(on, (el) => el.bg(t.selected))
            .child(div().flex_none().w(34).text_right().text_size(META_PX)
              .text_color(on ? t.accent : t.dim).child(String(n)))
            .child(div().flex_1().min_w(0).truncate().text_size(META_PX)
              .text_color(on ? t.foreground : t.muted)
              .child(text || " "));
        })));
  }

  // ---- render --------------------------------------------------------

  render() {
    const t = theme();
    const body = this.tab === "build" ? this.renderBuild(t)
      : this.tab === "cites" ? this.renderCites(t)
        : this.tab === "nomen" ? this.renderNomen(t)
          : this.renderOutline(t);
    const inner = v_flex().flex_1().min_h(0).overflow_y_scrollbar();
    if (this.sel && this.preview) {
      return v_flex().id("thesis").size_full().min_h(0).bg(t.chrome)
        .text_size(TEXT_PX).text_color(t.foreground)
        .child(this.header(t))
        .child(this.tabs(t))
        .child(inner.child(body))
        .child(this.renderPreview(t));
    }
    return v_flex().id("thesis").size_full().min_h(0).bg(t.chrome)
      .text_size(TEXT_PX).text_color(t.foreground)
      .child(this.header(t))
      .child(this.tabs(t))
      .child(inner.child(body));
  }
}
