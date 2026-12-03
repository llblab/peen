// Text metrics: advance-width table based measurement plus greedy wrapping.
// The numbers are Helvetica-style advance widths in 1/1000 em scaled per family,
// which tracks Inter, Helvetica, Arial and friends closely enough for layout.

const W = {
  " ": 278, "!": 278, '"': 355, "#": 556, $: 556, "%": 889, "&": 667, "'": 191,
  "(": 333, ")": 333, "*": 389, "+": 584, ",": 278, "-": 333, ".": 278, "/": 278,
  ":": 278, ";": 278, "<": 584, "=": 584, ">": 584, "?": 556, "@": 1015,
  "[": 278, "\\": 278, "]": 278, "^": 469, _: 556, "`": 333,
  "{": 334, "|": 260, "}": 334, "~": 584,
};
for (let d = 0; d < 10; d++) W[String(d)] = 556;
const UPPER = {
  A: 667, B: 667, C: 722, D: 722, E: 667, F: 611, G: 778, H: 722, I: 278, J: 500,
  K: 667, L: 556, M: 833, N: 722, O: 778, P: 667, Q: 778, R: 722, S: 667, T: 611,
  U: 722, V: 667, W: 944, X: 667, Y: 667, Z: 611,
};
const LOWER = {
  a: 556, b: 556, c: 500, d: 556, e: 556, f: 278, g: 556, h: 556, i: 222, j: 222,
  k: 500, l: 222, m: 833, n: 556, o: 556, p: 556, q: 556, r: 333, s: 500, t: 278,
  u: 556, v: 500, w: 722, x: 500, y: 500, z: 500,
};
Object.assign(W, UPPER, LOWER);

const FAMILY_SCALE = [
  [/^\s*$/i, 1],
  [/mono|courier|consolas|menlo|code/i, 1.25],
  [/georgia|times|garamond|playfair|serif|merriweather|lora/i, 0.94],
  [/inter|helvetica|arial|sans|roboto|sf pro|system|segoe|noto|open sans|montserrat|lato|poppins/i, 1],
];

const WEIGHT_SCALE = {
  thin: 0.94, extralight: 0.95, light: 0.97, normal: 1, regular: 1, medium: 1.01,
  semibold: 1.02, bold: 1.04, extrabold: 1.06, black: 1.08,
};

export function familyScale(family) {
  if (!family) return 1;
  for (const [re, scale] of FAMILY_SCALE) if (re.test(family)) return scale;
  return 1;
}

export function normalizeWeight(weight) {
  if (weight == null) return 400;
  const s = String(weight).trim().toLowerCase();
  if (/^\d+$/.test(s)) return Number(s);
  return {
    thin: 100, extralight: 200, light: 300, normal: 400, regular: 400, medium: 500,
    semibold: 600, bold: 700, extrabold: 800, black: 900, heavy: 900,
  }[s] ?? 400;
}

export function weightScale(weight) {
  const n = normalizeWeight(weight);
  if (n <= 200) return 0.95;
  if (n < 400) return 0.97;
  if (n === 400) return 1;
  if (n <= 500) return 1.01;
  if (n <= 600) return 1.02;
  if (n <= 700) return 1.04;
  if (n <= 800) return 1.06;
  return 1.08;
}

function charWidth(ch, scale) {
  const code = ch.codePointAt(0);
  if (code < 128) return (W[ch] ?? 556) * scale;
  // Wide scripts (CJK, kana, hangul, emoji) occupy a full em.
  if (
    (code >= 0x1100 && code <= 0x115f) || (code >= 0x2e80 && code <= 0xa4cf) ||
    (code >= 0xac00 && code <= 0xd7a3) || (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe6f) || (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0x1f300 && code <= 0x1faff)
  ) return 1000;
  return 556 * scale;
}

export function textWidth(text, style = {}) {
  const size = numberOr(style.fontSize, 16);
  const scale = (familyScale(style.fontFamily) * weightScale(style.fontWeight)) / 1000;
  const spacing = numberOr(style.letterSpacing, 0);
  let width = 0;
  let count = 0;
  for (const ch of String(text ?? "")) {
    width += charWidth(ch, scale) * size;
    count++;
  }
  return Math.max(0, width + Math.max(0, count - 1) * spacing);
}

export function defaultLineHeight(family) {
  return familyScale(family) === 0.94 ? 1.16 : 1.21;
}

export function lineHeightPx(style) {
  const size = numberOr(style.fontSize, 16);
  const lh = style.lineHeight;
  if (lh == null) return size * defaultLineHeight(style.fontFamily);
  const n = typeof lh === "string" && lh.endsWith("%") ? parseFloat(lh) / 100 : Number(lh);
  if (!Number.isFinite(n) || n <= 0) return size * defaultLineHeight(style.fontFamily);
  return n <= 3.5 ? size * n : n;
}

function numberOr(value, fallback) {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/** Greedy wrap: keeps explicit newlines, breaks on spaces and CJK boundaries. */
export function wrapText(text, maxWidth, style = {}) {
  const source = String(text ?? "");
  const lines = [];
  if (maxWidth == null || !Number.isFinite(maxWidth) || maxWidth <= 0) {
    return source.split("\n");
  }
  for (const paragraph of source.split("\n")) {
    if (!paragraph) {
      lines.push("");
      continue;
    }
    let current = "";
    const tokens = paragraph.match(/[^\s]+|\s+/g) ?? [];
    for (const token of tokens) {
      if (/^\s+$/.test(token)) {
        if (current) current += " ";
        continue;
      }
      const candidate = current ? current + token : token;
      if (textWidth(candidate, style) <= maxWidth || !current) {
        if (!current && textWidth(token, style) > maxWidth) {
          // Break long unbreakable token by characters.
          let chunk = "";
          for (const ch of token) {
            if (chunk && textWidth(chunk + ch, style) > maxWidth) {
              lines.push(chunk);
              chunk = ch;
            } else chunk += ch;
          }
          current = chunk;
        } else current = candidate;
      } else {
        lines.push(current);
        current = token;
      }
    }
    lines.push(current);
  }
  return lines;
}

/** Returns { width, height, lines, lineHeight }. */
export function measureText(text, style = {}, maxWidth = null) {
  const lh = lineHeightPx(style);
  const lines = wrapText(text, maxWidth, style);
  let width = 0;
  for (const line of lines) width = Math.max(width, textWidth(line, style));
  return { width, height: lines.length * lh, lines, lineHeight: lh };
}
