#!/usr/bin/env bash
# Post-install steps that are user-scoped and safe to skip.
# System-wide tweaks only run with --system.

source "$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

SYSTEM_TWEAKS="${SYSTEM_TWEAKS:-0}"

parse_args() {
  while [[ "$#" -gt 0 ]]; do
    case "$1" in
      --system) SYSTEM_TWEAKS=1 ;;
      --dry-run) DRY_RUN=1 ;;
      --yes|-y) ASSUME_YES=1 ;;
      -h|--help) sed -n '2,5p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
      *) die "unknown option: $1" ;;
    esac
    shift
  done
}

setup_mpd() {
  local dir="${XDG_DATA_HOME:-$HOME/.local/share}/mpd/playlists"
  log "MPD playlists: $dir"
  run mkdir -p -- "$dir"
}

setup_syncthing() {
  if ! command -v systemctl >/dev/null 2>&1; then
    warn "systemctl not found; enable syncthing manually"
    return 0
  fi
  if [[ -z "${XDG_RUNTIME_DIR:-}" || ! -d /run/systemd/system ]]; then
    warn "no systemd user session here; run: systemctl --user enable --now syncthing"
    return 0
  fi
  log "enabling syncthing user service"
  run systemctl --user enable --now syncthing.service
}

# setup_dotsync: periodic `dotsync check` (fetch + desktop notification).
# Runs after link.sh, so the unit files are already linked into
# ~/.config/systemd/user.
setup_dotsync() {
  if ! command -v systemctl >/dev/null 2>&1; then
    warn "systemctl not found; dotsync checks only run by hand"
    return 0
  fi
  if [[ -z "${XDG_RUNTIME_DIR:-}" || ! -d /run/systemd/system ]]; then
    warn "no systemd user session here; run:" \
      "systemctl --user enable --now dotsync.timer"
    return 0
  fi
  if [[ ! -e "$HOME/.config/systemd/user/dotsync.timer" ]]; then
    warn "dotsync.timer is not linked; run bootstrap/link.sh first"
    return 0
  fi
  log "enabling the dotsync timer (dotfiles sync notifications)"
  run systemctl --user daemon-reload
  run systemctl --user enable --now dotsync.timer
}

setup_default_browser() {
  if ! command -v xdg-mime >/dev/null 2>&1; then
    return 0
  fi
  if [[ ! -f /usr/share/applications/firefox.desktop ]]; then
    warn "firefox.desktop not found; skipping default browser"
    return 0
  fi
  log "setting Firefox as the default browser"
  run xdg-mime default firefox.desktop x-scheme-handler/http
  run xdg-mime default firefox.desktop x-scheme-handler/https
}

setup_system_tweaks() {
  [[ "$SYSTEM_TWEAKS" == "1" ]] || return 0
  log "disabling the PC speaker"
  if [[ "$DRY_RUN" == "1" ]]; then
    info "(dry-run) echo 'blacklist pcspkr' | sudo tee /etc/modprobe.d/nobeep.conf"
    return 0
  fi
  printf 'blacklist pcspkr\n' | $(sudo_cmd)tee /etc/modprobe.d/nobeep.conf >/dev/null
}

main() {
  parse_args "$@"
  setup_mpd
  setup_syncthing
  setup_dotsync
  setup_default_browser
  setup_system_tweaks
  ok "post-install done"
}

main "$@"
