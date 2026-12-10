#!/usr/bin/env bash
# Bootstrap a fresh Arch machine from this dotfiles repository.
#
# Usage: ./bootstrap/install.sh [options]
#
#   --minimal        install the minimal package profile
#   --base           install the base package profile (default)
#   --full           install every package from the reference machine
#   --no-packages    skip package installation
#   --no-post        skip post-install steps
#   --system         also apply system-wide tweaks (PC speaker blacklist)
#   --upgrade        run a full system upgrade before installing packages
#   --force          back up conflicting files instead of skipping them
#   --dry-run        print what would happen, change nothing
#   --yes            assume yes for confirmations
#   -h, --help       show this help

source "$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

PROFILE="base"
DO_PACKAGES=1
DO_POST=1
SYSTEM_TWEAKS=0
UPGRADE=0
FORCE=0
DRY_RUN=0
ASSUME_YES=0

usage() {
  sed -n '2,18p' "$0" | sed 's/^# \{0,1\}//'
  exit 0
}

parse_args() {
  while [[ "$#" -gt 0 ]]; do
    case "$1" in
      --minimal|--base|--full) PROFILE="${1#--}" ;;
      --no-packages) DO_PACKAGES=0 ;;
      --no-post) DO_POST=0 ;;
      --system) SYSTEM_TWEAKS=1 ;;
      --upgrade) UPGRADE=1 ;;
      --force) FORCE=1 ;;
      --dry-run) DRY_RUN=1 ;;
      --yes|-y) ASSUME_YES=1 ;;
      -h|--help) usage ;;
      *) die "unknown option: $1 (try --help)" ;;
    esac
    shift
  done
}

main() {
  parse_args "$@"

  export DRY_RUN ASSUME_YES FORCE PROFILE UPGRADE SYSTEM_TWEAKS

  log "repository: $REPO_DIR"
  [[ "$DRY_RUN" == "1" ]] && warn "dry-run: no changes will be made"

  if [[ "$DO_PACKAGES" == "1" ]]; then
    bash "$BOOTSTRAP_DIR/packages.sh"
  else
    info "skipping packages (--no-packages)"
  fi

  # Restore files damaged by older link.sh versions that self-linked through
  # legacy directory symlinks, before converting those symlinks.
  log "checking for self-referential dotfile links"
  restore_self_links
  if [[ "$REPAIR_RESTORED" -gt 0 ]]; then
    ok "restored $REPAIR_RESTORED tracked file(s)"
  fi
  [[ "$REPAIR_MISSING" -eq 0 ]] || die "$REPAIR_MISSING tracked file(s) could not be restored"

  # Replace legacy whole-directory symlinks before creating per-file links.
  bash "$BOOTSTRAP_DIR/migrate.sh"

  bash "$BOOTSTRAP_DIR/link.sh"

  bash "$BOOTSTRAP_DIR/vendor.sh"

  if [[ "$DO_POST" == "1" ]]; then
    bash "$BOOTSTRAP_DIR/post.sh"
  else
    info "skipping post-install steps (--no-post)"
  fi

  ok "bootstrap complete. Restart your shell (or log out) to pick everything up."
}

main "$@"
