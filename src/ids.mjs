// Id generation and id-index maintenance.
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

export function randomId(len = 5) {
  let out = "";
  for (let i = 0; i < len; i++) out += ALPHABET[(Math.random() * ALPHABET.length) | 0];
  return out;
}

export function uniqueId(doc, taken) {
  for (let attempt = 0; attempt < 200; attempt++) {
    const id = randomId(attempt > 20 ? 7 : 5);
    if (taken?.has(id)) continue;
    if (!doc || !findNode(doc, id)) return id;
  }
  return randomId(12);
}

export function walk(node, visit, ctx) {
  if (!node || typeof node !== "object") return;
  if (visit(node, ctx) === false) return;
  const children = node.children;
  if (!Array.isArray(children)) return;
  for (let i = 0; i < children.length; i++) {
    walk(children[i], visit, ctx ? { ...ctx, parent: node, index: i } : undefined);
  }
}

/** Find a node by id anywhere in the document tree (structural children only). */
export function findNode(doc, id, visit) {
  let found = null;
  const stack = [doc];
  while (stack.length) {
    const cur = stack.pop();
    if (!cur || typeof cur !== "object") continue;
    if (cur !== doc && cur.id === id) return cur;
    const children = cur.children;
    if (Array.isArray(children)) {
      visit?.(children.length);
      for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
    }
  }
  return found;
}

/** Find a node together with its structural parent. */
export function findParent(doc, id) {
  const stack = [{ node: doc, parent: null, index: -1 }];
  while (stack.length) {
    const cur = stack.pop();
    if (!cur.node || typeof cur.node !== "object") continue;
    if (cur.node !== doc && cur.node.id === id) return cur;
    const children = cur.node.children;
    if (Array.isArray(children)) {
      for (let i = children.length - 1; i >= 0; i--) {
        stack.push({ node: children[i], parent: cur.node, index: i });
      }
    }
  }
  return null;
}
