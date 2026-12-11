# focus-bar

A one-line strip for the `focus` layout (`layouts/focus.json`), under the
tab bar. It keeps two questions in sight: what am I doing here, and who is
waiting on me.

- **NOW ▸ line**: one sentence per space, written by you. Click to edit,
  Enter saves, Esc cancels, clicking away keeps what you typed. An empty
  line removes it. Switching spaces shows that space's line, so coming back
  tells you where you left off. The window title becomes
  `<space>: <NOW line>`, so task switchers show it too.
- **Plan block**: the block you're in from the `focus-plan` sidebar
  ("⏱ 25m left · task"), or the next one. Click to go to its space.
- **Waiting chips**: agents that are blocked ("needs you") or finished
  while you weren't looking, oldest first, blocked before done. A chip
  fills with color after waiting more than `STALE_AFTER_MS` (30 min).
  Click one to jump to that agent. Up to `MAX_CHIPS`, then `+N`.
- **`<n> here`**: time since you switched to the shown space.

Tunables are the named constants at the top of `main.js`.

State: `shared("focus.now")`, a map from space id to text. Herdr saves it
per machine (space ids are per machine too), so NOW lines don't travel
between computers.

## Architecture

One view (`main.js`). `render()` reads Herdr's live data (`spaces()`,
`agents()`, `shared()`), so it redraws on its own when they change. One
`cx.timer` per minute refreshes the ages. Clicking a chip runs
`agent.focus`.

## Remove

Delete `layouts/focus.json` and this folder. Switch layouts with
`Ctrl+Shift+L`.
