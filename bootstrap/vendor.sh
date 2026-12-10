#!/usr/bin/env bash
# Clone third-party trees that the configs require but that do not belong in
# this repository (pinned to an exact commit for reproducibility).

source "$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

AWESOME_WIDGETS_REPO="https://github.com/streetturtle/awesome-wm-widgets.git"
AWESOME_WIDGETS_SHA="28da705c60c01235899309d5cd6c2e7e727db498"

install_awesome_widgets() {
  local dest="$HOME/.config/awesome/awesome-wm-widgets"

  if [[ -d "$dest/.git" ]]; then
    ok "awesome-wm-widgets already present"
    return 0
  fi
  if [[ -e "$dest" ]]; then
    warn "$dest exists but is not a git checkout; leaving it untouched"
    return 0
  fi

  log "cloning awesome-wm-widgets @ ${AWESOME_WIDGETS_SHA:0:8}"
  run git clone "$AWESOME_WIDGETS_REPO" "$dest"
  if [[ "$DRY_RUN" == "1" ]]; then
    info "(dry-run) git -C $dest checkout --detach $AWESOME_WIDGETS_SHA"
  else
    git -C "$dest" checkout --detach "$AWESOME_WIDGETS_SHA"
  fi
}

main() {
  install_awesome_widgets
  ok "vendor done"
}

main "$@"
