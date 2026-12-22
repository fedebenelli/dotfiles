# focus-plan

Today's plan in the `focus` layout's sidebar, read from a Markdown file you
can also edit in Neovim. Default file: `~/docs/notes/plan.md`; change it in
`layouts/focus.json` (block `plan`, `content.props.file`).

## File format

```markdown
# 2026-12-11
- [ ] 09:30-11:00 Thesis: chapter 3 intro @thesis
- [ ] 14:00 Reply to reviewers
- [x] Review PR @yaeos
```

- One `# YYYY-MM-DD` heading per day; only today's section is shown. Keep
  old days or delete them, either works. New days go at the top.
- `HH:MM-HH:MM` is a time block; `HH:MM` alone lasts `DEFAULT_BLOCK_MIN`
  (30 min); no time means "anytime".
- `@name` links the task to the Herdr space with that name (click it to go
  there). A dim tag means no space has that name now.

## What it does

- Highlights the block you should be in now; marks missed ones in red.
- `[ ]` toggles done, writing the file. The field at the bottom adds a task
  to today. `edit` opens the file in Neovim in a new tab.
- Notifies (toast + sound) when a block starts, and when it ends unticked.
  Clicking the start toast goes to the task's space. Alerts fire while a
  layout with this block is shown (the shipped `focus` layout, or the
  Thesis cockpit), and only within 5 min of the time, so opening Herdr
  late doesn't replay the morning.
- Publishes `shared("focus.plan")` = `{ day, current, next }`; the
  `focus-bar` mod shows it ("⏱ 25m left · ...").

## Architecture

- `plan.js`: parsing and editing, pure functions. Tests:
  `node --test mods/focus-plan/plan.test.mjs`.
- `main.js`: the view. Re-reads the file every 30 s and when its folder
  changes, writes with Herdr's `writeTextFile` (refuses if the file changed
  meanwhile, then reloads), fires notifications, publishes the current
  block.

Syncing the file between machines is up to you (git, Syncthing, ...).
