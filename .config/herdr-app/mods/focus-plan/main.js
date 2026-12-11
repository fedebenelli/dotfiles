// Focus plan: today's time blocks from a Markdown file, in the sidebar.
//
// - Reads the section under today's `# YYYY-MM-DD` heading of the plan file
//   (format: plan.js). The file is the source of truth: edit it in Neovim
//   ("edit" button) or here (checkboxes, the add field).
// - Highlights the block you should be in now and marks missed ones.
// - Notifies when a block starts (click: go to its @space) and when it ends
//   unfinished.
// - Publishes shared("focus.plan") = { current, next } for the focus bar.
//
// Props: { file } (default DEFAULT_FILE; "~" is your home).
import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import {
  props, theme, spaces, run, notify, playSound, readTextFile,
  writeTextFile, watchFolder, home, shared, setShared, checking,
} from "herdr";
import {
  parsePlan, blocks, toggleTask, addTask, dayKey, minuteOfDay, clock,
} from "./plan.js";

const DEFAULT_FILE = "~/docs/notes/plan.md";
// How often to re-read the file and check for block starts and ends.
const TICK_MS = 30 * 1000;
// Announce a start or end only this many minutes after it happens, so
// opening Herdr late doesn't fire a burst of old alerts.
const NOTIFY_GRACE_MIN = 5;
const PLAN_KEY = "focus.plan";
const NOTIFIED_KEY = "focus-plan.notified";
const TEXT_PX = 13;
const META_PX = 11.5;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug",
  "Sep", "Oct", "Nov", "Dec"];

const expand = (p) => p.replace(/^~(?=\/|$)/, home());
const dirname = (p) => p.replace(/\/[^/]*$/, "") || "/";
const brief = (t) => t && {
  text: t.text, start: t.start, end: t.end, space: t.space,
};

/** The Herdr space a task's @tag names, or null. */
export function spaceFor(tag) {
  if (!tag) return null;
  const want = tag.toLowerCase();
  return spaces().find((s) => s.name.toLowerCase() === want) ?? null;
}

export default class FocusPlan extends View {
  init(_props, cx) {
    this.path = expand(props()?.file ?? DEFAULT_FILE);
    this.raw = null;
    this.loaded = false;
    this.error = null;
    this.notified = JSON.parse(localStorage.getItem(NOTIFIED_KEY) ?? "{}");
    this.input = InputState.new({ placeholder: "10:00-11:00 task @space" });
    this.input.on("submit", (_e, cx) => this.add(cx));
    this.refresh(cx);
    cx.timer.every(TICK_MS, (cx) => this.refresh(cx));
    if (!checking()) this.watch(cx);
  }

  refresh(cx) {
    cx.spawn(async (cx) => {
      await this.reload();
      this.tick();
      cx.notify();
    });
  }

  // Follow edits made outside Herdr (Neovim, sync tools).
  watch(cx) {
    cx.spawn(async (cx) => {
      for (;;) {
        try {
          await watchFolder(dirname(this.path));
        } catch {
          return; // the minute timer still picks changes up
        }
        await this.reload();
        this.tick();
        cx.notify();
      }
    });
  }

  async reload() {
    try {
      this.raw = await readTextFile(this.path);
      this.error = null;
    } catch (e) {
      this.error = `Can't read ${this.path}: ${e}`;
    }
    this.loaded = true;
  }

  /** Publish current/next block and fire due notifications. */
  tick() {
    const date = new Date();
    const day = dayKey(date);
    const now = minuteOfDay(date);
    const { tasks } = parsePlan(this.raw, day);
    const { current, next } = blocks(tasks, now);
    const value = { day, current: brief(current), next: brief(next) };
    if (JSON.stringify(value) !== JSON.stringify(shared(PLAN_KEY) ?? null)) {
      setShared(PLAN_KEY, value);
    }
    if (checking()) return;
    for (const t of tasks) {
      if (t.done || t.start == null) continue;
      const due = (at) => now >= at && now < at + NOTIFY_GRACE_MIN;
      if (due(t.start)) this.announce(day, t, "start");
      if (due(t.end)) this.announce(day, t, "end");
    }
  }

  announce(day, t, kind) {
    const key = `${day} ${t.start} ${t.text} ${kind}`;
    if (this.notified[key]) return;
    // Keep only today's keys so the store doesn't grow.
    for (const k of Object.keys(this.notified)) {
      if (!k.startsWith(day)) delete this.notified[k];
    }
    this.notified[key] = true;
    localStorage.setItem(NOTIFIED_KEY, JSON.stringify(this.notified));
    const space = spaceFor(t.space);
    const span = `${clock(t.start)}-${clock(t.end)}`;
    notify(kind === "start"
      ? {
        title: `Now: ${t.text}`,
        body: space ? `${span} · click to go to ${space.name}` : span,
        level: "info",
        action: space ? { name: "space.select", args: { id: space.id } }
          : undefined,
      }
      : {
        title: `Time's up: ${t.text}`,
        body: "Tick it off, or move it to a new time in the plan.",
        level: "warning",
      });
    playSound(kind === "start" ? "done" : "blocked");
  }

