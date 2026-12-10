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

# Files that belong in $HOME directly; everything else under .config/ and
# .local/scripts/ is mapped one-to-one.
is_managed_path() {
  case "$1" in
    .config/*|.local/scripts/*|.bashrc|.profile|.xinitrc) return 0 ;;
    *) return 1 ;;
  esac
}

# link_one RELPATH
link_one() {
  local rel="$1"
  local src="$REPO_DIR/$rel"
  local dest="$HOME/$rel"

  if [[ ! -e "$src" ]]; then
    warn "tracked path missing on disk, skipping: $rel"
    return 0
  fi

  mkdir -p -- "$(dirname -- "$dest")"

  if [[ -L "$dest" ]]; then
    if [[ "$(readlink -- "$dest")" == "$src" ]]; then
      return 0  # already correct
    fi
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
  [[ -d "$REPO_DIR/.git" ]] || die "not a git checkout: $REPO_DIR"

  local rel count=0 skipped=0
  while IFS= read -r -d '' rel; do
    is_managed_path "$rel" || continue
    link_one "$rel"
    count=$((count + 1))
  done < <(git -C "$REPO_DIR" ls-files -z)

  ok "processed $count tracked dotfiles"
}

main "$@"
