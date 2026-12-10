// Pure parsing and formatting for the Runs console. No herdr imports, no IO.

const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
export const strip = (s) => (s ?? "").replace(ANSI, "").replace(/\r/g, "");

const num = (s) => Number(String(s).replace(/[,\s]/g, ""));

// "1:02:03" or "12:34" -> seconds
function clock(s) {
  if (!s) return null;
  const parts = String(s).split(":").map(Number);
  if (!parts.length || parts.some(Number.isNaN)) return null;
  return parts.reduce((t, p) => t * 60 + p, 0);
}

// One line of output -> what it says about progress, or null.
// Deliberately narrow: a stray date ("2026/12/05") must not look like 2026/12.
export function matchProgress(line) {
  const text = line.trim();
  if (!text) return null;

  // 1. Standalone counts, with an optional cumulative seconds column: "663/1500  111385s"
  let m = /^(\d[\d,]*)\s*\/\s*(\d[\d,]*)\s*(\d+(?:\.\d+)?)\s*s\s*$/.exec(text);
  if (m) return progress(num(m[1]), num(m[2]), Number(m[3]), "counts");
  m = /^(\d[\d,]*)\s*\/\s*(\d[\d,]*)\s*$/.exec(text);
  if (m) return progress(num(m[1]), num(m[2]), null, "counts");

  // 2. tqdm / rich style: "45%|████     | 100/220 [00:12<00:34, 3.00it/s]"
  m = /(\d[\d,]*)\s*\/\s*(\d[\d,]*)\s*(?:\[|\(|\||<)\s*([\d:]+)(?:<([\d:]+))?/.exec(text);
  if (m && /[%|[]/.test(text)) {
    const p = progress(num(m[1]), num(m[2]), clock(m[3]), "bar");
    p.eta = clock(m[4]);
    return p;
  }

  // 3. Counters the runner itself prints: "done 564, hung 0, todo 0"
  m = /\bdone\s+(\d[\d,]*)\b.*?\btodo\s+(\d[\d,]*)\b/.exec(text);
  if (m) return progress(num(m[1]), num(m[1]) + num(m[2]), null, "done-todo");

  // 4. A bare percentage of a bar: " 45%|███"
  m = /^(\d+(?:\.\d+)?)\s*%\s*[|\]]?/.exec(text);
  if (m && /[%|]/.test(text)) return { kind: "percent", pct: Number(m[1]), done: null, total: null, secs: null };

  return null;
}

function progress(done, total, secs, kind) {
  if (!Number.isFinite(done) || !Number.isFinite(total)) return null;
  if (total <= 0 || done < 0 || done > total) return null;
  return { kind, done, total, secs: Number.isFinite(secs) ? secs : null, eta: null };
}

// Every progress line in a tail, in order.
export function scanProgress(text) {
  const lines = strip(text).split("\n");
  const matches = [];
  for (const line of lines) {
    const m = matchProgress(line);
    if (m) matches.push(m);
  }
  return { lines, matches, last: matches.length ? matches[matches.length - 1] : null };
}

// The unbroken run of samples ending in `last`: same kind and total, done and seconds
// both going up. A restart (counters back to 1) ends the segment, so its rate is real.
function segment(prog, last) {
  const seg = [{ ...last }];
  for (let i = prog.length - 2; i >= 0 && seg.length < 25; i--) {
    const prev = prog[i];
    const cur = seg[0];
    if (prev.kind !== cur.kind || prev.total !== cur.total) break;
    if (!(prev.done < cur.done)) break;
    if (prev.secs != null && cur.secs != null && prev.secs > cur.secs) break;
    seg.unshift({ ...prev });
  }
  return seg;
}

// What the tail says: how far, how fast, how long left.
export function estimate(matches, totalOverride) {
  const prog = matches.filter((m) => m.done != null && m.total != null);
  // An explicit "n/m" (or a bar) is the run's own counter; "done x, todo y" is only a
  // fallback, because a runner that grows its task list makes it drift.
  const explicit = prog.filter((m) => m.kind === "counts" || m.kind === "bar");
  const last = explicit.length ? explicit[explicit.length - 1] : prog.length ? prog[prog.length - 1] : null;
  const total = Number(totalOverride) > 0 ? Number(totalOverride) : last?.total ?? null;
  const done = last ? last.done : null;

  let perRun = null;
  let eta = null;
  if (last) {
    const seg = segment(last.kind === "done-todo" ? [last] : explicit, last);
    const first = seg[0];
    // The mean of the recent gaps: what the work ahead will actually cost, at today's pace.
    // Falls back to the segment's average, then to the run's whole history.
    const gaps = [];
    for (let i = 1; i < seg.length; i++) {
      const a = seg[i - 1];
      const b = seg[i];
      if (a.secs == null || b.secs == null || !(b.done > a.done)) continue;
      gaps.push((b.secs - a.secs) / (b.done - a.done));
    }
    if (gaps.length >= 5) {
      perRun = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    } else if (seg.length > 1 && first.secs != null && last.secs != null && last.done > first.done) {
      perRun = (last.secs - first.secs) / (last.done - first.done);
    } else if (last.secs != null && last.done > 0) {
      perRun = last.secs / last.done;
    }
    if (perRun != null && perRun <= 0) perRun = null;
    if (last.eta != null) eta = last.eta;
    else if (perRun != null && total > last.done) eta = perRun * (total - last.done);
  }

  const pct =
    last && total ? Math.min(100, (done / total) * 100) : (matches.length ? matches[matches.length - 1].pct ?? null : null);

  return {
    done,
    total,
    pct,
    eta,
    perRun,
    finished: Boolean(last && total && done >= total),
  };
}

export function hungCount(lines) {
  let hung = null;
  for (const line of lines) {
    const m = /\bhung\s+(\d[\d,]*)\b/.exec(line);
    if (m) hung = num(m[1]);
  }
  return hung;
}

// The last line that is not itself a progress report: the phase a run is in.
export function stageLine(lines) {
  for (let i = lines.length - 1; i >= 0 && i > lines.length - 40; i--) {
    const text = lines[i].trim();
    if (text.length < 4) continue;
    if (/^\[hc\]/.test(text)) continue;
    if (matchProgress(text)) continue;
    if (/^[\s\-=_*#~+.]+$/.test(text)) continue;
    return text.length > 150 ? text.slice(0, 147) + "…" : text;
  }
  return null;
}

// Where a unit's output goes: the redirect in its command line, if any.
export function redirectTarget(execStart) {
  const text = String(execStart ?? "");
  const m = /(?:>>?|tee\s+(?:-a\s+)?)\s*("?)([^\s"'`;|&>]+)\1/.exec(text);
  if (!m) return null;
  const path = m[2];
  if (!/[/.]/.test(path)) return null;
  return path;
}

export function fmtBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return null;
  const gb = n / 1024 ** 3;
  if (gb >= 1) return gb.toFixed(gb >= 10 ? 0 : 1) + " GB";
  const mb = n / 1024 ** 2;
  return Math.max(1, Math.round(mb)) + " MB";
}

export function fmtDur(seconds) {
  const s = Number(seconds);
  if (!Number.isFinite(s) || s < 0) return null;
  if (s < 90) return Math.round(s) + "s";
  const m = Math.round(s / 60);
  if (m < 90) return m + "m";
  const h = s / 3600;
  if (h < 36) return h.toFixed(h < 10 ? 1 : 0) + "h";
  const d = Math.floor(h / 24);
  const rest = Math.round(h - d * 24);
  return rest > 0 ? `${d}d ${rest}h` : `${d}d`;
}

export function fmtAge(ms) {
  const m = Math.floor(Number(ms) / 60000);
  if (!Number.isFinite(m) || m < 1) return "now";
  if (m < 60) return m + "m";
  const h = Math.floor(m / 60);
  if (h < 24) return h + "h";
  return Math.floor(h / 24) + "d";
}

export function fmtRate(perRun) {
  if (!Number.isFinite(perRun) || perRun <= 0) return null;
  const perHour = 3600 / perRun;
  if (perHour >= 10) return Math.round(perHour) + "/h";
  if (perHour >= 1) return perHour.toFixed(1) + "/h";
  return (3600 / perRun).toFixed(2) + "/h";
}

// One line of a terminal screen pressed into something readable.
export function cleanLine(text) {
  return strip(text)
    .replace(/^[\s│┃|>»●◐○◍✻✽✳*]+/u, "")
    .replace(/[\s│┃|]+$/u, "")
    .trim();
}
