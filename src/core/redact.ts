import type { Redactor } from "../types.js";
import { MAX_DEPTH } from "./canonical.js";

/**
 * Replaces secrets with `[REDACTED]`.
 *
 * - Literals: every occurrence of a configured value, also when one literal contains another or two occurrences
 *   overlap. No part of any of them remains. Construction throws `RangeError` for a literal shorter than 4 characters
 *   or contained in `[REDACTED]`.
 * - Shapes: PEM private keys (whole block); the value after `Authorization: Bearer` or `Authorization: Basic` (any
 *   case, also with quotation marks as in JSON), and after `Bearer` or `Basic` anywhere if it is 16 or more characters
 *   without a space; the password in `scheme://user:pass@host`; JWTs; tokens starting `ghp_`, `gho_`, `ghu_`, `ghs_`,
 *   `ghr_`, `github_pat_`, `sk-ant-`, `xoxb-`, `xoxp-`; the value in `key=value` and `key: value` when the key contains
 *   `password`, `passwd`, `secret`, `token`, `api_key`, `apikey` or `private_key` (any case, `-` for `_`). `:=`, `==`
 *   and `=>` count as separators too.
 * - Only the secret is replaced; the key, the scheme and the text around it stay. After a header or a key, a value ends
 *   at the next whitespace or, if it starts with a quotation mark, at the closing one. Those marks stay. In JSON inside a
 *   string the marks are escaped, once or more often; that makes no difference. If text follows the closing mark
 *   directly, as in `"ab"cd`, everything up to the next whitespace is replaced, marks included.
 * - Ordinary text stays as it is: "the token expired", "Basic training" and `/etc/secrets/readme` are unchanged.
 * - `value` covers nested objects and arrays, including keys. Keys that would become equal are numbered, so that no
 *   member disappears. Numbers count as text when a literal is looked for. An own key named `__proto__` is kept like
 *   any other. A value under a sensitive key name is replaced whole, whatever its type. Here `authorization`,
 *   `proxy-authorization`, `cookie` and `set-cookie` are sensitive too, and a member `value` is if a member `name` or
 *   `key` beside it holds a sensitive name. A sparse array becomes a marker. Elsewhere, cycles and values JSON cannot
 *   hold, `NaN` included, become a marker string of 1 to 40 characters instead of an exception. The marker repeats
 *   nothing from the value.
 * - Applying it twice gives the same result as once, also with a literal that overlaps the edge of `[REDACTED]`: it is
 *   hidden together with that marker. Text built so that every replacement completes another secret may become one
 *   marker as a whole. Each 1 MB input in the tests finishes within 2 seconds.
 */
export function createRedactor(options: { literals: readonly string[] }): Redactor {
  const literals = options.literals.flatMap((literal, index) => {
    // The message must not repeat the value.
    if (!canHide(literal)) throw new RangeError(`literal ${index} is too short or part of ${MARK}`);
    return withJsonForms(literal);
  });

  function text(input: string): string {
    let current = input;
    for (let pass = 0; pass < MAX_PASSES; pass++) {
      const next = replaceSpans(current, literals);
      if (next === current) return current;
      current = next;
    }
    return MARK;
  }

  function value(input: unknown, ancestors: readonly object[]): unknown {
    if (typeof input === "string") return text(input);
    if (input === null || typeof input === "boolean" || (typeof input === "number" && Number.isFinite(input))) {
      const written = String(input); // a literal can consist of digits
      return text(written) === written ? input : MARK;
    }
    if (typeof input !== "object") return text("[unsupported]");
    if (ancestors.includes(input)) return text("[cycle]");
    if (ancestors.length >= DEPTH) return text("[too deep]");
    const inside = [...ancestors, input];

    if (Array.isArray(input)) {
      // Only what is there is counted: walking a huge length would block the process.
      if (Object.keys(input).length < input.length) return text("[sparse array]");
      const items: unknown[] = [];
      for (let i = 0; i < input.length; i++) items.push(value(dataProperty(input, i), inside));
      return items;
    }
    const prototype = Object.getPrototypeOf(input);
    if (prototype !== Object.prototype && prototype !== null) return text("[unsupported]");

    const namesSecret = Object.keys(input).some((key) => {
      const member = /^(?:name|key)$/i.test(key) ? dataProperty(input, key) : undefined;
      return typeof member === "string" && isSensitive(member);
    });
    const output = new Map<string, unknown>();
    let copies = 1;
    for (const key of Object.keys(input)) {
      let name = text(key);
      // Two secret keys look the same now. Without a number, one member would silently replace the other.
      while (output.has(name)) {
        name = `${MARK} (${++copies})`;
        if (text(name) !== name) throw new Error("a literal prevents numbering of redacted keys");
      }
      const member = dataProperty(input, key);
      if (isSensitive(key) || (namesSecret && /^value$/i.test(key))) output.set(name, MARK);
      else output.set(name, member === undefined ? undefined : value(member, inside)); // JSON leaves it out as well
    }
    return Object.fromEntries(output); // keeps an own `__proto__`, unlike assignment
  }

  return { text, value: (input) => value(input, []) };
}

