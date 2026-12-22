import { NotImplementedError } from "../errors.js";
import type { AuditLog, AuditSink, Clock, Redactor } from "../types.js";

/**
 * - One `AuditRecord` per `append`, as one line of JSON without a line break, passed to the sink. `seq` starts at 1 and
 *   increases by 1; `at` is the clock's time at `append`.
 * - Lines reach the sink one at a time in `seq` order, even when `append` calls overlap.
 * - Everything in a line has been through the redactor. A value JSON cannot hold does not make `append` fail; the
 *   record says that it was not representable.
 * - `append` settles after the sink has, and rejects if the sink rejects. One failed write does not block later ones.
 */
export function createAuditLog(options: { sink: AuditSink; redactor: Redactor; clock: Clock }): AuditLog {
  throw new NotImplementedError("createAuditLog", 10);
}
