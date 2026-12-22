import { NotImplementedError } from "../errors.js";
import type { AuditLog, AuditSink, Clock, Redactor } from "../types.js";

/**
 * - One `AuditRecord` per `append`, as one line of JSON without a line break, passed to the sink. `seq` starts at 1 and
 *   increases by 1; `at` is the clock's time at `append`.
 * - Lines reach the sink one at a time in `seq` order, even when `append` calls overlap.
 * - Everything in a line has been through the redactor. No secret the redactor knows is in the line, also not in the
 *   form it has after JSON escaping. A value JSON cannot hold does not make `append` fail; a marker string stands in
 *   its place and the rest of the record is complete.
 * - `append` settles after the sink has, and rejects with the sink's error if the sink rejects. One failed write does
 *   not block later ones.
 */
export function createAuditLog(options: { sink: AuditSink; redactor: Redactor; clock: Clock }): AuditLog {
  throw new NotImplementedError("createAuditLog", 10);
}