const MARK = "[REDACTED]";

/** Everything the gate accepts is shown whole, also one level further down in an audit record. */
const DEPTH = MAX_DEPTH + 1;

/**
 * A replacement can complete another secret together with the text next to it, so passes repeat until nothing changes.
 * Ordinary input needs two. Input built to need more is replaced as a whole: that is safe, and it bounds the time.
 */
const MAX_PASSES = 6;

const SENSITIVE = /password|passwd|secret|token|api[_-]?key|private[_-]?key/i;

/** Names of a member whose value is a credential. In running text these words are too common. */
const isSensitive = (name: string) =>
  SENSITIVE.test(name) || /^(?:(?:proxy-)?authorization|(?:set-)?cookie)$/i.test(name);

type Span = [start: number, end: number];

const canHide = (literal: string) => literal.length >= 4 && !MARK.includes(literal);

/** JSON inside a string holds a secret in escaped form, and a secret can be configured in that form. */
function withJsonForms(literal: string): string[] {
  const forms = new Set([literal, JSON.stringify(literal).slice(1, -1)]);
  try {
    const plain: unknown = JSON.parse(`"${literal}"`);
    if (typeof plain === "string" && canHide(plain)) forms.add(plain);
  } catch {
    // not an escaped form
  }
  return [...forms];
}

/** Finds all secrets first and cuts afterwards, so that overlapping ones cannot protect parts of each other. */
function replaceSpans(text: string, literals: readonly string[]): string {
  // Marks count as spans too: a literal that overlaps the edge of one is merged with it.
  const spans = [
    ...[MARK, ...literals].flatMap((literal) => literalSpans(text, literal)),
    ...pemSpans(text), ...headerSpans(text), ...keySpans(text), ...shapeSpans(text),
  ].sort((a, b) => a[0] - b[0]);

  let output = "";
  let done = 0;
  for (let i = 0; i < spans.length;) {
    const start = spans[i]![0];
    let end = spans[i]![1];
    for (i++; i < spans.length && spans[i]![0] < end; i++) end = Math.max(end, spans[i]![1]);
    output += text.slice(done, start) + MARK;
    done = end;
  }
  return output + text.slice(done);
}

// Every search below takes time linear in the length of the text. An attacker chooses the text, so no pattern may scan
// the same stretch again from each position: it either starts only where a word starts, or continues behind its match.

function literalSpans(text: string, literal: string): Span[] {
  const spans: Span[] = [];
  for (let at = text.indexOf(literal); at >= 0; at = text.indexOf(literal, at + 1)) {
    const last = spans.at(-1);
    if (last && at < last[1]) last[1] = at + literal.length;
    else spans.push([at, at + literal.length]);
  }
  return spans;
}

/** A key without its end line may have been cut off, so everything after the first line is hidden. */
function pemSpans(text: string): Span[] {
  const begin = /-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY-----/g;
  const end = /-----END [A-Z0-9 ]{0,40}PRIVATE KEY-----/g;
  const spans: Span[] = [];
  for (let match = begin.exec(text); match; match = begin.exec(text)) {
    end.lastIndex = begin.lastIndex;
    const stop = end.exec(text) ? end.lastIndex : text.length;
    spans.push([match.index, stop]);
    begin.lastIndex = stop;
  }
  return spans;
}

