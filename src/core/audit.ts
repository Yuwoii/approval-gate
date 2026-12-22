import type { AuditLog, AuditRecord, AuditSink, Clock, Redactor } from "../types.js";

/**
 * - One `AuditRecord` per `append`, as one line of JSON without a line break, passed to the sink. `seq` starts at 1 and
 *   increases by 1; `at` is the clock's time at `append`.
 * - Control characters and those that change the direction of text are escaped, so that a line looks the same in a
 *   terminal as in a parser.
 * - Lines reach the sink one at a time in `seq` order, even when `append` calls overlap.
 * - Everything in a line has been through the redactor. No secret the redactor knows is in the line, also not in the
 *   form it has after JSON escaping. A value JSON cannot hold does not make `append` fail; a marker string stands in
 *   its place and the rest of the record is complete.
 * - `append` settles after the sink has, and rejects with the sink's error if the sink rejects. One failed write does
 *   not block later ones.
 */
export function createAuditLog(options: { sink: AuditSink; redactor: Redactor; clock: Clock }): AuditLog {
  const { sink, redactor, clock } = options;
  let seq = 0;
  let previous: Promise<void> = Promise.resolve();

  return {
    async append(entry) {
      // The line is finished before the first wait: later changes to the entry must not reach it.
      const record: AuditRecord = { seq: seq + 1, at: clock.now(), ...entry };
      // Redacted before it is JSON: escaping would hide a secret from the redactor, and redacting could break the JSON.
      const line = JSON.stringify(redactor.value(record)).replace(MISLEADING, escaped);
      seq += 1; // not earlier, so that a redactor that throws leaves no gap

      const written = previous.then(() => sink(line));
      previous = written.catch(() => {}); // reported to this caller, and no reason to stop the next one
      await written;
    },
  };
}

/**
 * JSON leaves these as they are, but some programs end a line at U+0085, U+2028 and U+2029, and the control characters
 * from U+007F and those for the direction of text can change what a terminal shows.
 */
const MISLEADING = /[\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/g;
const escaped = (character: string) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`;
