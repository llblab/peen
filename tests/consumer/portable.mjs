import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

// Resolve the installed export, then evaluate its real module graph without Node globals or imports.
const entry = new URL(import.meta.resolve("@divlet/peen/core"));
const context = vm.createContext({ structuredClone });
const modules = new Map();
async function load(url) {
  if (!modules.has(url.href)) {
    modules.set(url.href, readFile(url, "utf8").then((source) => new vm.SourceTextModule(source, {
      context, identifier: url.href,
    })));
  }
  return modules.get(url.href);
}
const root = await load(entry);
await root.link((specifier, parent) => {
  assert.match(specifier, /^\.\/[a-z-]+\.mjs$/);
  return load(new URL(specifier, parent.identifier));
});
await root.evaluate();
const { layoutDocument, parseDocument, serializeDocument } = root.namespace;
const doc = parseDocument('{"version":"2.8","children":[{"type":"rectangle","id":"box","width":4,"height":3}]}');
assert.equal(layoutDocument(doc).pages[0].width, 4);
assert.equal(JSON.parse(serializeDocument(doc)).children[0].id, "box");
