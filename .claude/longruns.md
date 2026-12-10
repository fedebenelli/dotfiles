# Long-run playbook

Read this when a task will run long (fits, sweeps, large diagrams). Goal: I
can follow, pause, resume and throttle the run without any agent alive.

## 0. One-time machine checks

Record the results in `kb/howto/longruns-this-machine.md` so they aren't
re-checked every time.

- cgroup v2: `stat -fc %T /sys/fs/cgroup` must print `cgroup2fs`.
- Controllers delegated to my user manager:
  ```
  U=$(id -u)
  cat /sys/fs/cgroup/user.slice/user-$U.slice/user@$U.service/cgroup.controllers
  ```
  `cpu` and `memory` are required; `cpuset` is needed for `AllowedCPUs`. If
  any is missing, tell me: enabling it needs a root drop-in with
  `Delegate=`. Don't do it yourself.
- Survive logout: `loginctl show-user $USER -p Linger`. If `Linger=no`, tell
  me to run `loginctl enable-linger`.

## 1. What the program must do

These are design requirements, not extras.

- Checkpoint: every N iterations or M minutes, save the full resumable state
  (iteration, current and best parameters, optimizer state, RNG state,
  objective history) to `runs/<id>/checkpoint.*`. Write atomically: write a
  temp file, then rename it.
- Resume: on start, if the run dir has a checkpoint, resume from it
  (`--fresh` ignores it). Log which one happened.
- SIGTERM: catch it, write a checkpoint, exit 0. systemd sends SIGTERM on
  stop and SIGKILL after `TimeoutStopSec`.
- Progress: append one row per step to `runs/<id>/progress.csv` (wall time,
  step, objective, best, anything useful) and print a short status line to
  stdout. Include an ETA when it can be estimated.
- Sweeps: one task = one result file in `runs/<id>/tasks/`. On resume, skip
  tasks that already have a result. Worker count comes from an env var.
- Threads: read the count from the environment (`OMP_NUM_THREADS`,
  `OPENBLAS_NUM_THREADS`, `MKL_NUM_THREADS`), never hard-code it.
- Unbuffered output so the journal is live: `PYTHONUNBUFFERED=1` for Python,
  `flush(unit)` after status lines in Fortran.

## 2. Launch

Commit a launcher to the project, e.g. `scripts/run_<slug>.sh`, that:

1. Builds `RUN_ID=$(date +%Y%m%d-%H%M)-<slug>` and creates `runs/$RUN_ID/`.
2. Saves the config, `git rev-parse HEAD`, `git diff`, and package versions.
3. Writes the unit name to `runs/$RUN_ID/UNIT` and prints the control
   commands from section 3, filled in.
4. Launches:

```
systemd-run --user \
  --unit="lr-<project>-$RUN_ID" \
  --description="<what it does>" \
  --working-directory="$PWD" \
  -p CPUQuota=400% \
  -p MemoryHigh=6G -p MemoryMax=8G \
  -p Nice=10 \
  -p TimeoutStopSec=120 \
  --setenv=OMP_NUM_THREADS=4 \
  --setenv=PYTHONUNBUFFERED=1 \
  -- "$PWD/.venv/bin/python" -m <pkg>.<entry> --run-dir "runs/$RUN_ID"
```

Gotchas:
- The service does not inherit the shell environment. Use absolute paths
  for the interpreter and binaries, and pass any needed `PATH`,
  `LD_LIBRARY_PATH` or venv/conda variables with `--setenv`.
- Every unit name starts with `lr-` so
  `systemctl --user list-units 'lr-*'` shows all runs.
- A failed unit stays loaded for inspection. Clear it with
  `systemctl --user reset-failed <unit>`.
- `TimeoutStopSec` must be longer than the time it takes to write a
  checkpoint.

## 3. Control cheat-sheet

Put the filled-in version in the project README under "Long runs".

```
U=lr-<project>-<run-id>

# Follow
journalctl --user -u $U -f
tail -f runs/<run-id>/progress.csv
systemctl --user status $U            # state, CPU time, memory in use

# Pause / resume (keeps the process and its RAM)
systemctl --user freeze $U
systemctl --user thaw $U
# fallback if freeze isn't supported:
systemctl --user kill -s SIGSTOP $U   # resume with -s SIGCONT

# Stop (checkpoints and exits), then continue later
systemctl --user stop $U
scripts/run_<slug>.sh --resume runs/<run-id>

# Change limits live (--runtime: lasts until the unit ends)
systemctl --user set-property --runtime $U CPUQuota=200%
systemctl --user set-property --runtime $U AllowedCPUs=0-3
systemctl --user set-property --runtime $U MemoryHigh=4G MemoryMax=6G
```

How the limits behave:
- `CPUQuota` throttles CPU time but doesn't reduce threads. For OpenMP/BLAS
  code, prefer `AllowedCPUs` and keep the thread count close to the number
  of allowed CPUs (changing threads means stop and resume). `CPUQuota` is
  fine for single-threaded runs.
- `MemoryHigh` is the soft limit: the kernel throttles and reclaims memory.
  `MemoryMax` is the hard limit: going over it gets the process OOM-killed.
  Keep MemoryMax above MemoryHigh, and checkpoint often enough that a kill
  costs little.
- A frozen run still holds its RAM. For long pauses, stop and resume.

## 4. Close the loop

- After launching, check the first progress lines, report the unit name and
  the commands, and hand back.
- When the run ends, summarize it in `kb/experiments/` with its run ID.
