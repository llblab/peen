import { parseDocument } from "./doc.mjs";
import { PenError } from "./diagnostics.mjs";

export function checkLibraryAlias(id) {
  if (typeof id !== "string" || !/^[\w.-]{1,128}$/.test(id) || id === "__proto__") {
    throw new PenError("invalid-library-alias", "invalid library alias");
  }
}

// Mount library data for resolution without changing the saved import declarations.
export function attachLibrary(doc, id, input) {
  checkLibraryAlias(id);
  const libDoc = parseDocument(input);
  const all = new Map();
  const walk = (node) => {
    all.set(node.id, node);
    for (const child of node.children ?? []) walk(child);
  };
  for (const page of libDoc.children) for (const node of page.children) walk(node);
  const namespace = (node) => {
    if (typeof node === "string" && node.startsWith("$") && Object.hasOwn(libDoc.variables ?? {}, node.slice(1))) return `$${id}:${node.slice(1)}`;
    if (Array.isArray(node)) return node.map(namespace);
    if (!node || typeof node !== "object") return node;
    return Object.fromEntries(Object.entries(node).map(([key, value]) => [key,
      key === "ref" && typeof value === "string" && all.has(value) ? `${id}:${value}` : namespace(value)]));
  };
  const components = [...all.values()].filter((node) => node.reusable || node.type === "variants");
  const nodes = Object.fromEntries(components.map((node) => [`${id}:${node.id}`, namespace(node)]));
  const variables = Object.fromEntries(Object.entries(libDoc.variables ?? {}).map(([name, value]) => [`${id}:${name}`, namespace(value)]));
  doc.__libraries ??= { nodes: {}, variables: {} };
  for (const [table, entries] of [[doc.__libraries.nodes, nodes], [doc.__libraries.variables, variables]]) {
    for (const key of Object.keys(table)) if (key.startsWith(`${id}:`)) delete table[key];
    Object.assign(table, entries);
  }
  return { id, nodes: Object.keys(nodes), variables: Object.keys(variables) };
}
