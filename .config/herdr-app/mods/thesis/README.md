# thesis

The thesis writing loop in one panel: build, citations, nomenclature and
outline for a LaTeX thesis. It is the top block of the `Thesis` layout's
right column (`layouts/thesis.json`), above the `zotero` panel.

Props (all optional): `folder` (default `~/docs/research/thermo/thesis`),
`main` (`main.tex`), `bib` (`references.bib`). `~` is your home.

## What it does

- **Build**: runs `tectonic --keep-logs --print <main>` in `folder` when
  you click Build (or run `Thesis: build` from the palette). It never
  builds on save. Editing a `.tex`, `.bib`, `.cls` or `.sty` under the
  folder marks the build stale ("stale" in the header, Build lit).
- **Diagnostics**: parses `main.log` into errors and warnings. Clicking a
  finding previews the source around the line; `open ↗` opens Neovim at
  it. Plain TeX logs carry no file names, so the parser tracks the last
  source file opened and settles it against the context line TeX prints
  after `l.N`.
- **Cites**: walks the `\input`/`\include` tree, lists undefined
  citations and references, bib entries never cited, duplicate bib keys
  and duplicate or missing labels. `nocite{*}` counts as citing
  everything. Undefined cites and refs are warnings, as LaTeX reports
  them; `Error` stays for `!` errors.
- **Nomen**: runs the `tesis-redaccion` skill's `nomenclatura.py --json`
  on the thesis and groups its findings, with the suggestion under each
  group. It is slow, so only the Nomen tab button or the palette command
  starts it.
- **Outline**: part/chapter/section headings with their `\label`.
- **PDF** opens `main.pdf` in zathura; **log** opens `main.log` in Neovim.

Header right shows `<pages> pp · <n> err · <n> warn` and flags a rerun
request. Publishes `shared("thesis.status")` =
`{ errors, warnings, pages, stale, building, at }`.

Palette: `Thesis: build`, `Thesis: nomenclature check`,
`Thesis: reread sources`.

## Architecture

- `log.js`: parses a LaTeX log into diagnostics, boxes, page count and
  the rerun flag. Pure.
- `audit.js`: citations, labels and the `.bib` (a small parser, enough
  for natbib keys). Pure.
- `outline.js`: heading parser that skips comments and handles nested
  braces. Pure.
- `text.js`: line indexes and comment stripping shared by the above.
- `main.js`: the view, file loading, the build runner, the watcher and
  the Neovim launcher.

Tests: `node --test mods/thesis/thesis.test.mjs`.

## Remove

Delete this folder and the `thesis` block from the layout. Keep or delete
`layouts/thesis.json`; the palette entry lives in `mod.json`.
