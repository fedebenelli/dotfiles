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

  local relf src out
  for relf in "${others[@]}"; do
    [[ -n "$relf" ]] || continue
    src="$REPO_DIR/$relf"
    out="$HOME/$relf"
    [[ -e "$src" ]] || continue
    run mkdir -p -- "$(dirname -- "$out")"
    run mv -f -- "$src" "$out"
  done

  if [[ "$DRY_RUN" != "1" ]]; then
    find "$REPO_DIR/$rel" -mindepth 1 -type d -empty -delete 2>/dev/null || true
  fi
}

main() {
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
