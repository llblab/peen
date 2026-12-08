// Platform-neutral PEN document and layout API.
export {
  createDocument, parseDocument, documentData, serializeDocument,
  lookup, resolvePath, expandNode, resolveRefTarget, variableValue, resolveVariables,
  insertNode, updateNode, replaceNode, copyNode, moveNode, deleteNode, setVariables,
} from "./doc.mjs";
export { resolveOccurrences, layoutDocument, layoutTree, layoutFor, layoutEntries, findLayoutNode } from "./layout.mjs";
export { attachLibrary } from "./libraries.mjs";
export { resourceReferences } from "./resources.mjs";
export { getStyle, listStyles } from "./styles.mjs";
export { PenError } from "./diagnostics.mjs";
export { polygonPath } from "./polygon.mjs";
