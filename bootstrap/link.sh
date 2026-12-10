#!/usr/bin/env bash
# Link every tracked dotfile individually into $HOME.
#
# Only files known to git are linked, so application runtime state (histories,
# caches, telemetry, workspace files) stays in $HOME and never enters the repo.
#
# Usage: link.sh [--force]
#   --force   back up conflicting files instead of skipping them.

source "$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

FORCE="${FORCE:-0}"

parse_args() {
  while [[ "$#" -gt 0 ]]; do
    case "$1" in
      --force) FORCE=1 ;;
      --dry-run) DRY_RUN=1 ;;
      --yes|-y) ASSUME_YES=1 ;;
      -h|--help) sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
      *) die "unknown option: $1" ;;
    esac
    shift
  done
}

# legacy_dir_links: whole-directory symlinks in $HOME that resolve into the repo.
# They must be migrated before per-file linking; otherwise $HOME/.config/<app>/x
# and the repo's .config/<app>/x are the same path.
legacy_dir_links() {
  local d target repo_real
  repo_real="$(realpath -m -- "$REPO_DIR")"
  shopt -s nullglob
  for d in "$HOME"/.config/* "$HOME"/.local/scripts; do
    [[ -L "$d" && -d "$d" ]] || continue
    target="$(readlink -f -- "$d" 2>/dev/null || true)"
    case "$target" in
      "$repo_real"|"$repo_real"/*) printf '%s\n' "$d" ;;
    esac
  done
  shopt -u nullglob
}

# link_one RELPATH
link_one() {
  local rel="$1"
  local src="$REPO_DIR/$rel"
  local dest="$HOME/$rel"
  local dest_real repo_real

  if [[ ! -e "$src" ]]; then
    warn "tracked path missing on disk, skipping: $rel"
    return 0
  fi

  if [[ -L "$dest" ]] && [[ "$(readlink -- "$dest")" == "$src" ]]; then
    return 0  # already correct
  fi

  # Refuse to touch a path that resolves inside the repository. This catches a
  # legacy directory symlink even if the pre-flight check below is bypassed.
  repo_real="$(realpath -m -- "$REPO_DIR")"
  dest_real="$(realpath -m -- "$dest" 2>/dev/null || printf '%s' "$dest")"
  case "$dest_real" in
    "$repo_real"|"$repo_real"/*)
      warn "refusing to modify $dest: it resolves inside the repository"
      warn "run bootstrap/migrate.sh first (legacy whole-directory symlink?)"
      return 0 ;;
  esac

  mkdir -p -- "$(dirname -- "$dest")"

  if [[ -L "$dest" ]]; then
    run rm -f -- "$dest"
  elif [[ -e "$dest" ]]; then
    if [[ "$FORCE" == "1" ]]; then
      local bak="$dest.bak.$(date +%Y%m%d%H%M%S)-$RANDOM"
      warn "backing up existing $dest -> $bak"
      run mv -- "$dest" "$bak"
    else
      warn "exists and is not a dotfile link, skipping: $dest (use --force to back up)"
      return 0
    fi
  fi

  run ln -s -- "$src" "$dest"
}

main() {
  parse_args "$@"
  [[ -d "$REPO_DIR/.git" ]] || die "not a git checkout: $REPO_DIR"

  local -a legacy=()
  mapfile -t legacy < <(legacy_dir_links)
  if [[ "${#legacy[@]}" -gt 0 ]]; then
    warn "whole-directory symlinks into the repository are still present:"
    printf '      %s\n' "${legacy[@]}" >&2
    die "run bootstrap/migrate.sh (or bootstrap/install.sh) before link.sh"
  fi

  local rel count=0 skipped=0
  while IFS= read -r -d '' rel; do
    is_managed_path "$rel" || continue
    link_one "$rel"
    count=$((count + 1))
  done < <(git -C "$REPO_DIR" ls-files -z)

  ok "processed $count tracked dotfiles"
}

main "$@"
