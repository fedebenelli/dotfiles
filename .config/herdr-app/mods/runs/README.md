# Runs

A console that drops from the top of the Herdr window: `alt-r` (or the palette:
"Runs: progress console"). It says how far each long calculation is and what the
working agents are doing. Nothing in it is tied to one project, one language or
one runner.

## What a row means

- **Runs** — one card per calculation. Progress bar, `done/total`, `%`, ETA,
  pace (`runs/h`), memory use against the unit's cap, how many runs were
  dropped, how long ago the log last moved, and the last line that is not a
  progress report (the phase).
- **Agents** — every agent Herdr knows (about `agents()`), most urgent first,
  with how long its state has held and the readable end of its screen.

`Enter` jumps: an agent's pane, or a tab that follows a run's log (`tail -f`).
`↑`/`↓` (or `j`/`k`) move, `r` re-scans, `esc` slides the console back up.

## Where runs come from (nothing to configure)

Every machine the window can reach (`machines()`) is asked on its own side, so a
run on a server shows in the console of a laptop that has that server as a
machine, and vice versa. Each row carries the machine it lives on when it is not
this computer, and `~` in `runs.json` means that machine's home.

On each machine:

1. **Running systemd user units.** Each one's working directory and its
   `>> some.log` redirect give the log to watch.
2. **Log files being written.** Folders of the units above, the folders of that
   machine's spaces, and the configured scan folders are searched (depth 4,
   `*.log` touched in the last 4 hours, skipping `node_modules`, `.git`,
   `.venv`, …).
3. **`runs.json`**, if you want to name a run, pin a total, or watch a log
   outside those folders.

Agents come from `agents()` whatever their machine, and their screens are read
with their `machine/address`, so remote agents get their last lines too. An
unreachable machine is named in the footer instead of disappearing silently.

A discovered run has to show progress to get a row, so a unit that merely logs
(herdr-core, a watcher) stays out. A run you list in `runs.json` always shows,
even before its log exists.

## Progress patterns it understands

| Output | Read as |
|---|---|
| `663/1500  111385s` | counts, plus the cumulative seconds column |
| `45%\|████     \| 100/220 [00:12<00:34, 3.00it/s]` | counts, elapsed, and the bar's own remaining time |
| `done 564, hung 0, todo 0` | counts when a runner only prints totals |
| ` 45%\|███` | percentage alone (no ETA) |

The ETA is the mean of the last ~25 gaps between progress lines, so it follows
today's pace instead of the run's whole history; a restart (counters back to 1)
starts a new segment instead of poisoning the rate.

A run is **stalled** when its unit is still active but the log has not moved for
5 minutes — that row turns amber instead of looking busy. When a run finishes
(`n/n`, `done in Xs`, `finished`, or the configured marker) the console sends one
notification and plays the done sound.

## `~/.config/herdr-app/runs.json`

```json
{
  "notify": true,
  "scan": ["~/docs/research/thermo/papers/mine/4_fitting/results"],
  "jobs": [
    {
      "label": "E13 panel",
      "log": "~/docs/research/thermo/papers/mine/4_fitting/results/e13.log",
      "unit": "e13",
      "total": 1500,
      "marker": "E13 chain finished"
    }
  ]
}
```

Every field is optional. `notify: false` keeps the console quiet when a run ends.

A `scan` entry is either a plain path (tried on every machine, so one entry works
from a laptop and from the server) or `{ "folder": "/x/y", "machine": "lucrecia" }`
to pin it to one. A `jobs` entry takes the same optional `machine`. The console's
`+ folder` button picks a folder on the machine running the window and adds it as
a plain path.

## Notes

- The panel slides down and up natively (`transition` on `top`); the window
  itself is a Herdr overlay window anchored at the top, so it covers the layout
  rather than shrinking it.
- `alt-r` no longer reaches programs as `esc r` in a terminal.
- Reading logs costs one `tail` per job every 2.5 s while the console is
  visible; discovery (units + folders) runs every 45 s and on open.
