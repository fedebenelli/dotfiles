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
