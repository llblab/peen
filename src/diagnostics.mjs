export class PenError extends Error {
  constructor(code, message, context = {}) {
    super(message, context.cause === undefined ? undefined : { cause: context.cause });
    this.name = "PenError";
    this.code = code;
    if (context.nodeId !== undefined) this.nodeId = context.nodeId;
  }
}

export function reportWarning({ warnings, onDiagnostic }, code, message, details = {}) {
  warnings?.add(message);
  onDiagnostic?.({ ...details, severity: "warning", code, message });
}
