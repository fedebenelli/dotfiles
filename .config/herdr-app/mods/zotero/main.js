// Zotero panel: recent items and search, with the citation key the thesis
// bibliography uses.
//
// - Lists recent items on open; the search field queries the library.
// - Selecting an item fetches its Better BibTeX key and annotations.
// - Copies the citation key, `\cite{key}` or the BibTeX entry (renamed to
//   that key, so it drops straight into references.bib).
// - Opens the PDF in the Zotero reader, or in zathura.
//
// No polling: every fetch starts from a click.
import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { theme, exec, checking } from "herdr";
import {
  itemOf, authorLine, year, citationKey, bibtexKey, renameBibtexKey,
  parseEnvelope, localPath, venue, rowMeta, tags,
} from "./format.js";

const TEXT_PX = 12.5;
const META_PX = 11;
const RECENT_LIMIT = 20;
const ANNOTATION_LIMIT = 40;
const EXEC_TIMEOUT_MS = 20 * 1000;
const PLACEHOLDER = "Search Zotero (title, author, DOI)";

/** Launch a GUI program without tying up `exec` for its whole lifetime. */
function launch(cmd, args) {
  return exec("sh", ["-c", 'setsid -f "$@" >/dev/null 2>&1', "launch",
    cmd, ...args]);
}

async function cli(args) {
  const r = await exec("zotero-cli", [...args, "--json"], {
    timeout: EXEC_TIMEOUT_MS,
  });
  if (r.code !== 0 && !r.stdout.trim()) {
    throw new Error(r.stderr.trim() || "zotero-cli failed");
  }
  return parseEnvelope(r.stdout);
}

/** Zotero closed is the common failure: say so instead of the errno. */
function friendly(error) {
  const text = String(error ?? "");
  if (/Connection refused|ECONNREFUSED|not running/i.test(text)) {
    return "Zotero is not running. Start it, then Retry.";
  }
  return text;
}

export default class Zotero extends View {
  init(_props, cx) {
    this.input = InputState.new({ placeholder: PLACEHOLDER });
    this.input.on("submit", (_e, cx) => this.search(cx));
    this.query = "";
    this.items = null;
    this.loading = false;
    this.error = null;
    this.selected = null;
    this.meta = null;
    this.annotations = null;
    this.detailError = null;
    this.token = 0;
    this.detailToken = 0;
    this.busy = null;
    if (!checking()) this.load("", cx);
  }

  // ---- fetching ------------------------------------------------------

  load(query, cx) {
    const token = ++this.token;
    this.loading = true;
    this.error = null;
    this.query = query;
    const args = query
      ? ["search", query]
      : ["get", "recent", "--limit", String(RECENT_LIMIT)];
    cx.spawn(async (cx) => {
      let data = null, failure = null;
      try {
        data = await cli(args);
      } catch (e) {
        failure = friendly(e);
      }
      if (token !== this.token) return;
      this.loading = false;
      this.error = failure;
      if (!failure) {
        this.items = data?.items ?? [];
        const still = this.items.find((i) => i.key === this.selected);
        if (!still && this.selected) this.clearSelection();
      }
      cx.notify();
    });
  }

  search(cx) {
    this.load(this.input.value().trim(), cx);
  }

  select(key, cx) {
    if (this.selected === key) {
      this.clearSelection();
      cx.notify();
      return;
    }
    this.selected = key;
    this.meta = null;
    this.annotations = null;
    this.detailError = null;
    const token = ++this.detailToken;
    cx.spawn(async (cx) => {
      const [meta, anns] = await Promise.all([
        cli(["get", "metadata", key]).catch((e) => ({ error: e })),
        cli(["annotations", "list", "--item-key", key, "--limit",
          String(ANNOTATION_LIMIT)]).catch((e) => ({ error: e })),
      ]);
      if (token !== this.detailToken) return;
      if (meta?.error) {
        this.detailError = friendly(meta.error);
      } else {
        this.meta = itemOf(meta);
      }
      this.annotations = Array.isArray(anns) ? anns
        : (anns?.annotations ?? anns?.items ?? []);
      if (anns?.error) this.detailError ??= friendly(anns.error);
      cx.notify();
    });
  }

  clearSelection() {
    this.selected = null;
    this.meta = null;
    this.annotations = null;
    this.detailError = null;
    this.detailToken++;
  }

  /** The row the list knows, merged with the fuller metadata when loaded. */
  current() {
    const row = this.items?.find((i) => i.key === this.selected) ?? null;
    return this.selected ? (this.meta ?? row) : null;
  }

  // ---- actions -------------------------------------------------------

