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

# herdr loads mods through QuickJS, which canonicalizes module paths. With a
# per-file symlink, `import "./data.js"` resolves into the repo, outside the
# mod's application directory, and herdr rejects it with "resolves outside the
# application directory". Mods are code, so link the whole tree instead; herdr's
# runtime state (settings, layouts, runs.json, ...) stays per-file.
is_herdr_mods_path() {
  case "$1" in
    .config/herdr-app/mods/*) return 0 ;;
    *) return 1 ;;
  esac
}

# mods_dir_is_linker_output DIR: true when DIR only contains links into the repo
# (plus herdr's generated gpui-kit.d.ts), i.e. it is safe to replace with one
# directory symlink.
mods_dir_is_linker_output() {
  local dir="$1" repo_real entry target
  repo_real="$(realpath -m -- "$REPO_DIR")"
  while IFS= read -r -d '' entry; do
    if [[ -L "$entry" ]]; then
      target="$(readlink -f -- "$entry" 2>/dev/null || true)"
      case "$target" in
        "$repo_real"/*) continue ;;
      esac
      return 1
    fi
    case "$(basename -- "$entry")" in
      gpui-kit.d.ts) continue ;;
    esac
    return 1
  done < <(find "$dir" \( -type f -o -type l \) -print0)
  return 0
}

link_herdr_mods() {
  local src="$REPO_DIR/.config/herdr-app/mods"
  local dest="$HOME/.config/herdr-app/mods"
  local bak

  [[ -d "$src" ]] || return 0

  if [[ -L "$dest" ]]; then
    [[ "$(readlink -- "$dest")" == "$src" ]] && return 0
    run rm -f -- "$dest"
  elif [[ -e "$dest" ]]; then
    if ! mods_dir_is_linker_output "$dest"; then
      if [[ "$FORCE" != "1" ]]; then
        warn "refusing to replace $dest: it contains files the linker did not create"
        warn "move those files into $REPO_DIR/.config/herdr-app/mods and re-run, or use --force"
        return 0
      fi
      warn "replacing non-linker mods directory because --force: $dest"
    fi
    bak="$dest.bak.$(date +%Y%m%d%H%M%S)-$RANDOM"
    warn "linking the herdr mods tree as a directory: $dest -> $bak"
    run mv -- "$dest" "$bak"
  fi

  mkdir -p -- "$(dirname -- "$dest")"
  run ln -s -- "$src" "$dest"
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

  # Handled once as a directory symlink by link_herdr_mods.
  if is_herdr_mods_path "$rel"; then
    return 0
  fi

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

  link_herdr_mods

  local rel count=0 skipped=0
  while IFS= read -r -d '' rel; do
    is_managed_path "$rel" || continue
    link_one "$rel"
    count=$((count + 1))
  done < <(git -C "$REPO_DIR" ls-files -z)

  ok "processed $count tracked dotfiles"
}

main "$@"
