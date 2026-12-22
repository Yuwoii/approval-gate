/** For an incomplete gate that you test with the harness; the core here never throws it. It passes through the adapter, so that it is not mistaken for a refusal. */
export class NotImplementedError extends Error {
  /** How many were ever created. The harness uses it to notice such an error when something swallowed it. */
  static thrown = 0;

  constructor(part: string, step: number) {
    super(`incomplete gate: ${part} (step ${step} in section 7 of docs/design.md)`);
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