function headerSpans(text: string): Span[] {
  return [
    ...valueSpans(text, /authorization\\*["']?[ \t]*[=:][ \t]*\\*["']?(?:bearer|basic)[ \t]+/gi),
    ...valueSpans(text, /(?:Bearer|Basic)[ \t]+(?=\S{16})/g),
  ];
}

/** The quotation mark after the key is there for JSON inside a string, the backslashes for JSON that is escaped. */
function keySpans(text: string): Span[] {
  const prefix = /(?<![\w-])([\w-]+)\\*["']?[ \t]*(?::=|==|=>|[=:])[ \t]*/g;
  return valueSpans(text, prefix, (match) => SENSITIVE.test(match[1]!));
}

/** The values that follow a match of `prefix`. */
function valueSpans(text: string, prefix: RegExp, counts: (match: RegExpExecArray) => boolean = () => true): Span[] {
  const spans: Span[] = [];
  for (let match = prefix.exec(text); match; match = prefix.exec(text)) {
    if (!counts(match)) continue;
    const span = valueAt(text, prefix.lastIndex);
    if (span[0] < span[1]) spans.push(span);
    prefix.lastIndex = span[1];
  }
  return spans;
}

/**
 * Up to the next whitespace, or what is between quotation marks. The marks stay: they show where the value ended. If the
 * value goes on behind the closing one, as a shell allows, everything goes, so that no marker stands next to a rest.
 */
function valueAt(text: string, start: number): Span {
  const opening = /(\\*)["']/y;
  opening.lastIndex = start;
  const match = opening.exec(text);
  if (!match) return [start, nextSpace(text, start)];

  const first = opening.lastIndex;
  const quote = text[first - 1];
  // Each level of JSON escaping turns n backslashes before a mark into 2n + 1, and a backslash of the value into two.
  // So the closing mark has as many as the opening one, plus a multiple of twice the next higher number.
  const escapes = match[1]!.length;
  let backslashes = 0;
  for (let i = first; i < text.length; i++) {
    if (text[i] === "\\") {
      backslashes += 1;
      continue;
    }
    if (text[i] === quote && backslashes % (2 * (escapes + 1)) === escapes) {
      VALUE_IS_OVER.lastIndex = i + 1;
      return VALUE_IS_OVER.test(text) ? [first, i - escapes] : [start, nextSpace(text, i)];
    }
    backslashes = 0;
  }
  return [first, text.length];
}

/** What may follow a closing mark: a separator, an escaped line break or mark, or the mark of a text around it all. */
const VALUE_IS_OVER = /["']?(?:[\s,;)}\]&|<>]|\\+["'nrt]|$)/y;

function nextSpace(text: string, start: number): number {
  const space = /\s/g;
  space.lastIndex = start;
  return space.exec(text)?.index ?? text.length;
}

/** Secrets that are recognised by their own shape. The group is the part to hide. */
const SHAPES = [
  /((?:gh[pousr]_|github_pat_|sk-ant-|xox[bp]-)[\w-]+)/dg,
  // The lookahead makes sure that two more parts follow before the search for "eyJ" starts.
  /(?<![\w-])(?=[\w-]+\.[\w-]+\.)[\w-]*?(eyJ[\w-]*\.[\w-]+\.[\w-]*)/dg,
  // Up to the last "@" before the path: a password may contain that character.
  /:\/\/[^\s:/?#]*:([^\s/?#]+)@/dg,
];

function shapeSpans(text: string): Span[] {
  return SHAPES.flatMap((shape) => Array.from(text.matchAll(shape), (match) => match.indices![1]!));
}

/** Reads through the descriptor, so that no getter runs. Its place is taken by a value that becomes a marker. */
function dataProperty(target: object, key: string | number): unknown {
  const property = Object.getOwnPropertyDescriptor(target, key);
  return property && !("value" in property) ? Symbol("computed") : property?.value;
}
