# zotero

Zotero at hand while writing: recent items and search, the Better BibTeX
citation key, and one-click copies for the thesis. It is the bottom block
of the `Thesis` layout's right column.

Needs `zotero-cli` on `PATH` and Zotero running with the local API
enabled. Nothing polls the library: every fetch starts from a click or a
search.

## What it does

- **List**: the 20 most recent items on open; the search field queries
  the library by title, author or DOI (Enter or the search button).
- **Detail**: select an item to see authors, venue and year, DOI, tags,
  and its annotations. Closing with `×` returns to the list.
- **Actions** on the selected item:
  - the key chip copies the citation key (`citationKey` from Better
    BibTeX);
  - `\cite` copies `\cite{key}`;
  - `BibTeX` copies the entry from `zotero-cli get bibtex`, **renamed to
    the citation key** so it can be pasted into `references.bib` without
    breaking the `\cite` you just copied;
  - `Open` opens the PDF in the Zotero reader (`zotero-cli open`);
  - `PDF` opens the same file in zathura.
- Annotations: clicking one opens the PDF in Zotero at the annotation.

When Zotero is closed the panel says so and offers Retry instead of
showing the connection error.

## Notes

- `zotero-cli search` and `zotero-cli get metadata` shape their JSON
  differently (`last`/`lastName`, `publication`/`publicationTitle`);
  `format.js` normalizes both.
- `zotero-cli get bibtex` generates its own key. `renameBibtexKey`
  rewrites only the entry header, and the copy uses the citation key
  shown on the chip.

## Architecture

- `format.js`: pure formatting and envelope decoding, including the
  BibTeX key rename. Tests: `node --test mods/zotero/format.test.mjs`.
- `main.js`: the view, `zotero-cli` calls and the GUI launches.

## Remove

Delete this folder and the `zotero` block from the layout.