  copy(text, cx) {
    cx.write_to_clipboard(text);
  }

  copyKey(cx) {
    const key = citationKey(this.meta);
    if (key) this.copy(key, cx);
  }

  copyCite(cx) {
    const key = citationKey(this.meta);
    if (key) this.copy(`\\cite{${key}}`, cx);
  }

  copyBibtex(cx) {
    const key = this.selected;
    if (!key) return;
    this.runAction("bibtex", cx, async (cx) => {
      const data = await cli(["get", "bibtex", key]);
      const cite = citationKey(this.meta);
      const entry = renameBibtexKey(data?.bibtex ?? "", cite);
      this.copy(entry, cx);
    });
  }

  openInZotero(cx) {
    const key = this.selected;
    if (!key) return;
    this.runAction("open", cx, async () => {
      await cli(["open", key]);
    });
  }

  openPdf(cx) {
    const key = this.selected;
    if (!key) return;
    this.runAction("pdf", cx, async () => {
      const data = await cli(["path", key]);
      const path = localPath(data?.text ?? "");
      if (!path) throw new Error("No local PDF attachment");
      await launch("zathura", [path]);
    });
  }

  openAnnotation(annotation, cx) {
    const item = annotation.item_key ?? this.selected;
    if (!item) return;
    this.runAction(`ann-${annotation.annotation_key}`, cx, async () => {
      await cli(["open", item, "--annotation", annotation.annotation_key]);
    });
  }

  /** Run one action, showing its failure in the detail area. */
  runAction(name, cx, work) {
    this.busy = name;
    this.detailError = null;
    cx.spawn(async (cx) => {
      try {
        await work(cx);
      } catch (e) {
        this.detailError = friendly(e);
      }
      this.busy = null;
      cx.notify();
    });
  }

  // ---- chrome --------------------------------------------------------

  button(t, label, on_click, opts = {}) {
    const disabled = Boolean(opts.disabled);
    return div().id(`zot-btn-${opts.id ?? label}`).flex_none().h(20)
      .px(6).rounded(4).text_size(META_PX)
      .cursor_pointer()
      .when(disabled, (el) => el.opacity(0.4))
      .when(!disabled, (el) => el
        .bg(opts.loud ? t.accent : t.raised)
        .text_color(opts.loud ? t.accent_foreground : t.muted)
        .hover((s) => s.text_color(opts.loud
          ? t.accent_foreground : t.accent)))
      .when(disabled, (el) => el.bg(t.chrome).text_color(t.dim))
      .tooltip(opts.tip ?? label)
      .on_click((e, cx) => {
        if (disabled) return;
        on_click(e, cx);
      })
      .child(div().when(Boolean(opts.width), (el) =>
        el.max_w(opts.width).truncate()).child(label));
  }

  itemRow(t, item) {
    const on = item.key === this.selected;
    return v_flex().id(`zot-item-${item.key}`).w_full().flex_none().px(10)
      .py(4).gap(1).rounded(5).cursor_pointer()
      .when(on, (el) => el.bg(t.selected))
      .hover((s) => s.bg(t.hover))
      .tooltip(item.title ?? "")
      .on_click((_e, cx) => this.select(item.key, cx))
      .child(div().w_full().truncate()
        .text_color(on ? t.foreground : t.muted)
        .child(item.title ?? item.key))
      .child(div().w_full().truncate().text_size(META_PX).text_color(t.dim)
        .child(rowMeta(item) || venue(item)));
  }

