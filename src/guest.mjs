// The guest receives data and named design operations, never Node objects or functions.
import { getQuickJS, shouldInterruptAfterDeadline } from "quickjs-emscripten";

const MAX_MESSAGE = 4 * 1024 * 1024;
const MAX_CALLS = 4000;
const MAX_DEPTH = 48;

function decode(text) {
  if (text.length > MAX_MESSAGE) throw new Error("JavaScript bridge message too large");
  const value = JSON.parse(text);
  function visit(x, depth) {
    if (!x || typeof x !== "object") return;
    if (depth > MAX_DEPTH) throw new Error("JavaScript bridge data is too deeply nested");
    for (const [key, entry] of Object.entries(x)) {
      if (key === "__proto__") throw new Error("unsupported object key: __proto__");
      visit(entry, depth + 1);
    }
  }
  visit(value, 0);
  return value;
}

function encode(value) {
  const text = JSON.stringify(value);
  if (text.length > MAX_MESSAGE) throw new Error("JavaScript bridge reply too large");
  return text;
}

export async function runGuest(source, { api, globals = {}, timeout }) {
  if (source.length > MAX_MESSAGE) throw new Error("JavaScript source too large");
  const engine = await getQuickJS();
  const runtime = engine.newRuntime();
  runtime.setMemoryLimit(32 * 1024 * 1024);
  runtime.setMaxStackSize(512 * 1024);
  runtime.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + timeout));
  const vm = runtime.newContext();
  let calls = 0;
  let nesting = 0;
  const funcs = Object.keys(api).filter((key) => typeof api[key] === "function");
  try {
    const bridge = vm.newFunction("bridge", (nameHandle, payloadHandle, visitor) => {
      if (++nesting > 16) { nesting--; return vm.newString('{"error":"too many nested design calls"}'); }
      try {
        if (++calls > MAX_CALLS) throw new Error("too many design calls in one snippet");
        const name = vm.getString(nameHandle);
        if (!funcs.includes(name)) throw new Error("unknown design operation");
        const args = decode(vm.getString(payloadHandle));
        if (!Array.isArray(args)) throw new Error("expected design arguments");
        if (name === "Get" && visitor && vm.typeof(visitor) === "function") {
          args.push((node, ctx) => {
            const input = vm.newString(encode({ node, ctx }));
            try {
              const handle = vm.unwrapResult(vm.callFunction(visitor, vm.undefined, input));
              try {
                const result = decode(vm.getString(handle));
                if (result.skip) ctx.skipChildren();
                return result.value;
              } finally { handle.dispose(); }
            } finally { input.dispose(); }
          });
        }
        return vm.newString(encode({ value: api[name](...args) }));
      } catch (error) {
        return vm.newString(encode({ error: String(error?.message ?? error).slice(0, 4096) }));
      } finally { nesting--; }
    });
    vm.setProp(vm.global, "__bridge", bridge);
    bridge.dispose();
    const init = `(() => {
      const bridge = globalThis.__bridge;
      delete globalThis.__bridge;
      const { stringify, parse } = JSON;
      const { keys, hasOwn } = Object;
      Object.assign(globalThis, parse(${JSON.stringify(encode(globals))}));
      const invoke = (name, args, visit) => {
        const reply = parse(bridge(name, stringify(args), visit));
        if (reply.error) throw new Error(reply.error);
        return reply.value;
      };
      for (const name of ${JSON.stringify(funcs)}) {
        globalThis[name] = (...args) => invoke(name, args);
      }
      globalThis.document = "document";
      globalThis.Get = (...args) => {
        const visit = args.find(x => typeof x === 'function');
        return invoke('Get', args.filter(x => typeof x !== 'function'), visit && (payload => {
          const { node, ctx } = parse(payload);
          let skip = false;
          ctx.node = node;
          ctx.skipChildren = () => { skip = true; };
          const value = visit(node, ctx);
          return stringify({ value, skip });
        }));
      };
      globalThis.console = Object.fromEntries(['log','info','warn','error'].map(key => [key, globalThis.Print]));
      const fixed = new Set([...keys(globalThis).filter(key => !hasOwn(parse(${JSON.stringify(encode(globals))}), key)), ...${JSON.stringify(funcs)}, 'console', 'document']);
      const has = fixed.has.bind(fixed);
      return () => stringify(Object.fromEntries(keys(globalThis).filter(key => !has(key) && key !== '__proto__').map(key => [key, globalThis[key]])));
    })()`;
    const collect = vm.unwrapResult(vm.evalCode(init, "peen-init.js"));
    try {
      vm.unwrapResult(vm.evalCode(source, "execute.js", { type: "global" })).dispose();
      const saved = vm.unwrapResult(vm.callFunction(collect, vm.undefined));
      try { return decode(vm.getString(saved)); }
      finally { saved.dispose(); }
    } finally { collect.dispose(); }
  } finally {
    try { vm.dispose(); }
    finally { runtime.dispose(); }
  }
}
