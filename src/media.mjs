import fs from "node:fs";
import path from "node:path";
import { types } from "node:util";
import { localAssetPath } from "./files.mjs";
import { staticSvg, MAX_SVG_BYTES } from "./static-svg.mjs";
import { reportWarning } from "./diagnostics.mjs";

const MAX_BYTES = 8 * 1024 * 1024;
const TYPES = new Map([
  ["png", "image/png"], ["jpg", "image/jpeg"], ["jpeg", "image/jpeg"],
  ["webp", "image/webp"], ["gif", "image/gif"], ["avif", "image/avif"],
  ["svg", "image/svg+xml"],
]);
const EXTENSIONS = new Map([...TYPES].map(([ext, mime]) => [mime, ext]));

export function imageMedia(dir, url, readAsset) {
  if (typeof url !== "string" || !url) return { status: "missing", reason: "no image URL" };
  if (url.startsWith("data:")) {
    if (url.length > Math.ceil(MAX_BYTES / 3) * 4 + 128) return { status: "unsupported", reason: "image exceeds 8 MB" };
    const match = /^data:([^;,]+);base64,([A-Za-z0-9+/]+={0,2})$/.exec(url);
    if (!match || !EXTENSIONS.has(match[1])) return { status: "unsupported", reason: "unsupported embedded image encoding or format" };
    const [, mime, encoded] = match;
    if (encoded.length % 4 !== 0) return { status: "unsupported", reason: "invalid base64 image" };
    const size = encoded.length / 4 * 3 - (encoded.endsWith("==") ? 2 : encoded.endsWith("=") ? 1 : 0);
    if (size > MAX_BYTES) return { status: "unsupported", reason: "image exceeds 8 MB" };
    return { status: "available", mime, ext: EXTENSIONS.get(mime), size, embedded: true, encoded };
  }
  if (/^[a-z][a-z\d+.-]*:/i.test(url)) return { status: "unsupported", reason: "external URLs are not fetched" };
  const ext = path.extname(url).slice(1).toLowerCase();
  const mime = TYPES.get(ext);
  if (!mime) return { status: "unsupported", reason: "unsupported image format" };
  if (dir === null) {
    try {
      const bytes = readAsset?.(url.replace(/^\.\//, ""));
      if (bytes == null) return { status: "missing", reason: "no bytes supplied for image" };
      if (!types.isUint8Array(bytes)) return { status: "unsupported", reason: "image resolver must return Uint8Array bytes" };
      if (bytes.byteLength > MAX_BYTES) return { status: "unsupported", reason: "image exceeds 8 MB" };
      return { status: "available", mime, ext, size: bytes.byteLength, bytes: Buffer.from(bytes) };
    } catch {
      return { status: "missing", reason: "image bytes could not be read" };
    }
  }
  try {
    const file = localAssetPath(dir, url);
    const stat = fs.statSync(file, { throwIfNoEntry: false });
    if (!stat?.isFile()) return { status: "missing", reason: "local image file not found" };
    if (stat.size > MAX_BYTES) return { status: "unsupported", reason: "image exceeds 8 MB" };
    return { status: "available", mime, ext, size: stat.size, file };
  } catch {
    return { status: "unsupported", reason: "image path is unreadable or outside the allowed document folder" };
  }
}

export function readImageMedia(media) {
  return media.bytes ? Buffer.from(media.bytes) : media.embedded ? Buffer.from(media.encoded, "base64") : fs.readFileSync(media.file);
}

function prefix(media) {
  if (media.bytes) return media.bytes.subarray(0, 64);
  if (media.embedded) return Buffer.from(media.encoded.slice(0, 88), "base64");
  const head = Buffer.alloc(64);
  const fd = fs.openSync(media.file, "r");
  try { return head.subarray(0, fs.readSync(fd, head)); }
  finally { fs.closeSync(fd); }
}

// An SVG must not take a raster-only path merely because of a filename or data-URI label.
function rasterSignature(mime, b) {
  switch (mime) {
    case "image/png": return b.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"));
    case "image/jpeg": return b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    case "image/gif": return /^GIF8[79]a$/.test(b.toString("latin1", 0, 6));
    case "image/webp": return b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP";
    case "image/avif": {
      if (b.length < 16 || b.toString("latin1", 4, 8) !== "ftyp") return false;
      const end = Math.min(b.readUInt32BE(), b.length);
      for (let i = 8; i + 4 <= end; i += 4) if (i !== 12 && /^avi[fs]$/.test(b.toString("latin1", i, i + 4))) return true;
      return false;
    }
    default: return false;
  }
}

// Both `assets` and the renderers use this decision; extraction always keeps the original bytes.
export function previewImage(media, includeUri) {
  if (media.status !== "available") return { reason: media.reason };
  if (media.ext === "svg" && media.size > MAX_SVG_BYTES) return { reason: "SVG artwork exceeds the 1 MiB render limit" };
  let bytes;
  try { bytes = media.ext === "svg" || includeUri ? readImageMedia(media) : prefix(media); }
  catch { return { reason: "image bytes could not be read" }; }
  if (bytes.length > MAX_BYTES) return { reason: "image exceeds 8 MB" };
  if (media.ext === "svg") {
    try { bytes = staticSvg(bytes); }
    catch (error) { return { reason: error.message }; }
  } else if (!rasterSignature(media.mime, bytes)) return { reason: "image signature does not match its declared format" };
  return includeUri ? { uri: `data:${media.mime};base64,${bytes.toString("base64")}` } : {};
}

export function resolveFillImage(url, resolve, nodeId, warnings, onDiagnostic) {
  let reason = "image unavailable";
  const uri = resolve?.(url, detail => { reason = detail; });
  if (!uri) reportWarning({ warnings, onDiagnostic }, "image-unavailable",
    `image fill on ${nodeId}: ${reason}; inspect with peen assets`, { nodeId, property: "fill" });
  return uri;
}