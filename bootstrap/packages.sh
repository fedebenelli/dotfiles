#!/usr/bin/env bash
# Install packages for the selected profile.
#
# Profiles (composable manifests under bootstrap/pkgs/):
#   minimal  shell + X/awesome + terminal + editor + fonts + audio + network
#   base     minimal + everyday applications and utilities (default)
#   full     everything currently installed on the reference machine
#
# Usage: packages.sh [--minimal|--base|--full] [--upgrade]

source "$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

PROFILE="${PROFILE:-base}"
UPGRADE="${UPGRADE:-0}"

parse_args() {
  while [[ "$#" -gt 0 ]]; do
    case "$1" in
      --minimal|--base|--full) PROFILE="${1#--}" ;;
      --upgrade) UPGRADE=1 ;;
      --dry-run) DRY_RUN=1 ;;
      --yes|-y) ASSUME_YES=1 ;;
      -h|--help) sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
      *) die "unknown option: $1" ;;
    esac
    shift
  done
}

PKG_DIR="$BOOTSTRAP_DIR/pkgs"

arch_files_for() {
  case "$1" in
    minimal) printf '%s\n' minimal.arch ;;
    base)    printf '%s\n' minimal.arch base.arch ;;
    full)    printf '%s\n' full.arch ;;
    *) die "unknown profile: $1" ;;
  esac
}

aur_files_for() {
  case "$1" in
    minimal) printf '%s\n' minimal.aur ;;
    base)    printf '%s\n' minimal.aur base.aur ;;
    full)    printf '%s\n' full.aur ;;
    *) die "unknown profile: $1" ;;
  esac
}

# read_manifest FILE... -> unique, comment-free package names on stdout
read_manifest() {
  [[ "$#" -gt 0 ]] || return 0
  local f
  for f in "$@"; do
    [[ -f "$f" ]] || die "missing package manifest: $f"
    sed -e 's/#.*//' -e 's/[[:space:]]*$//' "$f"
  done | grep -vE '^$' | sort -u
}

install_yay() {
  command -v yay >/dev/null 2>&1 && return 0
  not_root
  log "building yay-bin from the AUR"
  local tmp
  tmp="$(mktemp -d)"
  run git clone --depth=1 https://aur.archlinux.org/yay-bin.git "$tmp/yay-bin"
  if [[ "$DRY_RUN" == "1" ]]; then
    info "(dry-run) makepkg -si in $tmp/yay-bin"
  else
    ( cd "$tmp/yay-bin" && makepkg -si --noconfirm )
  fi
  rm -rf -- "$tmp"
}

main() {
  parse_args "$@"
  require_arch

  local native aur
  mapfile -t native < <(read_manifest $(arch_files_for "$PROFILE" | sed "s|^|$PKG_DIR/|"))
  mapfile -t aur    < <(read_manifest $(aur_files_for  "$PROFILE" | sed "s|^|$PKG_DIR/|"))

  log "profile: $PROFILE (${#native[@]} official, ${#aur[@]} AUR)"

  local sudo_prefix
  sudo_prefix="$(sudo_cmd)"

  if [[ "$UPGRADE" == "1" ]]; then
    log "upgrading the system first"
    # shellcheck disable=SC2086
    run ${sudo_prefix}pacman -Syu --noconfirm
  fi

  if [[ ${#native[@]} -gt 0 ]]; then
    log "installing official packages"
    # shellcheck disable=SC2086
    run ${sudo_prefix}pacman -S --needed --noconfirm "${native[@]}"
  fi

  if [[ ${#aur[@]} -gt 0 ]]; then
    install_yay
    log "installing AUR packages"
    run yay -S --needed --noconfirm "${aur[@]}"
  fi

  ok "packages done"
}

main "$@"
