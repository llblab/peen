import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { parseColor, toCssColor } from "./color.mjs";

const require = createRequire(import.meta.url);
let data;
let notice;

// Use the independently licensed Lucide collection. Only package-owned SVG is inlined.
export function resolveIcon(node) {
  const library = node.library ?? node.iconFontFamily;
  const name = node.icon ?? node.iconFontName;
  if (typeof library !== "string" || library.toLowerCase() !== "lucide" || typeof name !== "string" || !/^[a-z0-9-]+$/.test(name)) return null;
  data ??= require("@iconify-json/lucide/icons.json");
  let key = name;
  // Manual aliases point to the canonical icon, with no geometry transformations in this collection.
  for (let hops = 0; !Object.hasOwn(data.icons, key) && hops < 8; hops++) {
    if (!Object.hasOwn(data.aliases, key)) return null;
    key = data.aliases[key].parent;
  }
  if (!Object.hasOwn(data.icons, key)) return null;
  const { body, width = data.width, height = data.height } = data.icons[key];
  return { library: "lucide", name: key, body, width, height };
}

export function inkForIcon(node) {
  const fills = Array.isArray(node.fill) ? node.fill : [node.fill];
  for (const fill of fills) {
    if (fill?.enabled === false) continue;
    const color = parseColor(fill);
    if (color) return toCssColor(color);
  }
  return "currentColor";
}

export function iconLicense() {
  return notice ??= readFileSync(new URL("./licenses/lucide.txt", import.meta.url), "utf8");
}

export function iconLicenseMetadata() {
  return `<metadata>${iconLicense().replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")}</metadata>`;
}

export function standaloneIcon(icon) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${icon.width}" height="${icon.height}" viewBox="0 0 ${icon.width} ${icon.height}">${iconLicenseMetadata()}${icon.body}</svg>\n`;
}