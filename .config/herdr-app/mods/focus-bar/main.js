// Focus bar: one strip that answers "what am I doing, and who is waiting?"
//
// Left:  the NOW line of the shown space. One sentence you write yourself
//        (click to edit, Enter saves, Esc cancels). Each space keeps its own,
//        so coming back to a space tells you where you left it.
// Right: agents waiting on you (blocked, or finished unseen), oldest first.
//        Chips turn loud once they have waited longer than STALE_AFTER_MS.
//        Click a chip to jump to that agent.
// Far right: how long you have been in this space (a time-blindness cue).
//
// State: shared("focus.now") = { [spaceId]: text }. Shared state is saved by
// Herdr per machine, and space ids are per machine, so this is local on
// purpose.
import { View, div } from "gpui-kit";
import { h_flex, InputState, Input } from "gpui-base";
import {
  agents, spaces, theme, run, shared, setShared, setWindowTitle, window,
} from "herdr";

const NOW_KEY = "focus.now";
// Published by the focus-plan mod: { day, current, next } blocks.
const PLAN_KEY = "focus.plan";
const PLAN_CHIP_MAX_PX = 320;
const MINUTE_MS = 60 * 1000;
// Refresh the ages shown on the chips and the time-in-space counter.
const TICK_MS = MINUTE_MS;
// An agent waiting longer than this gets a filled, loud chip.
const STALE_AFTER_MS = 30 * MINUTE_MS;
// Chips shown before collapsing the rest into "+N".
const MAX_CHIPS = 4;
const BAR_TEXT_PX = 13;
const PLACEHOLDER = "What is the one thing you are doing here? (click)";

