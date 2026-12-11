#!/usr/bin/env bash
# Shared helpers for the dotfiles bootstrap.
# Sourced by every script in bootstrap/; never executed directly.

set -euo pipefail

REPO_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
BOOTSTRAP_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"

DRY_RUN="${DRY_RUN:-0}"
ASSUME_YES="${ASSUME_YES:-0}"

if [[ -t 1 ]]; then
  C_RESET=$'\033[0m'
  C_BOLD=$'\033[1m'
  C_RED=$'\033[31m'
  C_GREEN=$'\033[32m'
  C_YELLOW=$'\033[33m'
  C_BLUE=$'\033[34m'
else
  C_RESET='' C_BOLD='' C_RED='' C_GREEN='' C_YELLOW='' C_BLUE=''
fi

log()  { printf '%s==>%s %s\n' "$C_BLUE" "$C_RESET" "$*"; }
info() { printf '    %s\n' "$*"; }
ok()   { printf '%s[ok]%s %s\n' "$C_GREEN" "$C_RESET" "$*"; }
warn() { printf '%s[!]%s %s\n' "$C_YELLOW" "$C_RESET" "$*" >&2; }
die()  { printf '%s[x]%s %s\n' "$C_RED" "$C_RESET" "$*" >&2; exit 1; }

# run: execute a command, or only print it in --dry-run mode.
run() {
  if [[ "$DRY_RUN" == "1" ]]; then
    printf '    (dry-run) %s\n' "$*"
  else
    "$@"
  fi
}

# confirm: ask a yes/no question. Respects --yes.
confirm() {
  local prompt="${1:-Continue?}"
  [[ "$ASSUME_YES" == "1" ]] && return 0
  if [[ ! -t 0 ]]; then
    warn "no TTY for confirmation; pass --yes to proceed"
    return 1
  fi
  local reply
  read -r -p "$prompt [y/N] " reply || true
  [[ "$reply" =~ ^[Yy]$ ]]
}

# require_arch: bootstrap package installation assumes Arch Linux.
require_arch() {
  [[ -f /etc/arch-release ]] || die "this script targets Arch Linux (/etc/arch-release not found)"
}

# sudo_cmd: prefix for privileged commands.
sudo_cmd() {
  if [[ "$EUID" -eq 0 ]]; then
    printf ''
  elif command -v sudo >/dev/null 2>&1; then
    printf 'sudo '
  else
    die "sudo not found and not running as root"
  fi
}

# not_root: AUR helpers (makepkg/yay) refuse to run as root.
not_root() {
  [[ "$EUID" -ne 0 ]] || die "run the bootstrap as your normal user, not root"
}

# is_managed_path RELPATH: paths that link.sh maps one-to-one into $HOME.
is_managed_path() {
  case "$1" in
    .config/*|.local/scripts/*|.bashrc|.profile|.xinitrc) return 0 ;;
    *) return 1 ;;
  esac
}

# herdr loads mods through QuickJS, which canonicalizes module paths. With a
# per-file symlink, `import "./data.js"` resolves into the repo, outside the
# mod's application directory, and herdr rejects it with "resolves outside the
# application directory". Mods are code, so link.sh links the whole tree
# instead; herdr's runtime state (settings, layouts, runs.json, ...) stays
# per-file.
HERDR_MODS_REL=".config/herdr-app/mods"
is_herdr_mods_path() {
  case "$1" in
    "$HERDR_MODS_REL"/*) return 0 ;;
    *) return 1 ;;
  esac
}

# restore_self_links: repair tracked files that became symlinks to themselves.
#
# This is what happens when an older link.sh --force ran while a whole-directory
# symlink (~/.config/<app> -> repo/.config/<app>) was still in place: the real
# file was moved to <file>.bak.* inside the repo and replaced by a symlink that
# points at itself. Restores the newest backup, or the git copy if there is no
# backup. Sets REPAIR_RESTORED and REPAIR_MISSING.
restore_self_links() {
  REPAIR_RESTORED=0
  REPAIR_MISSING=0

  local meta rel mode src bak cand
  while IFS=$'\t' read -r -d '' meta rel; do
    mode="${meta%% *}"
    # Only files git records as regular files can be damaged this way; the two
    # legitimately tracked symlinks use mode 120000 and must stay symlinks.
    [[ "$mode" == "100644" || "$mode" == "100755" ]] || continue
    is_managed_path "$rel" || continue
    src="$REPO_DIR/$rel"
    [[ -L "$src" ]] || continue

    bak=''
    for cand in "$src".bak.*; do
      [[ -e "$cand" ]] || continue
      if [[ -z "$bak" || "$cand" -nt "$bak" ]]; then
        bak="$cand"
      fi
    done

    if [[ -n "$bak" ]]; then
      warn "restoring $rel from $(basename -- "$bak")"
      run rm -f -- "$src"
      run mv -- "$bak" "$src"
      REPAIR_RESTORED=$((REPAIR_RESTORED + 1))
    else
      warn "no backup for $rel; restoring from git"
      if [[ "$DRY_RUN" == "1" ]]; then
        printf '    (dry-run) git -C %q checkout -- %q\n' "$REPO_DIR" "$rel"
        REPAIR_RESTORED=$((REPAIR_RESTORED + 1))
      elif git -C "$REPO_DIR" checkout -- "$rel"; then
        REPAIR_RESTORED=$((REPAIR_RESTORED + 1))
      else
        REPAIR_MISSING=$((REPAIR_MISSING + 1))
      fi
    fi
  done < <(git -C "$REPO_DIR" ls-files -s -z)
}
