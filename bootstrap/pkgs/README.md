Package profiles
================

`packages.sh` composes profiles from these files:

| Profile          | Manifests                                    | Contents |
|------------------|----------------------------------------------|----------|
| `--minimal`      | `minimal.arch`, `minimal.aur`                | Shell, X/awesome, kitty, neovim, fonts, audio, network, Firefox, Ranger, pywal. |
| `--base` (default)| `minimal.*` + `base.*`                      | Minimal plus the applications and utilities referenced by the WM, scripts and shell. |
| `--full`         | `full.arch`, `full.aur`                      | Every explicitly installed package on the reference machine. |

Regenerate the full lists on the reference machine with:

```sh
pacman -Qqen | sort > bootstrap/pkgs/full.arch
pacman -Qqem | grep -v -- '-debug$' | sort > bootstrap/pkgs/full.aur
```

Format: one package per line, `#` starts a comment, duplicates are removed.
Package groups (for example `base-devel`) are allowed.
