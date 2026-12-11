#!/usr/bin/env bash
# Tests for .local/scripts/dotsync on a throwaway fixture:
#   remote.git (bare) <- home (clone with the bootstrap, linked into $HOME)
#                     <- office (second clone that pushes changes)
# notify-send is replaced by a stub that logs its arguments.
#
# Usage: bootstrap/tests/dotsync.test.sh

set -euo pipefail

REPO="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)"
DOTSYNC="$REPO/.local/scripts/dotsync"
T="$(mktemp -d)"
trap 'rm -rf -- "$T"' EXIT

export HOME="$T/home" XDG_STATE_HOME="$T/state"
export DOTSYNC_REPO="$HOME/.config/dotfiles"
export DOTSYNC_CONFIG="$T/dotsync.conf"
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.invalid
export GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.invalid
export PATH="$T/bin:$PATH"
NOTES="$T/notifications"

mkdir -p "$T/bin" "$HOME"
cat >"$T/bin/notify-send" <<EOF
#!/bin/sh
# One line per call: options and title (the body spans several lines).
printf '%s %s %s\n' "\$1" "\$2" "\$3" >>"$NOTES"
EOF
chmod +x "$T/bin/notify-send"
: >"$NOTES"
printf 'STALE_AFTER_S=3600\n' >"$DOTSYNC_CONFIG"

FAILS=0
expect() {  # expect NAME WANT GOT
  if [[ "$2" == "$3" ]]; then
    printf 'ok   %s\n' "$1"
  else
    printf 'FAIL %s: want [%s] got [%s]\n' "$1" "$2" "$3"
    FAILS=$((FAILS + 1))
  fi
}
short() { "$DOTSYNC" status --short; }
notes() { wc -l <"$NOTES"; }

# Fixture: a repo with one dotfile and a copy of the bootstrap.
git init -q --bare -b main "$T/remote.git"
seed="$T/seed"
git init -q -b main "$seed"
mkdir -p "$seed/.config/app"
printf 'a=1\n' >"$seed/.config/app/app.conf"
cp -r "$REPO/bootstrap" "$seed/bootstrap"
git -C "$seed" add -A
git -C "$seed" commit -qm init
git -C "$seed" push -q "$T/remote.git" main
git clone -q "$T/remote.git" "$DOTSYNC_REPO"
git clone -q "$T/remote.git" "$T/office"
bash "$DOTSYNC_REPO/bootstrap/link.sh" >/dev/null

"$DOTSYNC" check
expect "clean after check" "" "$(short)"
expect "no notification when clean" 0 "$(notes)"

printf 'a=2\n' >"$DOTSYNC_REPO/.config/app/app.conf"
expect "edit through the link is dirty" "●1" "$(short)"
"$DOTSYNC" check
expect "dirty notifies" 1 "$(notes)"
printf 'b=1\n' >"$HOME/.config/app/new.conf"
cp "$HOME/.config/app/new.conf" "$DOTSYNC_REPO/.config/app/new.conf"
"$DOTSYNC" check
expect "count change does not re-notify" 1 "$(notes)"
rm "$HOME/.config/app/new.conf" "$DOTSYNC_REPO/.config/app/new.conf"

git -C "$DOTSYNC_REPO" commit -qam edit
expect "commit is ahead" "↑1" "$(short)"
"$DOTSYNC" push 2>/dev/null
expect "push is clean" "" "$(short)"

# The office machine adds a file: home must pull and link it.
git -C "$T/office" pull -q
printf 'x\n' >"$T/office/.config/app/extra.conf"
git -C "$T/office" add -A
git -C "$T/office" commit -qm extra
git -C "$T/office" push -q
expect "behind unknown before fetch" "" "$(short)"
"$DOTSYNC" check
expect "behind after check" "↓1" "$(short)"
expect "behind notifies" 2 "$(notes)"
"$DOTSYNC" check
expect "same state does not re-notify" 2 "$(notes)"
"$DOTSYNC" pull >/dev/null 2>&1
expect "pull is clean" "" "$(short)"
expect "pull linked the new file" "$DOTSYNC_REPO/.config/app/extra.conf" \
  "$(readlink "$HOME/.config/app/extra.conf")"

