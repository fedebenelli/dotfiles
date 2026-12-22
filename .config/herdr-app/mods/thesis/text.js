// Small text helpers shared by the thesis parsers. No herdr imports.

/** Offsets where each line starts. */
export function lineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) starts.push(i + 1);
  }
  return starts;
}

/** 1-based line number for a character offset. */
export function lineOf(starts, index) {
  let lo = 0, hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= index) lo = mid; else hi = mid - 1;
  }
  return lo + 1;
}

/**
 * Remove LaTeX comments without touching escaped percent signs.
 * Line count is preserved, so offsets stay on the same lines.
 */
export function stripComments(text) {
  return text.split("\n").map((line) => {
    let out = "", escaped = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === "\\" && !escaped) { escaped = true; out += ch; continue; }
      if (ch === "%" && !escaped) break;
      escaped = false;
      out += ch;
    }
    return out;
  }).join("\n");
}
