import fs from "node:fs";
import path from "node:path";

export function localAssetPath(directory, relative) {
  const clean = typeof relative === "string" ? relative.replace(/^\.\//, "") : "";
  if (!clean || /[\\:\x00]/.test(clean) || clean.split("/").some((part) => !part || part.startsWith("."))) {
    throw new Error("asset path must stay inside the document folder and cannot use hidden paths");
  }
  const root = path.resolve(directory);
  let current = root;
  for (const part of clean.split("/")) {
    current = path.join(current, part);
    const info = fs.lstatSync(current, { throwIfNoEntry: false });
    if (info?.isSymbolicLink()) throw new Error("asset paths cannot pass through symbolic links");
    if (info && !info.isDirectory() && !info.isFile()) throw new Error("expected a regular asset file");
  }
  return current;
}

export function isSafeFileId(id) {
  return typeof id === "string" && /^[\w-]{1,128}$/.test(id);
}
