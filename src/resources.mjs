// Saved resource addresses, including unresolved variables and disabled layers.
export function resourceReferences(doc) {
  const result = [];
  for (const [alias, source] of Object.entries(doc.imports ?? {})) {
    if (typeof source === "string") result.push({ kind: "library", alias, source });
  }
  function visit(node, nodeId, overridePath) {
    if (!node || typeof node !== "object") return;
    const context = overridePath === undefined ? { nodeId } : { nodeId, overridePath };
    for (const fill of Array.isArray(node.fill) ? node.fill : [node.fill]) {
      if (["image", "shader"].includes(fill?.type) && typeof fill.url === "string") {
        result.push({ kind: fill.type, source: fill.url, ...context });
      }
    }
    const icon = node.icon ?? node.iconFontName;
    const library = node.library ?? node.iconFontFamily;
    if (typeof icon === "string") result.push({ kind: "icon", source: icon, library, ...context });
    if (typeof node.scriptUri === "string") result.push({ kind: "script", source: node.scriptUri, ...context });
    for (const child of Array.isArray(node.children) ? node.children : []) {
      if (!child || typeof child !== "object") continue;
      visit(child, overridePath === undefined ? child.id : nodeId,
        overridePath === undefined ? undefined : `${overridePath}/${child.id}`);
    }
    for (const [path, patch] of Object.entries(node.descendants ?? {})) {
      visit(patch, nodeId, overridePath === undefined ? path : `${overridePath}/${path}`);
    }
  }
  for (const node of doc.children ?? []) visit(node, node.id);
  return result;
}