  /** Apply `change(text)` to the file, refusing if it changed under us. */
  write(change, cx) {
    cx.spawn(async (cx) => {
      const before = this.raw;
      const after = change(before ?? "");
      try {
        await writeTextFile(this.path, after, before);
        this.raw = after;
        this.error = null;
      } catch (e) {
        await this.reload();
        this.error = `Not saved, the file changed meanwhile: try again (${e})`;
      }
      this.tick();
      cx.notify();
    });
  }

  add(cx) {
    const entry = this.input.value().trim();
    if (!entry) return;
    this.input.set_value("");
    this.write((text) => addTask(text, dayKey(new Date()), entry), cx);
  }

  edit() {
    run("tab.new", {
      name: "plan", folder: dirname(this.path), argv: ["nvim", this.path],
    });
  }

  row(t, task, now, current) {
    const isNow = current && current.line === task.line;
    const missed = !task.done && task.end != null && task.end <= now;
    const space = spaceFor(task.space);
    const time = task.start == null ? "anytime"
      : `${clock(task.start)}-${clock(task.end)}`;
    // Two lines: the task on top (the sidebar is narrow), time and space
    // below.
    return h_flex().id(`fp-${task.line}`).w_full().px(10).py(3).gap(8)
      .items_start().rounded(5)
      .when(isNow, (el) => el.bg(t.selected).border_l(2)
        .border_color(t.accent))
      .child(div().id(`fp-box-${task.line}`).flex_none().cursor_pointer()
        .text_color(task.done ? t.dim : t.accent)
        .tooltip(task.done ? "Mark not done" : "Mark done")
        .on_click((_e, cx) => this.write(
          (text) => toggleTask(text, task.line), cx))
        .child(task.done ? "[x]" : "[ ]"))
      .child(v_flex().flex_1().min_w(0)
        .child(div().w_full().truncate().tooltip(task.text)
          .text_color(task.done ? t.dim : t.foreground).child(task.text))
        .child(h_flex().gap(8).text_size(META_PX)
          .child(div().text_color(
            missed ? t.blocked : isNow ? t.accent : t.dim)
            .child(missed ? `${time} missed` : time))
          .when(Boolean(task.space), (el) => el.child(
            div().id(`fp-sp-${task.line}`).truncate()
              .text_color(space ? t.muted : t.dim)
              .when(Boolean(space), (s) => s.cursor_pointer()
                .hover((h) => h.text_color(t.accent))
                .on_click(() => run("space.select", { id: space.id })))
              .tooltip(space ? `Go to ${space.name}`
                : "No space by that name")
              .child(`@${task.space}`)))));
  }

  render() {
    const t = theme();
    const date = new Date();
    const now = minuteOfDay(date);
    const { tasks } = parsePlan(this.raw, dayKey(date));
    const { current } = blocks(tasks, now);
    const label = `${WEEKDAYS[date.getDay()]} ${date.getDate()} ${
      MONTHS[date.getMonth()]}`;

    const empty = !this.loaded ? "Loading…"
      : this.raw == null ? `No plan file yet. Add a task below to create ${
        this.path}.`
        : tasks.length === 0 ? "Nothing planned today. Add a block below."
          : null;

    return v_flex().id("focus-plan").size_full().bg(t.chrome)
      .text_size(TEXT_PX).text_color(t.foreground)
      .child(h_flex().flex_none().h(34).px(14).items_center().gap(8)
        .child(div().text_color(t.dim).child("Plan"))
        .child(div().flex_1().text_color(t.muted).child(label))
        .child(div().text_color(t.dim).child(clock(now)))
        .child(div().id("fp-edit").cursor_pointer().text_color(t.muted)
          .hover((s) => s.text_color(t.accent))
          .tooltip(`Open ${this.path} in Neovim`)
          .on_click(() => this.edit()).child("edit")))
      .child(v_flex().id("fp-list").flex_1().min_h(0).px(4).gap(2)
        .overflow_y_scrollbar()
        .when(empty != null, (el) => el.child(
          div().px(10).py(6).text_color(t.dim).child(empty)))
        .children(tasks.map((task) => this.row(t, task, now, current))))
      .when(this.error != null, (el) => el.child(
        div().flex_none().px(14).py(4).text_color(t.blocked)
          .child(this.error)))
      .child(div().flex_none().p(8).child(
        Input.new(this.input).h(28).px(8).rounded(6).border_1()
          .border_color(t.input).bg(t.background).text_color(t.foreground)));
  }
}