  detail(t) {
    const item = this.current();
    if (!item) return null;
    const meta = this.meta;
    const key = citationKey(meta);
    const anns = this.annotations ?? [];
    return v_flex().flex_none().border_t(1).border_color(t.border)
      .child(h_flex().flex_none().h(26).px(10).gap(6).items_center()
        .child(div().flex_1().min_w(0).truncate().font_medium()
          .child(item.title ?? item.key))
        .child(div().id("zot-close").flex_none().cursor_pointer()
          .text_color(t.dim).hover((s) => s.text_color(t.accent))
          .tooltip("Close").on_click((_e, cx) => {
            this.clearSelection();
            cx.notify();
          }).child("×")))
      .child(h_flex().flex_none().gap(4).flex_wrap().px(10).pb(3)
        .child(this.button(t, key ?? "no cite key",
          (_e, cx) => this.copyKey(cx), {
            id: "key", disabled: !key, loud: true, width: 150,
            tip: key ? `Copy ${key}` : "No citation key",
          }))
        .child(this.button(t, "\\cite", (_e, cx) => this.copyCite(cx), {
          id: "cite", disabled: !key, tip: "Copy \\cite{key}",
        }))
        .child(this.button(t, "BibTeX", (_e, cx) => this.copyBibtex(cx), {
          id: "bibtex", tip: "Copy the entry with this key",
        }))
        .child(this.button(t, "Open", (_e, cx) => this.openInZotero(cx), {
          id: "open", tip: "Open the PDF in the Zotero reader",
        }))
        .child(this.button(t, "PDF", (_e, cx) => this.openPdf(cx), {
          id: "pdffile", tip: "Open the PDF in zathura",
        })))
      .child(v_flex().id("zot-detail").flex_none().max_h(240).min_h(0)
        .overflow_y_scrollbar().px(10).pb(4).gap(3)
        .child(div().text_size(META_PX).text_color(t.muted)
          .child(authorLine(item) || "No authors"))
        .child(div().text_size(META_PX).text_color(t.dim)
          .child([venue(item), year(item)].filter(Boolean).join(" · ")))
        .when(Boolean(item.DOI ?? item.doi), (el) => el.child(
          div().text_size(META_PX).text_color(t.dim)
            .child(`doi:${item.DOI ?? item.doi}`)))
        .when(tags(item).length > 0, (el) => el.child(
          h_flex().gap(4).flex_wrap().children(tags(item).map((tag) => div()
            .px(4).rounded(3).bg(t.raised).text_size(10).text_color(t.muted)
            .child(tag)))))
        .when(this.detailError != null, (el) => el.child(
          div().text_size(META_PX).text_color(t.blocked)
            .child(this.detailError)))
        .when(meta == null && this.detailError == null, (el) => el.child(
          div().text_size(META_PX).text_color(t.dim)
            .child("Reading metadata…")))
        .when(anns.length > 0, (el) => el.child(
          div().pt(2).text_size(META_PX).text_color(t.muted)
            .child(`Highlights (${anns.length})`)))
        .children(anns.map((a, i) => h_flex()
          .id(`zot-ann-${i}`).flex_none().gap(6).py(2).items_start()
          .cursor_pointer()
          .hover((s) => s.bg(t.hover))
          .tooltip(a.comment || a.text || "")
          .on_click((_e, cx) => this.openAnnotation(a, cx))
          .child(div().flex_none().w(3).h_full().rounded(1)
            .bg(a.color ?? t.accent))
          .child(div().flex_1().min_w(0).text_size(META_PX)
            .text_color(t.muted)
            .child(String(a.text ?? a.comment ?? "").trim()
              .slice(0, 200) || a.type)))));
  }

  render() {
    const t = theme();
    const items = this.items ?? [];
    return v_flex().id("zotero").size_full().min_h(0).bg(t.chrome)
      .text_size(TEXT_PX).text_color(t.foreground)
      .child(h_flex().flex_none().h(30).px(10).gap(8).items_center()
        .child(div().flex_none().font_medium().text_color(t.accent)
          .child("Zotero"))
        .child(div().flex_1().min_w(0).truncate().text_size(META_PX)
          .text_color(this.error ? t.blocked : t.dim)
          .tooltip(this.error ?? "")
          .child(this.loading ? "reading…"
            : this.error ?? (this.query
              ? `${items.length} for “${this.query}”`
              : `${items.length} items`)))
        .child(div().id("zot-recent").flex_none().text_size(META_PX)
          .text_color(t.dim).cursor_pointer()
          .hover((s) => s.text_color(t.accent))
          .tooltip("Back to recent items")
          .on_click((_e, cx) => {
            this.input.set_value("");
            this.load("", cx);
          }).child("recent")))
      .child(div().flex_none().px(8).pb(4).child(
        Input.new(this.input).h(26).px(8).rounded(6).border_1()
          .border_color(t.input).bg(t.background)
          .text_color(t.foreground)))
      .child(v_flex().id("zot-list").flex_1().min_h(0)
        .overflow_y_scrollbar().px(4).gap(1)
        .when(this.error != null, (el) => el.child(
          v_flex().gap(6).p(8)
            .child(div().text_size(META_PX).text_color(t.blocked)
              .child(this.error))
            .child(this.button(t, "Retry", (_e, cx) =>
              this.load(this.query, cx), { id: "retry" }))))
        .when(this.error == null && !this.loading && items.length === 0,
          (el) => el.child(div().p(8).text_size(META_PX).text_color(t.dim)
            .child(this.query ? "No matches." : "No recent items.")))
        .children(items.map((item) => this.itemRow(t, item))))
      .when(this.selected != null, (el) => el.child(this.detail(t)));
  }
}
