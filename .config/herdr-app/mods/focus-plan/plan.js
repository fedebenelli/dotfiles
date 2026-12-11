// Day-plan parsing and editing: pure functions, no Herdr calls, so they can
// be tested with `node --test` (see plan.test.mjs).
//
// File format (Markdown, editable by hand):
//
//   # 2026-12-11
//   - [ ] 09:30-11:00 Thesis: chapter 3 intro @thesis
//   - [ ] 14:00 Reply to reviewers          (no end: DEFAULT_BLOCK_MIN long)
//   - [x] Review PR @yaeos                  (no time: unscheduled)
//
// Only the section under today's `# YYYY-MM-DD` heading is read; it ends at
// the next `#` heading. `@word` names a Herdr space (case-insensitive).

/** Length of a block written with a start time only, in minutes. */
export const DEFAULT_BLOCK_MIN = 30;

const HEADING = /^#\s+(\d{4}-\d{2}-\d{2})\s*$/;
const ANY_HEADING = /^#\s/;
const TASK = /^(\s*[-*]\s+\[)([ xX])(\]\s+)(.*)$/;
const TIME = /^(\d{1,2}):(\d{2})(?:\s*-\s*(\d{1,2}):(\d{2}))?\s+/;
const TAG = /(?:^|\s)@([\w.-]+)/;

/** Local date as YYYY-MM-DD. */
export function dayKey(date) {
  const p = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

/** Minutes since local midnight. */
export function minuteOfDay(date) {
  return date.getHours() * 60 + date.getMinutes();
}

/** "09:05" from minutes since midnight. */
export function clock(min) {
  const p = (n) => String(n).padStart(2, "0");
  return `${p(Math.floor(min / 60))}:${p(min % 60)}`;
}

/** Parse one task line, or null if it isn't a task. */
export function parseTask(line, lineNo) {
  const m = TASK.exec(line);
  if (!m) return null;
  let body = m[4];
  let start = null;
  let end = null;
  const t = TIME.exec(body);
  if (t) {
    start = Number(t[1]) * 60 + Number(t[2]);
    end = t[3] != null
      ? Number(t[3]) * 60 + Number(t[4])
      : start + DEFAULT_BLOCK_MIN;
    body = body.slice(t[0].length);
  }
  const tag = TAG.exec(body);
  return {
    line: lineNo,
    done: m[2] !== " ",
    start,
    end,
    space: tag ? tag[1] : null,
    text: body.replace(TAG, "").trim(),
  };
}

/**
 * Today's tasks. `section` is the line index of today's heading (-1 when the
 * file has none) and `end` the index where the section stops.
 */
export function parsePlan(text, day) {
  const lines = (text ?? "").split("\n");
  let section = -1;
  let end = lines.length;
  for (let i = 0; i < lines.length; i++) {
    if (section < 0) {
      const h = HEADING.exec(lines[i]);
      if (h && h[1] === day) section = i;
    } else if (ANY_HEADING.test(lines[i])) {
      end = i;
      break;
    }
  }
  const tasks = [];
  if (section >= 0) {
    for (let i = section + 1; i < end; i++) {
      const task = parseTask(lines[i], i);
      if (task) tasks.push(task);
    }
  }
  // Timed tasks by start time, then untimed ones in file order.
  tasks.sort((a, b) =>
    (a.start ?? Infinity) - (b.start ?? Infinity) || a.line - b.line);
  return { tasks, section, end };
}

/** The open block covering `now` (minutes), and the next one to start. */
export function blocks(tasks, now) {
  const open = tasks.filter((t) => !t.done && t.start != null);
  const current = open.find((t) => t.start <= now && now < t.end) ?? null;
  const next = open.find((t) => t.start > now) ?? null;
  return { current, next };
}

/** Flip the checkbox on line `lineNo`. */
export function toggleTask(text, lineNo) {
  const lines = text.split("\n");
  const m = TASK.exec(lines[lineNo] ?? "");
  if (!m) return text;
  lines[lineNo] = `${m[1]}${m[2] === " " ? "x" : " "}${m[3]}${m[4]}`;
  return lines.join("\n");
}

/**
 * Add `- [ ] <entry>` at the end of today's section, creating the section
 * (at the top of the file, newest day first) when missing.
 */
export function addTask(text, day, entry) {
  const item = `- [ ] ${entry.trim()}`;
  const src = text ?? "";
  const { section, end } = parsePlan(src, day);
  const lines = src === "" ? [] : src.split("\n");
  if (section < 0) {
    const head = [`# ${day}`, item, ""];
    return [...head, ...lines].join("\n").replace(/\n*$/, "\n");
  }
  // Insert after the last non-blank line of the section.
  let at = end;
  while (at > section + 1 && lines[at - 1].trim() === "") at--;
  lines.splice(at, 0, item);
  return lines.join("\n");
}
