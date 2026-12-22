import { randomUUID } from "node:crypto";
import type { Clock, IdSource } from "./types.js";

/** Wall-clock time and Node timers. Like `setTimeout`, a delay above 2^31-1 ms (about 24 days) fires at once. */
export const systemClock: Clock = {
  now: () => Date.now(),
  setTimer(ms, fire) {
    const timer = setTimeout(fire, ms);
    return () => clearTimeout(timer);
  },
};

export const randomId: IdSource = () => randomUUID();