/** Short age: "<1m", "12m", "3h", "2d". */
function age(ms) {
  const m = Math.floor(ms / MINUTE_MS);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

/** Agents that need the person, oldest wait first. */
function waiting() {
  const rank = { blocked: 0, done: 1 };
  return agents()
    .filter((a) => a.status === "blocked" || a.status === "done")
    .sort((a, b) =>
      (rank[a.status] - rank[b.status]) ||
      ((a.since ?? Infinity) - (b.since ?? Infinity)));
}

export default class FocusBar extends View {
  init(_props, cx) {
    this.editing = false;
    this.spaceId = null;
    this.enteredAt = Date.now();
    this.title = null;
    this.input = InputState.new({ placeholder: PLACEHOLDER });
    this.input.on("submit", (_e, cx) => this.save(cx));
    // Clicking elsewhere keeps what was typed, like a sticky note.
    this.input.on("blur", (_e, cx) => { if (this.editing) this.save(cx); });
    cx.timer.every(TICK_MS, (cx) => {
      if (window()?.visible !== false) cx.notify();
    });
  }

  // Other layouts don't set a title: give the window its default back.
  async close() {
    setWindowTitle(null);
  }

  nowFor(id) {
    return (shared(NOW_KEY) ?? {})[id] ?? "";
  }

  edit(cx) {
    this.editing = true;
    this.input.set_value(this.nowFor(this.spaceId));
    this.input.focus();
    cx.notify();
  }

  save(cx) {
    this.editing = false;
    const all = { ...(shared(NOW_KEY) ?? {}) };
    const text = this.input.value().trim();
    if (text) all[this.spaceId] = text; else delete all[this.spaceId];
    setShared(NOW_KEY, all);
    this.input.blur();
    cx.notify();
  }

  cancel(cx) {
    this.editing = false;
    this.input.blur();
    cx.notify();
  }

  /** Window title = space and its NOW line, so task switchers show it. */
  syncTitle(space, now) {
    const title = space ? (now ? `${space.name}: ${now}` : space.name) : null;
    if (title !== this.title) {
      this.title = title;
      setWindowTitle(title);
    }
  }

  chip(t, a, now) {
    const waited = a.since == null ? null : now - a.since;
    const stale = waited != null && waited > STALE_AFTER_MS;
    const color = a.status === "blocked" ? t.blocked : t.done;
    const label = a.status === "blocked" ? "needs you" : "done";
    const where = a.tab_name && a.tab_name !== String(a.tab_index)
      ? `${a.space_name} · ${a.tab_name}` : a.space_name;
    return h_flex().id(`fb-${a.address}`).flex_none().h(24).px(8).gap(6)
      .items_center().rounded(6).border_1().border_color(color)
      .bg(stale ? color : t.chrome)
      .text_color(stale ? t.background : color)
      .cursor_pointer().hover((s) => s.opacity(0.85))
      .tooltip(`${where}: ${label}${waited == null ? "" : `, ${age(waited)}`}`)
      .on_click(() => run("agent.focus", { terminal: a.address }))
      .child(div().max_w(160).truncate().child(where))
      .when(waited != null, (el) => el.child(
        div().font_semibold().child(age(waited))));
  }

  /** The plan block you're in (or the next one), from the focus-plan mod. */
  planChip(t, date) {
    const plan = shared(PLAN_KEY);
    const block = plan?.current ?? plan?.next;
    if (!block) return null;
    const minute = date.getHours() * 60 + date.getMinutes();
    const inBlock = Boolean(plan.current);
    const left = inBlock ? block.end - minute : block.start - minute;
    const label = inBlock
      ? `⏱ ${age(left * MINUTE_MS)} left · ${block.text}`
      : `next in ${age(left * MINUTE_MS)} · ${block.text}`;
    const space = block.space && spaces().find(
      (s) => s.name.toLowerCase() === block.space.toLowerCase());
    return div().id("fb-plan").flex_none().max_w(PLAN_CHIP_MAX_PX).truncate()
      .text_color(inBlock ? t.accent : t.muted)
      .when(Boolean(space), (el) => el.cursor_pointer()
        .hover((s) => s.opacity(0.8))
        .on_click(() => run("space.select", { id: space.id })))
      .tooltip(space ? `Plan block · go to ${space.name}` : "Plan block")
      .child(label);
  }

  render() {
    const t = theme();
    const now = Date.now();
    const space = spaces().find((s) => s.active) ?? null;
    if ((space?.id ?? null) !== this.spaceId) {
      this.spaceId = space?.id ?? null;
      this.enteredAt = now;
      // Drop an edit left open in the previous space. No host calls here:
      // the click that switched spaces already took the keyboard.
      this.editing = false;
    }
    const text = this.spaceId ? this.nowFor(this.spaceId) : "";
    this.syncTitle(space, text);

    const list = waiting();
    const shown = list.slice(0, MAX_CHIPS);
    const more = list.length - shown.length;

    const nowLine = this.editing
      ? Input.new(this.input).flex_1().h(28).px(8).rounded(6).border_1()
        .border_color(t.accent).bg(t.background).text_color(t.foreground)
      : div().id("fb-now").flex_1().min_w(0).truncate().cursor_pointer()
        .text_color(text ? t.foreground : t.dim)
        .hover((s) => s.text_color(t.accent))
        .on_click((_e, cx) => this.edit(cx))
        .child(text || PLACEHOLDER);

    const planChip = this.planChip(t, new Date());

    return h_flex().id("focus-bar").size_full().px(12).gap(10).items_center()
      .bg(t.chrome).text_size(BAR_TEXT_PX)
      .on_key_down((e, cx) => {
        if (this.editing && e.key === "escape") {
          this.cancel(cx);
          cx.stop_propagation();
        }
      })
      .child(div().flex_none().font_semibold().text_color(t.accent)
        .child("NOW ▸"))
      .child(nowLine)
      .when(planChip != null, (el) => el.child(planChip))
      .children(shown.map((a) => this.chip(t, a, now)))
      .when(more > 0, (el) => el.child(
        div().flex_none().text_color(t.muted).child(`+${more}`)))
      .when(list.length === 0, (el) => el.child(
        div().flex_none().text_color(t.dim).child("nobody waiting")))
      .child(div().flex_none().text_color(t.dim)
        .tooltip("Time since you switched to this space")
        .child(`${age(now - this.enteredAt)} here`));
  }
}
