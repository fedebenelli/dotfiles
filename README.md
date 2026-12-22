# Dotfiles

Personal Linux (Arch) dotfiles: awesome/i3, kitty, Neovim, zsh/bash, ranger,
mpd/ncmpcpp, zathura, pywal theming and the scripts in `~/.local/scripts`.

Configuration is versioned here; everything an application writes while
running (histories, caches, telemetry, workspaces) stays in `$HOME` and is
never committed. See [How linking works](#how-linking-works).

## Install on a fresh machine

```sh
git clone git@github.com:fedebenelli/dotfiles.git ~/.config/dotfiles
cd ~/.config/dotfiles
./bootstrap/install.sh --base
```

Use the HTTPS URL if SSH keys are not configured yet. Run it as your normal
user (not root); it asks for `sudo` when installing packages.

The default `--base` profile installs a usable desktop: shell, X11 + awesome,
kitty, Neovim, fonts, PipeWire, NetworkManager/Bluetooth, Firefox, Ranger and
pywal. Use `--minimal` for a smaller set or `--full` to reproduce every
package installed on the reference machine.

| Option | Effect |
|---|---|
| `--minimal` | Smallest profile (shell + X/awesome + editor + fonts + audio/network). |
| `--base` | **Default.** Minimal plus the applications the configs launch. |
| `--full` | Every explicitly installed package from the reference machine. |
| `--no-packages` | Only link dotfiles; do not install packages. |
| `--no-post` | Skip MPD directories, Syncthing service, dotsync timer, default browser. |
| `--system` | Also apply system tweaks (blacklist the PC speaker). |
| `--upgrade` | Run a full `pacman -Syu` before installing packages. |
| `--force` | Back up conflicting files instead of skipping them. |
| `--dry-run` | Print what would change and exit. |
| `--yes` | Do not ask for confirmations. |

After the first run, restart the shell (or log out and back in). The X session
starts with `startx` from `~/.xinitrc`.

### Requirements

- Arch Linux (package installation is `pacman`/`yay` based).
- `git`, `sudo`, network access.
- For AUR packages the bootstrap builds `yay-bin` automatically.

## Keeping machines in sync

`dotsync` (in `~/.local/scripts`) says when this repository needs a commit,
push or pull, so edits made on one machine reach the other:

```sh
dotsync                  # full report with the command to run for each issue
dotsync status --short   # one line for a bar: "●2 ↑1 ↓3 !1 ?", empty if clean
dotsync check            # fetch now; desktop notification if something new
dotsync pull             # fast-forward, then relink if files were added
dotsync push
dotsync commit -p        # commit all tracked edits in one go, then push
dotsync commit -a        # same, including new (untracked) files
dotsync tui              # interactive view/repair (also left click on the bar)
```

`dotsync tui` is a context-aware terminal UI for the states below, including
a diverged branch or a rebase left paused after a conflict was committed by
hand. It shows the operation in progress, conflicts and changed files, and
offers only the actions that apply: fetch, pull (fast-forward or
`pull --rebase` when diverged), push, commit, relink, resolve conflicts in
`$EDITOR`, stage resolved files, continue/abort the operation, and open a
shell in the repository. Destructive actions ask first; it never acts on its
own.

For a diverged branch: press `i` to integrate with `pull --rebase`. If it
stops on a conflict, press `e` to edit the conflicted files; on return,
files without conflict markers are staged and the TUI offers to continue
(or press `s` to stage manually, `r` to continue, `a` to abort). If you
resolved and committed by hand, the UI shows the rebase still paused with
no conflicts: press `r` (`Continue rebase`) to finish it.

| Mark | Meaning | Fix |
|---|---|---|
| `●N` | uncommitted changes | `dotsync commit` |
| `↑N` | commits not pushed | `dotsync push` |
| `↓N` | commits to pull | `dotsync pull` |
| `!N` | dotfiles not linked, or links replaced by regular files | see `dotsync` |
| `?` | last fetch failed or is older than `STALE_AFTER_S` | `dotsync check` |

It never commits, pushes or merges by itself. `dotsync commit` lists the
files and asks before committing; without `-m` the subject is
`Update from <host>: <apps>`.

- **Timer:** the bootstrap enables `dotsync.timer` (systemd user unit), which
  runs `dotsync check` 2 min after login and every 15 min. The fetch never
  prompts: it needs a loaded SSH key (agent) and gives up after
  `FETCH_TIMEOUT_S`. Follow it with `journalctl --user -u dotsync`; change the
  interval in `~/.config/systemd/user/dotsync.timer`, then
  `systemctl --user daemon-reload`.
- **Bar:** `~/.config/awesome/dotsync-widget.lua` shows the short line in the
  wibar every 60 s from local git state only. Left click opens `dotsync tui`
  in a terminal; middle click runs `dotsync commit --push` in a terminal;
  right click fetches now.
- **Settings:** `~/.config/dotsync/config` (timeouts, which problems notify).
- **Tests:** `bootstrap/tests/dotsync.test.sh` builds a throwaway remote with
  two clones and checks every state; `bootstrap/tests/dotsync-tui.test.py`
  checks the TUI state dump and drives its actions (conflicts, paused rebase,
  editor flow, relink) through a pty.

A notification fires when a *kind* of problem appears (e.g. first uncommitted
change, first commit to pull), not on every count change. State lives in
`~/.local/state/dotsync/`.

## How linking works

`bootstrap/link.sh` reads `git ls-files` and creates **one symlink per tracked
file**:

```
~/.config/kitty/kitty.conf  ->  ~/.config/dotfiles/.config/kitty/kitty.conf
~/.bashrc                   ->  ~/.config/dotfiles/.bashrc
```

Only tracked paths are linked, so:

- runtime files created by an app stay in `$HOME` and never appear in
  `git status`;
- adding a new dotfile means `git add` and re-running
  `./bootstrap/install.sh --no-packages`;
- deleting a tracked file removes its link on the next run.

Files that applications rewrite atomically may replace their symlink with a
regular file. If that happens, re-run the linker; `--force` backs up the
regular file first.

`link.sh` refuses to run while a whole-directory symlink points into the repo
(the old scheme). Run `install.sh` or `migrate.sh` first, or `repair.sh` if a
previous `--force` run already damaged files.

One exception to per-file linking: `~/.config/herdr-app/mods` is linked as a
whole directory. herdr loads mods through QuickJS, which canonicalizes imports;
with per-file links, `import "./data.js"` resolves into the repo (outside the
mod's application directory) and herdr rejects it. Mods are code, so the whole
tree is linked; herdr's runtime state stays per-file.

The repository itself lives at `~/.config/dotfiles`, so it is not linked.

## Bootstrap layout

```
bootstrap/
├── install.sh     entrypoint and option parsing
├── lib.sh         logging, dry-run and confirmation helpers
├── packages.sh    profile → pacman + yay
├── link.sh        per-file symlinks from git ls-files
├── repair.sh      recover self-links left by an old --force run
├── migrate.sh     one-time conversion from the old directory-symlink scheme
├── vendor.sh      pinned third-party trees (awesome-wm-widgets)
├── post.sh        user-scoped post-install steps (enables dotsync.timer)
├── tests/         fixture tests (dotsync)
└── pkgs/          package manifests (minimal / base / full)
```

`install.sh` runs, in order: packages, repair, migration, links, vendor,
post-install.

### Updating package lists

The full profiles are a snapshot of the reference machine:

```sh
pacman -Qqen | sort > bootstrap/pkgs/full.arch
pacman -Qqem | grep -v -- '-debug$' | sort > bootstrap/pkgs/full.aur
```

`minimal.arch` and `base.arch` are maintained by hand. See
`bootstrap/pkgs/README.md`.

## Manual steps kept out of the bootstrap

These are machine- or taste-specific and documented instead of automated:

- Cloning the private/personal repositories referenced from `~/.profile`
  (`RefactorF4Acc`, GAMS, virtualenvs).
- Installing `syncthingtray` if you want the tray icon (the Syncthing service
  itself is enabled by the bootstrap).
- Installing `alacritty-colorscheme` for live Alacritty theming;
  `update-alacritty` writes the pywal colors without it.
- Restoring CalDAV credentials under `~/.config/calcurse/caldav/`.
- Jupyter notebook password (`~/.config/jupyter/jupyter_notebook_config.json`).
- `git config user.name` / `user.email`, SSH and GPG keys.

## Troubleshooting

- **`awesome` fails to start**: `bootstrap/vendor.sh` must have cloned
  `~/.config/awesome/awesome-wm-widgets`. Re-run
  `./bootstrap/install.sh --no-packages --no-post`.
- **A tracked file was replaced by an app**: re-run
  `./bootstrap/install.sh --no-packages --no-post` (add `--force` if needed).
- **`Too many levels of symbolic links`**: an older `link.sh --force` run
  self-linked files through a whole-directory symlink. Run
  `./bootstrap/repair.sh`; it restores the `.bak` (or git) copy first, then
  migrates and links. `link.sh` now refuses to run in that state.
- **herdr mod fails with `resolves outside the application directory`**: re-run
  the linker; it replaces the per-file mod tree with one directory link. If it
  refuses, an untracked file is inside `~/.config/herdr-app/mods`; move it into
  the repo, or re-run with `--force` (the old tree is kept as `mods.bak.*`).
- **Check what would happen**: `./bootstrap/install.sh --dry-run`.

## License

Personal configuration, provided as-is.
