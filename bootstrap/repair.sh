#!/usr/bin/env bash
# Repair the self-referential symlinks left by an older link.sh --force run.
#
# When a whole-directory symlink (~/.config/<app> -> repo/.config/<app>) was
# still in place, link.sh --force moved the real file aside inside the repo and
# replaced it with a symlink to itself. Applications then fail with
# "Too many levels of symbolic links".
#
# This restores the newest <file>.bak.* backup (or the git copy), converts any
# remaining legacy directory symlinks, and creates the per-file links.
#
# Safe to run repeatedly. Usage: repair.sh [--dry-run] [--yes]

source "$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

RESTORE_ONLY=0

parse_args() {
  while [[ "$#" -gt 0 ]]; do
    case "$1" in
      --restore-only) RESTORE_ONLY=1 ;;
      --dry-run) DRY_RUN=1 ;;
      --yes|-y) ASSUME_YES=1 ;;
      -h|--help) sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
      *) die "unknown option: $1" ;;
    esac
    shift
  done
}

main() {
  parse_args "$@"
  [[ -d "$REPO_DIR/.git" ]] || die "not a git checkout: $REPO_DIR"

  log "checking for self-referential dotfile links"
  restore_self_links

  if [[ "$REPAIR_RESTORED" -gt 0 ]]; then
    ok "restored $REPAIR_RESTORED tracked file(s)"
  else
    info "none found"
  fi

  if [[ "$REPAIR_MISSING" -gt 0 ]]; then
    warn "$REPAIR_MISSING tracked file(s) could not be restored; fix them manually"
  fi

  [[ "$RESTORE_ONLY" == "1" ]] && { [[ "$REPAIR_MISSING" -eq 0 ]]; return; }

  if [[ "$DRY_RUN" == "1" ]]; then
    info "dry-run: would run migrate.sh and link.sh"
    return 0
  fi

  bash "$BOOTSTRAP_DIR/migrate.sh"
  bash "$BOOTSTRAP_DIR/link.sh"

  [[ "$REPAIR_MISSING" -eq 0 ]] || die "repair incomplete: $REPAIR_MISSING file(s) still need attention"
  ok "repair complete"
}

main "$@"
