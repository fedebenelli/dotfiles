// Pure formatting helpers for the Zotero panel. No herdr imports.

/** The item object inside a `get metadata` envelope, or the item itself. */
export function itemOf(value) {
  return value?.data?.data ?? value?.data ?? value ?? null;
}

/** Last names for a row: first `max`, then "et al.". */
export function authors(item, max = 3) {
  const creators = Array.isArray(item?.creators) ? item.creators : [];
  const names = creators.map((c) => {
    // `get metadata` uses firstName/lastName; search rows use first/last.
    if (c.lastName) return c.lastName;
    if (c.last) return c.last;
    if (c.name) return c.name;
    return "";
  }).filter(Boolean);
  if (!names.length) return "";
  if (names.length <= max) return names.join(", ");
  return `${names.slice(0, max).join(", ")} et al.`;
}

/** "Memon, Qassim, Al-Ajmi et al." for a detail view. */
export function authorLine(item) {
  return authors(item, 6);
}

/** Four-digit year from a Zotero date string. */
export function year(item) {
  const hit = /\d{4}/.exec(String(item?.date ?? ""));
  return hit ? hit[0] : "";
}

/** Better BibTeX key from a `get metadata` envelope, or null. */
export function citationKey(metadata) {
  const item = itemOf(metadata);
  return item?.citationKey ?? metadata?.data?.citationKey ?? null;
}

/** First key of a BibTeX entry. */
export function bibtexKey(bibtex) {
  const hit = /@\w+\s*\{\s*([^,\s}]+)/.exec(String(bibtex ?? ""));
  return hit ? hit[1].trim() : null;
}

/**
 * Replace a BibTeX entry's key with the Better BibTeX one, so a copied
 * entry matches the `\cite{...}` commands in the thesis. Other entries in
 * the string are left alone.
 */
export function renameBibtexKey(bibtex, key) {
  if (!key) return String(bibtex ?? "");
  let first = true;
  return String(bibtex ?? "").replace(
    /(@\w+\s*\{\s*)([^,\s}]+)/g,
    (whole, head) => {
      if (!first) return whole;
      first = false;
      return `${head}${key}`;
    },
  );
}

/**
 * Parse a zotero-cli --json envelope. Throws the CLI's error message on
 * `ok: false`, so callers can show it directly.
 */
export function parseEnvelope(text) {
  let env;
  try {
    env = JSON.parse(String(text ?? ""));
  } catch {
    throw new Error("zotero-cli did not return JSON");
  }
  if (!env || env.ok !== true) {
    throw new Error(env?.error?.message ?? "zotero-cli failed");
  }
  return env.data;
}

/** Local attachment path from `zotero-cli path` markdown. */
export function localPath(pathText) {
  const hit = /Local path:\s*`([^`]+)`/.exec(String(pathText ?? ""));
  return hit ? hit[1].trim() : null;
}

/** One-line venue: publication title, else the item type. */
export function venue(item) {
  return String(item?.publication ?? item?.publicationTitle ?? item?.itemType
    ?? "");
}

/** Row label: "Memon et al. · 2012". */
export function rowMeta(item) {
  return [authors(item, 2), year(item)].filter(Boolean).join(" · ");
}

/** Tags for a detail view, capped. */
export function tags(item, max = 6) {
  const list = Array.isArray(item?.tags) ? item.tags : [];
  return list.map((t) => (typeof t === "string" ? t : t?.tag ?? ""))
    .filter(Boolean).slice(0, max);
}
