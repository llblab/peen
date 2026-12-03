// Color parsing and CSS-ish normalization.

export function parseColor(input) {
  if (input == null) return null;
  if (typeof input === "object") input = input.color ?? input.value;
  if (typeof input !== "string") return null;
  const value = input.trim();
  if (!value || value === "none" || value === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
  if (value.startsWith("#")) {
    let hex = value.slice(1);
    if (hex.length === 3 || hex.length === 4) hex = [...hex].map((c) => c + c).join("");
    if (hex.length !== 6 && hex.length !== 8) return null;
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
    if ([r, g, b].some((n) => Number.isNaN(n))) return null;
    return { r, g, b, a };
  }
  const fn = /^rgba?\(([^)]+)\)$/i.exec(value);
  if (fn) {
    const parts = fn[1].split(/[,/\s]+/).filter(Boolean).map(Number);
    if (parts.length < 3 || parts.some((n) => Number.isNaN(n))) return null;
    return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
  }
  return null;
}

export function toCssColor(color) {
  if (!color) return "none";
  const { r, g, b, a } = color;
  if (a >= 1) return `rgb(${Math.round(r)},${Math.round(g)},${Math.round(b)})`;
  return `rgba(${Math.round(r)},${Math.round(g)},${Math.round(b)},${round(a, 3)})`;
}

function round(n, digits = 3) {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

export function mixColors(a, b, t) {
  return {
    r: a.r + (b.r - a.r) * t,
    g: a.g + (b.g - a.g) * t,
    b: a.b + (b.b - a.b) * t,
    a: a.a + (b.a - a.a) * t,
  };
}
