#!/usr/bin/env bash
# One-time migration from the old whole-directory symlink scheme to per-file
# links.
#
# The old setup linked ~/.config/<app> -> repo/.config/<app>, so every file an
# app wrote landed inside the repository. This script replaces each such link
# with a real directory, moves the runtime data back to $HOME, and leaves the
# tracked files in the repo for link.sh to link individually.
#
# Safe to run repeatedly: with no legacy links it does nothing.
# Usage: migrate.sh [--dry-run]

source "$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

parse_args() {
  while [[ "$#" -gt 0 ]]; do
    case "$1" in
      --dry-run) DRY_RUN=1 ;;
      --yes|-y) ASSUME_YES=1 ;;
      -h|--help) sed -n '2,14p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
      *) die "unknown option: $1" ;;
    esac
    shift
  done
}

# List legacy directory symlinks that point inside the repo.
find_legacy_links() {
  local dest target
  shopt -s nullglob
  for dest in "$HOME"/.config/* "$HOME"/.local/scripts; do
    [[ -L "$dest" && -d "$dest" ]] || continue
    target="$(readlink -f -- "$dest")"
    case "$target" in
      "$REPO_DIR"/*) printf '%s\0' "$dest" ;;
    esac
  done
  shopt -u nullglob
}

# move_out ABS_PATH REL_PATH
# Move an untracked path from the repo to the equivalent location in $HOME.
move_out() {
  local abs="$1" rel="$2" out="$HOME/$2"
  run mkdir -p -- "$(dirname -- "$out")"
  run mv -f -- "$abs" "$out"
}

# Recursively move untracked entries. A subtree with no tracked files is moved
# in one operation; only mixed directories are walked.
move_untracked_entries() {
  local abs="$1" rel="$2" entry name relentry

  while IFS= read -r -d '' entry; do
    name="$(basename -- "$entry")"
    relentry="$rel/$name"

    if [[ -d "$entry" ]]; then
      if [[ -z "$(git -C "$REPO_DIR" ls-files -- "$relentry")" ]]; then
        move_out "$entry" "$relentry"
      else
        move_untracked_entries "$entry" "$relentry"
      fi
    elif [[ -z "$(git -C "$REPO_DIR" ls-files -- "$relentry")" ]]; then
      move_out "$entry" "$relentry"
    fi
  done < <(find "$abs" -mindepth 1 -maxdepth 1 -print0)
}

migrate_one() {
  local dest="$1"
  local target rel tracked_count

  target="$(readlink -f -- "$dest")"
  rel="${target#"$REPO_DIR"/}"
  tracked_count="$(git -C "$REPO_DIR" ls-files -- "$rel" | wc -l)"

  if [[ "$tracked_count" -eq 0 ]]; then
    log "moving fully runtime-managed dir out of the repo: $dest"
    run rm -f -- "$dest"
    run mv -- "$target" "$dest"
    return 0
  fi

  local -a others=()
  mapfile -d '' others < <(git -C "$REPO_DIR" ls-files -z --others -- "$rel")

  log "converting $dest (${#others[@]} runtime files stay in \$HOME)"
  run rm -f -- "$dest"
  run mkdir -p -- "$dest"

  move_untracked_entries "$target" "$rel"

  if [[ "$DRY_RUN" != "1" ]]; then
    find "$target" -mindepth 1 -type d -empty -delete 2>/dev/null || true
  fi
}

main() {
  parse_args "$@"
  local -a legacy=()
  mapfile -d '' legacy < <(find_legacy_links)

  if [[ "${#legacy[@]}" -eq 0 ]]; then
    ok "no legacy directory symlinks to migrate"
    return 0
  fi

  log "found ${#legacy[@]} legacy directory symlink(s)"
  local dest
  for dest in "${legacy[@]}"; do
    migrate_one "$dest"
  done

  if [[ "$DRY_RUN" == "1" ]]; then
    info "dry-run only; re-run without --dry-run to apply"
  else
    ok "migration done"
  fi
}

main "$@"
