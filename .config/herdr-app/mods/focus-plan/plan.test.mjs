// Run: node --test mods/focus-plan/plan.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parsePlan, parseTask, blocks, toggleTask, addTask, dayKey, clock,
  DEFAULT_BLOCK_MIN,
} from "./plan.js";

const DAY = "2026-12-11";
const FILE = [
  "# 2026-12-12",
  "- [ ] 09:00-10:00 tomorrow's thing",
  "",
  "# 2026-12-11",
  "- [ ] 14:00 Reply to reviewers",
  "- [x] Review PR @yaeos",
  "- [ ] 09:30-11:00 Thesis: chapter 3 intro @thesis",
  "some note, not a task",
  "",
  "# 2026-12-10",
  "- [ ] 08:00-09:00 yesterday",
  "",
].join("\n");

test("reads only today's section, timed tasks first by start", () => {
  const { tasks, section, end } = parsePlan(FILE, DAY);
  assert.equal(section, 3);
  assert.equal(end, 9);
  assert.deepEqual(tasks.map((t) => t.text),
    ["Thesis: chapter 3 intro", "Reply to reviewers", "Review PR"]);
});

test("parses time range, start-only default length, tag and done", () => {
  const t = parseTask("- [ ] 09:30-11:00 Thesis intro @thesis", 0);
  assert.deepEqual([t.start, t.end, t.space, t.done, t.text],
    [570, 660, "thesis", false, "Thesis intro"]);
  const s = parseTask("- [X] 14:00 Reply", 1);
  assert.equal(s.end - s.start, DEFAULT_BLOCK_MIN);
  assert.equal(s.done, true);
  assert.equal(parseTask("just text", 2), null);
});

test("no section for the day gives no tasks", () => {
  assert.deepEqual(parsePlan(FILE, "2030-01-01").tasks, []);
  assert.equal(parsePlan(null, DAY).section, -1);
});

test("current and next block skip done tasks", () => {
  const { tasks } = parsePlan(FILE, DAY);
  const at10 = blocks(tasks, 600);
  assert.equal(at10.current.text, "Thesis: chapter 3 intro");
  assert.equal(at10.next.text, "Reply to reviewers");
  // End is exclusive: at 11:00 the thesis block is over.
  assert.equal(blocks(tasks, 660).current, null);
});

test("toggle flips only the given line and round-trips", () => {
  const once = toggleTask(FILE, 4);
  assert.match(once.split("\n")[4], /^- \[x\] 14:00/);
  assert.equal(toggleTask(once, 4), FILE);
  assert.equal(toggleTask(FILE, 7), FILE); // not a task: unchanged
});

test("add appends to today's section before blank lines", () => {
  const out = addTask(FILE, DAY, "16:00-17:00 Gym").split("\n");
  assert.equal(out[8], "- [ ] 16:00-17:00 Gym");
  assert.equal(out[9], "");
  assert.equal(out[10], "# 2026-12-10");
});

test("add creates today's section at the top when missing", () => {
  assert.equal(addTask("", DAY, "Plan the day"),
    "# 2026-12-11\n- [ ] Plan the day\n");
  const out = addTask(FILE, "2026-12-13", "x").split("\n");
  assert.deepEqual(out.slice(0, 3), ["# 2026-12-13", "- [ ] x", ""]);
  assert.equal(out[3], "# 2026-12-12");
});

test("date and clock helpers", () => {
  assert.equal(dayKey(new Date(2026, 0, 5)), "2026-01-05");
  assert.equal(clock(545), "09:05");
});
