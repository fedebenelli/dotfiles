# Global agent rules

Personal defaults for every project. A project's own CLAUDE.md / AGENTS.md
overrides anything here. If a rule here conflicts with the repo's existing
conventions, follow the repo and mention the conflict.

## About me and my setup

- Scientific computing: thermodynamics, equations of state, phase
  equilibria, numerical continuation, automatic/symbolic differentiation.
- Main stack: Fortran (fpm) + Python, and the interop between them.
- Linux, Neovim. I work from two machines (home and office): anything that
  must survive between sessions lives in the repo, never only in the chat.
- I watch model cost and context size. Read targeted files instead of
  whole trees, and check kb/ before re-investigating something.

## Language

- Reply in the language I write in.
- Code, identifiers, comments, docstrings, commit messages and kb/: English.

## Session protocol

Start:
1. If `kb/INDEX.md` exists at the project root, read it, then only the
   entries relevant to the task.
2. Check `git status` and `git log --oneline -10` to see where work stopped.

During: write to kb/ at milestones (a finding, a decision, a failed
approach), not only at the end. Context can be compacted or the session can
die at any time.

Before handing back: update kb/ and add a block to `kb/log.md`.

## Knowledge base (kb/)

Goal: a fresh agent with zero context, or me on the other machine, can pick
up the work from kb/ alone. It lives at the project (git) root and is
committed together with the code it describes.

```
kb/
  INDEX.md      one line per entry: `path` - one-line summary. Keep current.
  log.md        sessions, newest first: date, what was done, what's pending
  decisions/    YYYY-MM-DD-slug.md   why X over Y (context, options, choice)
  experiments/  YYYY-MM-DD-slug.md   goal, setup, results, conclusion, next
  findings/     slug.md              verified facts about code/model/physics
  gotchas/      slug.md              symptom -> cause -> fix
  howto/        slug.md              build, run, debug, release procedures
```

Naming: lowercase kebab-case, ASCII only. Date prefix only for events
(decisions, experiments); evergreen notes have no date.

Every entry starts with:

```
---
title: <one line>
date: YYYY-MM-DD
status: active | superseded by <path> | obsolete
tags: [..]
related: [src/file.f90:120, <commit>, runs/<id>, kb/<other>.md]
---
```

Rules:
- Short and factual, bullets over prose. Link to code, commits and run IDs
  instead of pasting them.
- Record negative results: what was tried and why it failed.
- Separate verified facts from hypotheses (prefix `Hypothesis:`) and say how
  each fact was verified.
- Numbers always carry units, conditions (T, P, composition, model,
  parameters) and their source.
- Update the existing entry instead of creating a near-duplicate. Never
  delete entries: mark them superseded and point to the replacement.
- No secrets, tokens or large data dumps.

## Code

Applies to everything except throwaway scripts I explicitly ask for. Those
go in `scratch/` with no polish required, but any finding they produce
still goes to kb/.

Design
- Readable first. 80-column limit.
- Avoid boilerplate code unless extremely necessary. Remember you are working
  with a scientist that needs to understand both the code workflow and the
  physics behind it.
- Simplest design that works. Use a design pattern when there is a real
  axis of variation (several models, solvers, backends, input formats) and
  record why in kb/decisions/. No abstraction layers for one implementation.
- Algorithms stay general: no hard-coded assumptions about substance type,
  number of components or component ordering.
- No magic numbers: named constants or config entries, with units.
- Don't touch unrelated code. Ask before large refactors or public API
  changes.

Usability
- Every project or tool has a README with: what it does, install, a minimal
  working example, and an Architecture section (modules, responsibilities,
  how data flows between them).
- CLIs have `--help` with examples. Settings go in config files (TOML/YAML),
  not in constants I have to edit in the source.
- Error messages say what went wrong and what to do about it.

Documentation
- Every public module, type and function: purpose, arguments with units and
  shapes, returns, errors, and a reference (paper + equation number) when it
  implements a formula.
- Python: NumPy-style docstrings and type hints.
- Fortran: the project's doc-comment convention (FORD/Doxygen).

Python
- ruff for format and lint, line-length 80. pytest for tests.

Fortran
- fpm. `implicit none` everywhere, `intent` on every argument.
- Real kind from the project's precision module (e.g. `pr`); never
  `real(8)`, `double precision` or `d0` literals.

Testing
- Run the tests before calling anything done. If there are none, write them.
- Check scientific code against analytical limits and against reference
  values (cite the source), and check every derivative (AD, symbolic or hand
  written) against finite differences.
- Tolerances are explicit and justified. Every fixed bug gets a regression
  test.

## Experiments and results

- Every non-trivial run writes to `runs/<YYYYMMDD-HHMM>-<slug>/`: the config
  used, git commit (plus `git diff` if dirty), package versions, the log and
  the results.
- Never overwrite a previous run. Fix and record random seeds.
- `runs/` is git-ignored unless the outputs are small. The summary goes to
  `kb/experiments/` and points to the run ID.

## Long runs

Anything expected to take more than ~15 minutes, or that must survive the
session ending (parameter fits, sweeps, large phase diagrams), runs as a
systemd user service. Never in the agent's shell, `nohup` or `&`.

Before setting one up, read `~/.claude/longruns.md` and follow it. In short:
- Followable: live log in the journal plus a progress file.
- Pausable and resumable: freeze/thaw for short pauses; checkpoint plus
  resume-on-start for stops and reboots.
- CPU and RAM limits adjustable on the fly, without restarting.
- The project README gets the exact commands to follow, pause, resume,
  change limits and stop that run.

After launching, confirm it started (first progress lines) and hand back.
Don't sit polling it.

## Multi-agent work

- Orchestrators plan, delegate and integrate. They don't do the
  specialists' work (deriving, coding, computing) themselves.
- Each delegated task is self-contained: goal, inputs, files to touch,
  expected output and where to write it.
- Subagents write their results to kb/ (or the log the workflow defines),
  not only to the chat.
- Delegate to the cheapest model or agent that can do the task. Keep strong
  models for design, derivations and debugging.

## Ask before

- Deleting files or data, rewriting git history, force-pushing.
- Installing system packages or changing global configuration.
- Large refactors or public API changes.
