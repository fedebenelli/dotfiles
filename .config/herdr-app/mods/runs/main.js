// Runs: a console that drops from the top of the window (alt-r) and says how far every
// long calculation is, plus what the working agents are doing. Nothing here is tied to a
// particular project: jobs come from running systemd user units and from log files that
// are being written, agents from herdr's own agent list.

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import {
  agents, spaces, machines, exec, hc, theme, settings, props, closeOverlay, notify, playSound,
  window, checking, readTextFile, writeTextFile, appHome, home, run, pickFolder,
  nextCommand,
} from "herdr";
import {
  strip, scanProgress, estimate, hungCount, stageLine, redirectTarget,
  fmtBytes, fmtDur, fmtAge, fmtRate, cleanLine, matchProgress,
} from "./data.js";

const CONFIG = () => `${appHome()}/runs.json`;
const SLIDE = 260;
const MINUTE = 60000;
const RECENT = 240; // minutes a log counts as "recent" for discovery

const q = (p) => `'${String(p).replace(/'/g, `'\\''`)}'`;

function pretty(path) {
  const base = String(path).split("/").pop() ?? "";
  return base.replace(/\.(log|out|txt)$/i, "").replace(/[_-]+/g, " ").trim() || base;
}

function normLog(path, wd, homeDir) {
  if (!path) return null;
  let p = String(path).trim();
  if (!p) return null;
  if (p.startsWith("~/")) p = `${homeDir ?? home()}/${p.slice(2)}`;
  if (!p.startsWith("/")) p = wd ? `${wd}/${p}` : null;
  return p ? p.replace(/\/{2,}/g, "/") : null;
}

// A machine's home, since `~` in runs.json means that machine's, not this one's.
const homes = new Map();
async function homeFor(machine) {
  if (!machine) return home();
  if (homes.has(machine)) return homes.get(machine);
  try {
    const r = await exec("sh", ["-c", 'printf %s "$HOME"'], { on: machine, timeout: 8000 });
    const dir = r.stdout.trim();
    if (dir) homes.set(machine, dir);
    return dir || "/";
  } catch {
    return "/";
  }
}

async function runningUnits(on) {
  try {
    const r = await exec("systemctl", ["--user", "list-units", "--type=service", "--state=running", "--no-legend", "--plain"], { on, timeout: 6000 });
    if (r.code !== 0) return [];
    return [...new Set(r.stdout.split("\n").map((l) => l.trim().split(/\s+/)[0]).filter((u) => u && u.endsWith(".service")))];
  } catch {
    return [];
  }
}

async function unitInfo(unit, on) {
  try {
    const r = await exec("systemctl", ["--user", "show", unit, "-p", "Id", "-p", "ActiveState", "-p", "WorkingDirectory", "-p", "ExecStart", "-p", "MemoryCurrent", "-p", "MemoryMax"], { on, timeout: 6000 });
    const out = {};
    for (const line of strip(r.stdout).split("\n")) {
      const i = line.indexOf("=");
      if (i > 0) out[line.slice(0, i)] = line.slice(i + 1);
    }
    return {
      unit: out.Id || unit,
      name: (out.Id || unit).replace(/\.service$/, ""),
      active: out.ActiveState === "active",
      wd: out.WorkingDirectory && out.WorkingDirectory !== "/" ? out.WorkingDirectory : null,
      log: redirectTarget(out.ExecStart),
      mem: Number(out.MemoryCurrent) || 0,
      memMax: Number(out.MemoryMax) || 0,
    };
  } catch {
    return null;
  }
}

async function newestLog(wd, on) {
  if (!wd) return null;
  try {
    const r = await exec("sh", ["-c", `find ${q(wd)} -maxdepth 2 -type f -name '*.log' -printf '%T@\\t%p\\n' 2>/dev/null | sort -nr | head -1 | cut -f2-`], { on, timeout: 6000 });
    return r.stdout.trim() || null;
  } catch {
    return null;
  }
}

async function recentLogs(bases, on, homeDir) {
  const dirs = bases.filter((b) => b && b !== "/" && b !== (homeDir ?? home()));
  if (!dirs.length) return [];
  const roots = dirs.map(q).join(" ");
  const script = `for b in ${roots}; do [ -d "$b" ] && find "$b" -maxdepth 4 \\( -name node_modules -o -name .git -o -name .venv -o -name venv -o -name __pycache__ -o -name .cache -o -name .mypy_cache \\) -prune -o -type f -name '*.log' -mmin -${RECENT} -printf '%T@\\t%p\\n' 2>/dev/null; done | sort -nr | head -24`;
  try {
    const r = await exec("sh", ["-c", script], { on, timeout: 9000 });
    return r.stdout.split("\n").map((l) => l.split("\t")[1]).filter(Boolean);
  } catch {
    return [];
  }
}

// A configured scan folder is a plain path (tried on every machine, so one entry works
// from a laptop and from the server) or {folder, machine} to pin it to one.
function scanFor(config, on) {
  const out = [];
  for (const entry of config.scan ?? []) {
    if (typeof entry === "string") {
      out.push(entry);
    } else if (entry && typeof entry === "object" && entry.folder) {
      if ((entry.machine ?? null) === on) out.push(entry.folder);
    }
  }
  return out;
}

// One machine's runs: systemd first (it knows where the output goes), then anything else
// being written there.
async function discoverOn(config, on) {
  const jobs = new Map();
  const key = (log) => `${on ?? ""}|${log}`;
  const units = (await Promise.all((await runningUnits(on)).map((u) => unitInfo(u, on)))).filter(Boolean);
  const homeDir = await homeFor(on);
  for (const u of units) {
    const log = normLog(u.log, u.wd, homeDir) ?? (await newestLog(u.wd, on));
    if (!log) continue;
    jobs.set(key(log), {
      label: pretty(u.name), log, machine: on, unit: u.name, wd: u.wd,
      mem: u.mem, memMax: u.memMax, active: u.active, auto: true,
    });
  }
  const bases = [
    ...scanFor(config, on),
    ...units.map((u) => u.wd),
    ...spaces().filter((p) => (p.machine ?? null) === on).map((p) => p.folder),
  ].filter(Boolean);
  for (const found of await recentLogs(bases, on, homeDir)) {
    const log = normLog(found, null, homeDir);
    if (!log || jobs.has(key(log))) continue;
    jobs.set(key(log), { label: pretty(log), log, machine: on, unit: null, active: false, auto: true });
  }
  return jobs;
}

// A run counts wherever it lives, so every machine the window can reach is asked on its
// own side. A machine still loading has a core that answers; only an offline one is skipped.
async function discover(config) {
  const known = machines();
  const reachable = (known.length ? known : [{ name: null, layout: "ready" }])
    .filter((m) => m.layout !== "unavailable");
  const problems = [];

  const perMachine = await Promise.all(reachable.map(async (target) => {
    const on = target.name ?? null;
    try {
      return await discoverOn(config, on);
    } catch (error) {
      problems.push({ machine: on, message: String(error?.message ?? error) });
      return new Map();
    }
  }));

  const jobs = new Map();
  for (const found of perMachine) for (const [id, job] of found) jobs.set(id, job);

  for (const entry of config.jobs ?? []) {
    const on = entry.machine ?? null;
    if (!reachable.some((m) => (m.name ?? null) === on)) continue;
    const log = normLog(entry.log, entry.wd, await homeFor(on));
    if (!log) continue;
    const id = `${on ?? ""}|${log}`;
    const job = jobs.get(id) ?? { label: pretty(log), log, machine: on, unit: null, active: false };
    jobs.set(id, {
      ...job,
      label: entry.label || job.label,
      unit: entry.unit || job.unit,
      total: entry.total || job.total,
      marker: entry.marker || job.marker,
      auto: false,
    });
  }

  // A shared home can show the same log from this computer and from the machine that
  // owns it; keep the richer row (the one with a unit, active first).
  const best = new Map();
  const rank = (job) => (job.unit ? 2 : 0) + (job.active ? 4 : 0) + (job.auto === false ? 1 : 0);
  for (const job of jobs.values()) {
    const seen = best.get(job.log);
    if (!seen) { best.set(job.log, job); continue; }
    const mixed = (seen.machine ?? null) !== (job.machine ?? null) && (!seen.machine || !job.machine);
    if (mixed && rank(job) > rank(seen)) best.set(job.log, job);
    else if (!mixed) best.set(`${job.machine ?? ""}|${job.log}`, job);
  }
  return { jobs: [...best.values()], problems };
}

async function readLog(job) {
  try {
    const r = await exec("sh", ["-c", `f=${q(job.log)}; if [ -f "$f" ]; then stat -c '%Y %s' -- "$f" 2>/dev/null; tail -n 400 -- "$f" 2>/dev/null; else echo MISSING; fi`], { on: job.machine ?? null, timeout: 10000 });
    if (r.stdout.startsWith("MISSING")) return { ...job, exists: false };
    const cut = r.stdout.indexOf("\n");
    const [mtime, size] = r.stdout.slice(0, cut).trim().split(/\s+/).map(Number);
    const text = r.stdout.slice(cut + 1);
    const { lines, matches } = scanProgress(text);
    const est = estimate(matches, job.total);
    const tail = lines.map(cleanLine).filter(Boolean).slice(-14);
    const marker = job.marker ? text.includes(job.marker) : false;
    const said = /(^|\s)(finished|complete[d]?|all done|done in \d+s)(\s|$)/i.test(tail.slice(-3).join(" "));
    return {
      ...job,
      exists: true,
      size,
      progressed: matches.length > 0,
      ageMs: mtime ? Date.now() - mtime * 1000 : null,
      done: est.done,
      total: est.total,
      pct: est.pct,
      eta: est.eta,
      perRun: est.perRun,
      finished: est.finished || marker || said,
      hung: hungCount(lines),
      stage: stageLine(lines),
      tail,
    };
  } catch (error) {
    return { ...job, exists: false, error: String(error?.message ?? error) };
  }
}

async function unitState(job) {
  if (!job.unit) return job;
  try {
    const r = await exec("systemctl", ["--user", "show", job.unit, "-p", "ActiveState", "-p", "MemoryCurrent", "-p", "MemoryMax"], { on: job.machine ?? null, timeout: 6000 });
    const out = {};
    for (const line of strip(r.stdout).split("\n")) {
      const i = line.indexOf("=");
      if (i > 0) out[line.slice(0, i)] = line.slice(i + 1);
    }
    return {
      ...job,
      active: out.ActiveState === "active",
      mem: Number(out.MemoryCurrent) || 0,
      memMax: Number(out.MemoryMax) || job.memMax || 0,
    };
  } catch {
    return job;
  }
}

// TUI furniture that says nothing about what an agent is doing.
const CHROME = /(esc to interrupt|shift\+tab|to hide tasks|jump to latest|ctrl\+p commands|^context$|tokens\b|^thinking|^press ctrl\+|^\s*(?:\d+\s*)?(?:shell|commands?)\s*·)/i;

// The readable end of an agent's screen: its last line, and a few for the detail pane.
async function agentTail(address) {
  try {
    const r = await hc(["read", address, "--lines", "40"]);
    if (r.code !== 0) return [];
    return strip(r.stdout)
      .split("\n")
      .map(cleanLine)
      .filter((l) => l.length > 2 && !/^\[hc\]/.test(l) && !CHROME.test(l) && !/^[\s▁▂▃▄▅▆▇█╹▀▄▀]+$/.test(l))
      .slice(-14)
      .map((l) => (l.length > 160 ? l.slice(0, 157) + "…" : l));
  } catch {
    return [];
  }
}

const urgency = { blocked: 4, done: 3, working: 2, idle: 1 };

// A remote terminal's address is "machine/address" (this computer's has no prefix).
const machineOf = (address) => {
  const slash = String(address).indexOf("/");
  return slash > 0 ? String(address).slice(0, slash) : null;
};

export default class Runs extends View {
  init(_props, cx) {
    this.inOverlay = Boolean(props()?.overlay);
    this.open = !this.inOverlay;
    this.size = null;
    this.jobs = [];
    this.agentLines = new Map();
    this.problems = [];
    this.loading = true;
    this.sel = 0;
    this.busy = false;
    this.tickCount = 0;
    this.detail = ScrollHandle.new();
    this.h = cx.focus_handle();
    this.config = { notify: true, scan: [], jobs: [] };
    this.notified = {};
    try { this.notified = JSON.parse(localStorage.getItem("runs.notified") ?? "{}") ?? {}; } catch { this.notified = {}; }

    // The config decides what to scan, so discovery waits for it.
    this.boot(cx);

    // alt-r reaches the mod while it has the keyboard, so closing can slide up
    // instead of vanishing.
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "toggle") this.close(cx);
      }
    });
    cx.timer.every(2500, (cx) => { if (window()?.visible) this.tick(cx); });
    cx.timer.every(45000, (cx) => { if (window()?.visible) this.refresh(cx); });

    // Slide down: the panel starts above its window, then settles to the top.
    if (this.inOverlay) {
      cx.timer.after(16, (cx) => { this.open = true; cx.notify(); });
      cx.timer.after(SLIDE + 60, () => this.h.focus());
    } else {
      this.h.focus();
    }
  }

  async boot(cx) {
    await this.loadConfig(cx);
    await this.refresh(cx);
  }

  async loadConfig(cx) {
    try {
      const text = await readTextFile(CONFIG());
      if (text) {
        const parsed = JSON.parse(text);
        this.config = { notify: true, scan: [], jobs: [], ...(parsed && typeof parsed === "object" ? parsed : {}) };
      }
    } catch {}
    cx.notify();
  }

  async saveConfig(cx) {
    try {
      const text = JSON.stringify(this.config, null, 2) + "\n";
      const current = await readTextFile(CONFIG()).catch(() => null);
      await writeTextFile(CONFIG(), text, current);
    } catch (error) {
      notify({ title: "Runs: could not save runs.json", body: String(error?.message ?? error), level: "error" });
    }
    cx.notify();
  }

  async refresh(cx) {
    if (checking()) return;
    const found = await discover(this.config);
    this.problems = found.problems;
    const jobs = await this.readAll(found.jobs);
    // Something picked up by name alone has to say how far it is to earn a row.
    this.jobs = jobs.filter((job) => job.auto !== true || job.progressed || job.finished || job.errors);
    this.loading = false;
    cx.notify();
    this.tick(cx, true);
  }

  async readAll(jobs) {
    const withState = await Promise.all(jobs.map((job) => unitState(job)));
    return Promise.all(withState.map(async (job) => {
      const next = await readLog(job);
      const quiet = next.ageMs != null && next.ageMs > 5 * MINUTE;
      return {
        ...next,
        stalled: Boolean(next.unit && next.active && quiet),
        errors: Boolean(next.error),
      };
    }));
  }

  async tick(cx, force = false) {
    if (checking() || this.busy) return;
    this.busy = true;
    try {
      this.tickCount++;
      const read = await this.readAll(this.jobs);
      this.jobs = read;
      this.announce(read);

      const busy = agents().filter((a) => a.status === "working" || a.status === "blocked").slice(0, 8);
      const wantLine = this.tickCount % 2 === 0 || force;
      if (wantLine) {
        const tails = await Promise.all(busy.map(async (a) => [a.address, await agentTail(a.address)]));
        for (const [address, lines] of tails) if (lines.length) this.agentLines.set(address, lines);
      }
      cx.notify();
    } finally {
      this.busy = false;
    }
  }

  liveAgents() {
    return agents()
      .slice()
      .sort((a, b) => (urgency[b.status] ?? 0) - (urgency[a.status] ?? 0) || b.seq - a.seq)
      .map((a) => {
        const lines = this.agentLines.get(a.address) ?? [];
        return { ...a, machine: machineOf(a.address), lines, line: lines.length ? lines[lines.length - 1] : null };
      });
  }

  announce(jobs) {
    if (this.config.notify === false) return;
    this.baseline ??= new Set();
    let changed = false;
    for (const job of jobs) {
      // A run that was already finished when the console first looked is news about
      // the past, not something that just happened.
      if (!this.baseline.has(job.log)) {
        this.baseline.add(job.log);
        if (job.finished) this.notified[job.log] = Date.now();
        continue;
      }
      if (!job.finished) continue;
      if (this.notified[job.log]) continue;
      this.notified[job.log] = Date.now();
      changed = true;
      notify({
        title: `${job.label} finished`,
        body: job.done != null ? `${job.done}/${job.total}` : undefined,
        level: "success",
        action: { name: "mod.open", args: { name: "runs" } },
      });
      playSound("done");
    }
    if (changed) {
      try { localStorage.setItem("runs.notified", JSON.stringify(this.notified)); } catch {}
    }
  }

  entries() {
    const rows = [];
    for (const job of this.jobs) rows.push({ kind: "job", job });
    const list = this.liveAgents();
    if (list.length) rows.push({ kind: "head", label: "Agents" });
    for (const agent of list) rows.push({ kind: "agent", agent });
    return rows;
  }

  select(index, cx) {
    const rows = this.entries();
    if (!rows.length) return;
    this.sel = Math.max(0, Math.min(rows.length - 1, index));
    this.detail.scroll_to_item(0);
    cx.notify();
  }

  jump(entry, cx) {
    if (!entry) return;
    if (entry.kind === "agent") {
      this.slideOut(() => run("pane.focus", { pane: entry.agent.pane }), cx);
    } else if (entry.kind === "job") {
      const dir = entry.job.log.replace(/\/[^/]*$/, "");
      this.slideOut(() => run("tab.new", {
        name: entry.job.label,
        folder: dir,
        argv: ["tail", "-n", "60", "-f", entry.job.log.split("/").pop()],
      }), cx);
    }
  }

  slideOut(after, cx) {
    if (!this.inOverlay) {
      after?.();
      return;
    }
    this.open = false;
    cx.notify();
    cx.timer.after(SLIDE, () => {
      const overlay = props()?.overlay;
      if (overlay) closeOverlay(overlay);
      after?.();
    });
  }

  close(cx) {
    if (!this.inOverlay) return;
    this.slideOut(null, cx);
  }

  async addFolder(cx) {
    try {
      const folder = await pickFolder({ prompt: "Scan for logs" });
      if (!folder) return;
      const scan = Array.isArray(this.config.scan) ? this.config.scan : [];
      if (!scan.includes(folder)) this.config.scan = [...scan, folder];
      await this.saveConfig(cx);
      await this.refresh(cx);
    } catch (error) {
      notify({ title: "Runs: could not add the folder", body: String(error?.message ?? error), level: "error" });
    }
  }

  // --- pieces -------------------------------------------------------------

  tone(t, job) {
    if (!job) return t.dim;
    if (job.errors) return t.blocked;
    if (job.finished) return t.done;
    if (job.unit && !job.active) return t.blocked;
    if (job.stalled) return t.ansi3;
    if (job.unit ? job.active : job.ageMs != null && job.ageMs < 2 * MINUTE) return t.working;
    return t.dim;
  }

  statusIcon(t, job, size = 13) {
    const color = this.tone(t, job);
    if (job?.finished) return div().size(size - 4).rounded_full().flex_none().bg(color);
    if (job?.errors || (job?.unit && !job.active)) return div().size(size - 4).rounded_full().flex_none().border(1.5).border_color(color);
    if (job?.stalled) return div().size(size - 4).rounded_full().flex_none().border(1.5).border_color(color);
    return svg("mods/workspace-chrome/spinner.svg").size(size).flex_none().text_color(color).spin(1100);
  }

  jobRow(t, job, i) {
    const selected = this.sel === i;
    const pct = job.finished ? 100 : job.pct;
    const tone = this.tone(t, job);
    const meta = [];
    if (job.machine) meta.push(job.machine);
    if (job.done != null && job.total) meta.push(`${job.done}/${job.total}`);
    if (job.eta != null && !job.finished) meta.push(`~${fmtDur(job.eta)} left`);
    if (job.perRun != null && !job.finished) meta.push(fmtRate(job.perRun));
    if (job.mem) meta.push(fmtBytes(job.mem) + (job.memMax ? `/${fmtBytes(job.memMax)}` : ""));
    if (job.hung) meta.push(`${job.hung} dropped`);
    if (job.exists === false) meta.push("no log yet");
    else if (job.ageMs != null) meta.push(job.stalled ? `quiet ${fmtAge(job.ageMs)}` : `updated ${fmtAge(job.ageMs)} ago`);
    if (job.unit && job.unit !== job.label) meta.push(job.active ? job.unit : `${job.unit} stopped`);

    const label = job.label;
    const stage = job.stage ?? (job.exists === false ? "waiting for its log" : null);

    return v_flex().id(`job-${job.log}`).flex_none().gap(5).px(10).py(8).rounded(8).cursor_pointer()
      .when(selected, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => this.select(i, cx))
      .child(h_flex().gap(8).items_center()
        .child(this.statusIcon(t, job))
        .child(div().flex_1().min_w(0).truncate().font_medium().text_color(t.foreground).child(label))
        .when(pct != null, (el) => el.child(div().text_size(19).font_medium().text_color(tone).child(`${Math.floor(pct)}%`)))
        .when(pct == null && !job.finished, (el) => el.child(div().text_size(12).text_color(t.dim).child(job.unit && !job.active ? "stopped" : "…"))))
      .when(pct != null, (el) => el.child(
        div().w_full().h(4).flex_none().rounded(2).bg(t.input)
          .child(div().h(4).rounded(2).bg(tone).w(`${Math.max(1, Math.min(100, pct))}%`).transition("width", { duration: 240 }))))
      .child(h_flex().gap(8).items_center().children(
        meta.filter(Boolean).map((m) => div().flex_none().text_size(11.5).text_color(t.muted).child(m))))
      .when(Boolean(stage), (el) => el.child(div().w_full().truncate().text_size(11.5).text_color(t.dim).child(stage)));
  }

  agentRow(t, a, i) {
    const selected = this.sel === i;
    const since = a.since ? fmtAge(Date.now() - a.since) : null;
    const tone = t[a.status] ?? t.dim;
    const line = a.line;
    return h_flex().id(`agent-${a.address}`).flex_none().gap(8).px(10).py(5).rounded(7).cursor_pointer()
      .when(selected, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => this.select(i, cx))
      .child(div().size(15).flex_none().when(Boolean(a.program?.icon), (el) => el.child(
        a.program.tint ? svg(a.program.icon).size(15).text_color(t.muted) : image(a.program.icon).size(15))))
      .child(div().flex_none().max_w(230).truncate().text_color(t.foreground)
        .child(`${a.program?.name ?? "agent"} · ${a.machine ? `${a.machine}/` : ""}${a.space_name}/${a.tab_index}`))
      .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(line ?? a.status))
      .when(Boolean(since), (el) => el.child(div().flex_none().text_size(11.5).text_color(t.muted).child(since)))
      .child(h_flex().w(14).flex_none().justify_center().child(
        a.status === "working"
          ? svg("mods/workspace-chrome/spinner.svg").size(12).text_color(tone).spin(900)
          : div().size(7).rounded_full().when(a.status === "idle", (el) => el.border(1.5).border_color(tone)).when(a.status !== "idle", (el) => el.bg(tone))));
  }

  detailPane(t, entry) {
    if (!entry || entry.kind === "head") return this.emptyDetail(t, "Select a run to see its last lines.");
    const scroll = this.detail;
    const mono = String(settings().font_family ?? "JetBrains Mono");
    if (entry.kind === "agent") {
      const a = entry.agent;
      const icon = a.program?.icon
        ? (a.program.tint ? svg(a.program.icon).size(16).text_color(t.muted) : image(a.program.icon).size(16))
        : div().size(16);
      return v_flex().size_full().min_h(0).gap(6)
        .child(h_flex().gap(8).items_center()
          .child(icon)
          .child(div().text_color(t.foreground).font_medium()
            .child(`${a.program?.name ?? "agent"} · ${a.machine ? `${a.machine} / ` : ""}${a.space_name} / ${a.tab_name}`))
          .child(div().flex_1())
          .child(div().text_size(11.5).text_color(t[a.status] ?? t.dim).child(a.status)))
        .child(div().text_size(11.5).text_color(t.dim).child("Enter: jump to its pane"))
        .child(div().flex_1().min_h(0).overflow_y_scrollbar().track_scroll(scroll)
          .child(v_flex().gap(1).children((a.lines.length ? a.lines : ["no output yet"]).map(
            (line) => div().font_family(mono).text_size(11.5).text_color(t.muted).child(line)))));
    }
    const job = entry.job;
    return v_flex().size_full().min_h(0).gap(6)
      .child(v_flex().gap(1)
        .child(h_flex().gap(8).items_center()
          .child(div().flex_none().text_color(t.foreground).font_medium().child(job.label))
          .when(job.finished, (el) => el.child(div().text_size(11).text_color(t.done).child("finished")))
          .when(job.stalled, (el) => el.child(div().text_size(11).text_color(t.ansi3).child(`quiet ${fmtAge(job.ageMs)}`))))
        .child(div().w_full().min_w(0).truncate().text_size(10.5).text_color(t.dim)
          .child(job.machine ? `${job.machine}:${job.log}` : job.log)))
      .child(div().text_size(11.5).text_color(t.dim).child(
        job.exists === false ? "The log does not exist yet." : "Enter: follow it in a tab"))
      .child(div().flex_1().min_h(0).overflow_y_scrollbar().track_scroll(scroll)
        .child(v_flex().gap(1).children(
          (job.tail ?? []).map((line) => div().font_family(mono).text_size(11.5).text_color(
            matchProgress(line) ? t.foreground : t.muted).child(line)))));
  }

  emptyDetail(t, text) {
    return v_flex().size_full().items_center().justify_center().child(div().text_size(12).text_color(t.dim).child(text));
  }

  render(cx) {
    const t = theme();
    const rows = this.entries();
    const active = rows[this.sel] ?? null;
    const running = this.jobs.filter((j) => j.unit ? j.active : j.ageMs != null && j.ageMs < 2 * MINUTE).length;
    const working = rows.filter((r) => r.kind === "agent" && (r.agent.status === "working" || r.agent.status === "blocked")).length;
    const height = this.size?.height ?? 640;
    const offset = this.open ? 0 : -height - 8;
    const mono = String(settings().font_family ?? "JetBrains Mono");

    const summary = this.loading && !this.jobs.length
      ? "looking for runs…"
      : [
        running ? `${running} running` : null,
        working ? `${working} agent${working === 1 ? "" : "s"} working` : null,
        !running && !working ? "idle" : null,
      ].filter(Boolean).join(" · ");

    const key = (e, cx) => {
      if (e.key === "escape") { this.close(cx); cx.stop_propagation(); }
      else if (e.key === "up" || e.key === "k") { this.select(this.sel - 1, cx); cx.stop_propagation(); }
      else if (e.key === "down" || e.key === "j") { this.select(this.sel + 1, cx); cx.stop_propagation(); }
      else if (e.key === "enter") { this.jump(rows[this.sel], cx); cx.stop_propagation(); }
      else if (e.key === "r") { this.refresh(cx); cx.stop_propagation(); }
    };

    const panel = v_flex().absolute().left(0).right(0).h_full().top(offset)
      .transition("top", { duration: SLIDE, easing: "ease-out" })
      .bg(t.background).border_b(1).border_color(t.border)
      .gap(0).children([
        // header
        h_flex().flex_none().h(38).px(14).gap(10).items_center().border_b(1).border_color(t.border)
          .child(div().text_size(13).font_semibold().text_color(t.foreground).child("Runs"))
          .child(div().text_size(11.5).text_color(t.dim).child(summary))
          .child(div().flex_1())
          .child(div().text_size(11).text_color(t.dim).child(this.inOverlay
            ? "↑↓ select · enter jump · r refresh · esc close"
            : "↑↓ select · enter jump · r refresh")),

        // body
        h_flex().flex_1().min_h(0).children([
          v_flex().flex_1().min_w(0).min_h(0).gap(2).p(6).overflow_y_scrollbar()
            .when(!this.jobs.length, (el) => el.child(div().p(10).text_size(12).text_color(t.dim)
              .child(this.loading
                ? "Looking for systemd user units and log files being written…"
                : this.problems.length > 0
                  ? `Could not read ${this.problems.map((p) => p.machine ?? "this computer").join(", ")}: ${this.problems[0].message}`
                  : this.entries().some((row) => row.kind === "agent")
                    ? "No runs right now. Agents are below."
                    : "Nothing running. Any systemd user unit or log file being written shows up here on its own.")))
            .children(rows.map((row, i) => {
              if (row.kind === "head") {
                return h_flex().flex_none().mt(6).mb(2).px(10).gap(8).items_center()
                  .child(div().text_size(11).font_medium().text_color(t.dim).child(row.label.toUpperCase()))
                  .child(div().flex_1().h(1).bg(t.border));
              }
              return row.kind === "job" ? this.jobRow(t, row.job, i) : this.agentRow(t, row.agent, i);
            })),

          v_flex().w("40%").min_w(280).max_w(560).flex_none().min_h(0).h_full().p(10).gap(6).border_l(1).border_color(t.border)
            .child(this.detailPane(t, active)),
        ]),

        // footer
        h_flex().flex_none().h(26).px(14).gap(12).items_center().border_t(1).border_color(t.border)
          .when(Boolean(this.jobs.length), (el) => el.child(div().text_size(11).text_color(t.dim)
            .child(`${this.jobs.length} run${this.jobs.length === 1 ? "" : "s"} · ${this.config.scan?.length ?? 0} folders`)))
          .when(this.problems.length > 0, (el) => el.child(div().text_size(11).text_color(t.ansi3).truncate()
            .child(`could not read ${this.problems.map((p) => p.machine ?? "this computer").join(", ")}`)))
          .child(h_flex().id("runs-add-folder").gap(4).items_center().rounded(5).px(5).cursor_pointer()
            .hover((s) => s.bg(t.hover).text_color(t.foreground)).text_color(t.muted).text_size(11)
            .on_click((_e, cx) => this.addFolder(cx))
            .child(svg("mods/workspace-chrome/plus.svg").size(10))
            .child(div().child("folder")))
          .child(div().flex_1())
          .when(this.inOverlay, (el) => el.child(div().font_family(mono).text_size(10.5).text_color(t.dim).child("alt-r")))
          .when(this.inOverlay, (el) => el.child(div().text_size(11).text_color(t.dim).child("toggles this console"))),
      ]);

    return v_flex().id("runs").size_full().relative().overflow_hidden().track_focus(this.h)
      .on_key_down(key)
      .on_size_change((size, cx) => {
        if (!this.size || this.size.height !== size.height || this.size.width !== size.width) {
          this.size = size;
          cx.notify();
        }
      })
      .child(panel);
  }
}