# Diverged: one commit on each side.
printf 'y\n' >>"$T/office/.config/app/extra.conf"
git -C "$T/office" commit -qam office
git -C "$T/office" push -q
printf 'z\n' >>"$DOTSYNC_REPO/.config/app/app.conf"
git -C "$DOTSYNC_REPO" commit -qam home
"$DOTSYNC" check
expect "diverged" "↑1 ↓1" "$(short)"
expect "diverged notifies critical" 1 \
  "$(tail -n 1 "$NOTES" | grep -c -- '--urgency=critical')"
git -C "$DOTSYNC_REPO" pull -q --rebase
git -C "$DOTSYNC_REPO" push -q

# Link drift: an app replaced the link with a regular file, or it is gone.
"$DOTSYNC" check
rm "$HOME/.config/app/app.conf"
cp "$DOTSYNC_REPO/.config/app/app.conf" "$HOME/.config/app/app.conf"
expect "replaced link" "!1" "$(short)"
expect "report names the replaced file" 1 \
  "$("$DOTSYNC" status 2>&1 | grep -c 'app/app.conf (same content)')"
rm "$HOME/.config/app/app.conf"
expect "missing link" "!1" "$(short)"
bash "$DOTSYNC_REPO/bootstrap/link.sh" >/dev/null
expect "relinked" "" "$(short)"

# Remote unreachable, then simply old.
git -C "$DOTSYNC_REPO" remote set-url origin "$T/nowhere.git"
n="$(notes)"
"$DOTSYNC" check
expect "failed fetch is unknown" "?" "$(short)"
expect "one failure after a recent success is quiet" "$n" "$(notes)"
expect "fetch error recorded" 1 \
  "$(grep -c . "$XDG_STATE_HOME/dotsync/fetch_error")"
git -C "$DOTSYNC_REPO" remote set-url origin "$T/remote.git"
"$DOTSYNC" check
expect "fetch recovers" "" "$(short)"
echo $(( $(date +%s) - 7200 )) >"$XDG_STATE_HOME/dotsync/last_fetch"
expect "old fetch is stale" "?" "$(short)"
git -C "$DOTSYNC_REPO" remote set-url origin "$T/nowhere.git"
n="$(notes)"
"$DOTSYNC" check
expect "old fetch notifies" $((n + 1)) "$(notes)"

# Batch commit: tracked edits by default, untracked only with --all.
git -C "$DOTSYNC_REPO" remote set-url origin "$T/remote.git"
"$DOTSYNC" check
printf 'c=1\n' >>"$DOTSYNC_REPO/.config/app/app.conf"
printf 'n\n' >"$DOTSYNC_REPO/.config/app/untracked.conf"
"$DOTSYNC" commit -n >/dev/null
expect "commit --dry-run commits nothing" "●2" "$(short)"
if "$DOTSYNC" commit </dev/null >/dev/null 2>&1; then r=0; else r=1; fi
expect "commit without a TTY needs --yes" 1 "$r"
"$DOTSYNC" commit -y >/dev/null
expect "commit leaves untracked files" "●1 ↑1" "$(short)"
expect "automatic message names host and app" \
  "Update from $(uname -n): app" "$(git -C "$DOTSYNC_REPO" log -1 --format=%s)"
"$DOTSYNC" commit -y -a -p -m "add untracked" >/dev/null 2>&1
expect "commit --all --push is clean" "" "$(short)"
expect "commit -m sets the subject" "add untracked" \
  "$(git -C "$DOTSYNC_REPO" log -1 --format=%s)"
expect "commit with nothing pending" 0 \
  "$("$DOTSYNC" commit -y >/dev/null; echo $?)"

if "$DOTSYNC" --help | grep -q 'dotsync status --short'; then
  expect "help shows examples" 0 0
else
  expect "help shows examples" 0 1
fi

if ((FAILS)); then
  printf '%d test(s) failed\n' "$FAILS"
  exit 1
fi
printf 'all tests passed\n'
