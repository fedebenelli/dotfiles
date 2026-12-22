// Run: node --test mods/zotero/format.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  itemOf, authors, authorLine, year, citationKey, bibtexKey,
  renameBibtexKey, parseEnvelope, localPath, venue, rowMeta, tags,
} from "./format.js";

const SEARCH_ITEM = {
  key: "2P6FCVPP",
  title: "Miscible Gas Injection",
  date: "2012",
  publication: "SPE EOR",
  creators: [
    { first: "Afzal", last: "Memon" },
    { first: "Bashar", last: "Qassim" },
    { first: "Moudi", last: "Al-Ajmi" },
    { first: "Asok", last: "Kumar Tharanivasan" },
  ],
  tags: ["asphaltene", { tag: "gas injection" }, ""],
};

test("search rows and metadata rows format the same", () => {
  assert.equal(authors(SEARCH_ITEM), "Memon, Qassim, Al-Ajmi et al.");
  assert.equal(rowMeta(SEARCH_ITEM), "Memon, Qassim et al. · 2012");
  const meta = {
    data: { data: { lastName: "x", creators: [{ lastName: "Memon" }],
      date: "2012-05-01", publicationTitle: "SPE EOR" } },
  };
  assert.equal(authors(itemOf(meta)), "Memon");
  assert.equal(venue(itemOf(meta)), "SPE EOR");
  assert.equal(year(itemOf(meta)), "2012");
  assert.equal(venue(SEARCH_ITEM), "SPE EOR");
});

test("corporate creators use name", () => {
  assert.equal(authors({ creators: [{ name: "NIST" }] }), "NIST");
  assert.equal(authors({ creators: [] }), "");
});

test("citationKey reads the metadata envelope", () => {
  assert.equal(citationKey({ data: { data: { citationKey: "memon2012" } } }),
    "memon2012");
  assert.equal(citationKey({ data: {} }), null);
  assert.equal(citationKey(SEARCH_ITEM), null);
});

test("bibtex key is replaced, not the rest of the entry", () => {
  const bib = "@article{Memon2012_2P6FCVPP,\n  title = {A},\n}\n"
    + "@book{other,\n  title = {B},\n}";
  assert.equal(bibtexKey(bib), "Memon2012_2P6FCVPP");
  const out = renameBibtexKey(bib, "memonMiscibleGasInjection2012");
  assert.equal(bibtexKey(out), "memonMiscibleGasInjection2012");
  assert.match(out, /@book\{other,/);
  assert.equal(renameBibtexKey(bib, null), bib);
});

test("envelopes: ok, error, garbage", () => {
  assert.deepEqual(parseEnvelope('{"ok":true,"data":{"items":[]}}'),
    { items: [] });
  assert.throws(() => parseEnvelope('{"ok":false,"error":{"message":"no db"}}'),
    /no db/);
  assert.throws(() => parseEnvelope("not json"), /did not return JSON/);
});

test("attachment path and tags", () => {
  const md = "## `6RFKDX2I` (application/pdf)\n"
    + "- Local path: `/home/x/zotero/storage/6RFKDX2I/A.pdf`";
  assert.equal(localPath(md), "/home/x/zotero/storage/6RFKDX2I/A.pdf");
  assert.equal(localPath("nothing"), null);
  assert.deepEqual(tags(SEARCH_ITEM), ["asphaltene", "gas injection"]);
  assert.equal(authorLine(SEARCH_ITEM),
    "Memon, Qassim, Al-Ajmi, Kumar Tharanivasan");
});
