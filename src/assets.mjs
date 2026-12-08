import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { layoutEntries } from "./layout.mjs";
import { readImageMedia, previewImage } from "./media.mjs";
import { resolveIcon, standaloneIcon } from "./icons.mjs";

const MAX_EXPORT_BYTES = 64 * 1024 * 1024;

function short(value) { return String(value ?? "").slice(0, 180); }

function iconEntry(node) {
  const icon = resolveIcon(node);
  const source = icon ? `${icon.library}/${icon.name}` : `${short(node.library) || "unknown"}/${short(node.icon) || "unknown"}`;
  return { source, name: source.replace("/", "-"), ext: "svg", mime: "image/svg+xml",
    status: icon ? "available" : "unsupported", reason: icon ? undefined : "icon or library not supported",
    read: icon ? () => Buffer.from(standaloneIcon(icon)) : undefined, renderable: Boolean(icon) };
}

function imageEntry(session, url, address) {
  const media = session.imageMedia(url);
  const { reason } = previewImage(media, false);
  const isURL = /^[a-z][a-z\d+.-]*:/i.test(url);
  const source = url.startsWith("data:") ? "embedded image" : isURL ? "external image URL" : short(address) || "empty image URL";
  return { source, name: media.file ? path.basename(media.file, path.extname(media.file)) : "image",
    ext: media.ext, mime: media.mime, size: media.size, status: media.status, reason: media.reason,
    renderable: !reason, renderReason: media.status === "available" ? reason : undefined,
    read: media.status === "available" ? () => readImageMedia(media) : undefined };
}

export function assetInventory(session, id) {
  const roots = id ? [session.targets([id])[0]].map(({ node, page }) => [node ?? page.root, id])
    : session.pages().map(({ root }) => [root, root.node.id]);
  const records = new Map();
  const icons = new Map();
  function add(kind, identity, use, entry) {
    const index = `${kind}\0${identity}`;
    let record = records.get(index);
    if (!record) {
      const key = createHash("sha256").update(index).digest("hex").slice(0, 16);
      record = { key, kind, ...entry(), usedBy: [], uses: 0 };
      records.set(index, record);
    }
    if (record.usedBy.length < 8 && !record.usedBy.includes(use)) record.usedBy.push(use);
    record.uses++;
  }
  for (const [root, targetId] of roots) {
    const instance = targetId.includes("/") ? targetId.slice(0, targetId.lastIndexOf("/")) : null;
    for (const [use, { node }] of layoutEntries(root, instance)) {
      if (node.type === "icon") {
        const signature = JSON.stringify([node.library, node.icon]);
        if (!icons.has(signature)) icons.set(signature, iconEntry(node));
        const entry = icons.get(signature);
        add("icon", entry.source, use, () => entry);
      }
      for (const fill of Array.isArray(node.fill) ? node.fill : [node.fill]) {
        if (fill?.type !== "image" || fill.enabled === false) continue;
        const url = typeof fill.url === "string" ? fill.url : "";
        const address = url.replace(/^\.\//, "");
        add("image", address, use, () => imageEntry(session, url, address));
      }
    }
  }
  return [...records.values()];
}

export function describeAsset({ read, name, ext, ...info }) {
  return info;
}

export function exportAssets(records, directory) {
  const total = records.reduce((sum, asset) => sum + (asset.size ?? 1024), 0);
  if (total > MAX_EXPORT_BYTES) throw new Error("selected assets exceed 64 MB; use a smaller --limit or select one with --key");
  const batch = records.filter((asset) => asset.read).map((asset) => {
    const safeName = asset.name.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 64) || asset.kind;
    return { asset, file: path.join(directory, `${safeName}-${asset.key}.${asset.ext}`), data: asset.read() };
  });
  if (!batch.length) return [];
  if (batch.reduce((sum, asset) => sum + asset.data.length, 0) > MAX_EXPORT_BYTES) throw new Error("selected assets exceed 64 MB");
  fs.mkdirSync(path.dirname(directory), { recursive: true });
  fs.mkdirSync(directory);
  for (const { file, data } of batch) fs.writeFileSync(file, data, { flag: "wx" });
  return batch.map(({ asset, file }) => ({ key: asset.key, output: file }));
}