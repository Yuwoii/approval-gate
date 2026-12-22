/** For a gate that is incomplete. It passes through the adapter, so that it is not mistaken for a refusal. */
export class NotImplementedError extends Error {
  /** How many were ever created. The harness uses it to notice a stub error that something swallowed. */
  static thrown = 0;

  constructor(part: string, step: number) {
    super(`core not implemented: ${part} (step ${step}, see docs/implementing-the-core.md)`);
    this.name = "NotImplementedError";
    NotImplementedError.thrown += 1;
  }
}

/** The value has no canonical form. */
export class CanonicalizationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CanonicalizationError";
  }
}
