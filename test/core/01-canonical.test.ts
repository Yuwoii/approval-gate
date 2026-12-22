import assert from "node:assert/strict";
import { test } from "node:test";
import { CanonicalizationError, canonicalize } from "../../src/index.js";
import { assertThrows } from "../support/core.js";

const same = (a: unknown, b: unknown) => assert.equal(canonicalize(a), canonicalize(b));

function allDifferent(values: unknown[]): void {
  const seen = new Map<string, number>();
  values.forEach((value, index) => {
    const text = canonicalize(value);
    assert.equal(typeof text, "string");
    assert.equal(seen.get(text), undefined, `values ${seen.get(text)} and ${index} collide: ${JSON.stringify(text)}`);
    seen.set(text, index);
  });
}

const refused = (value: unknown, label: string) =>
  assertThrows(() => canonicalize(value), CanonicalizationError, label);

test("1.1 primitives differ from each other", () => {
  allDifferent([null, true, false, 0, 1, -1, 1.5, 1e21, 1e-7, "", "0", "1", "1.5", "null", "true", "false", " "]);
  same("api", "api");
  same(1, 1.0);
});

test("1.2 key order does not matter", () => {
  same({ name: "api", replicas: 3 }, { replicas: 3, name: "api" });
  same({ B: 1, a: 2, "": 3, "\u00e4": 4 }, { "\u00e4": 4, "": 3, a: 2, B: 1 });
  same({ a: 1 }, Object.assign(Object.create(null), { a: 1 }));
  allDifferent([{ a: 1, b: 2 }, { a: 2, b: 1 }, { a: 1 }, { b: 1 }, { A: 1 }]);
});

test("1.3 key order does not matter when nested", () => {
  same({ x: { a: 1, b: { c: 2, d: 3 } }, y: 0 }, { y: 0, x: { b: { d: 3, c: 2 }, a: 1 } });
  same([{ a: 1, b: [{ c: 2, d: 3 }] }], [{ b: [{ d: 3, c: 2 }], a: 1 }]);
  allDifferent([{ x: { a: 1 }, b: 2 }, { x: { a: 1, b: 2 } }]);
});

test("1.4 array order matters", () => {
  allDifferent([["drain", "stop"], ["stop", "drain"], ["drain"], ["drain", "stop", "stop"]]);
  allDifferent([{ steps: [1, 2] }, { steps: [2, 1] }]);
});

test("1.5 an undefined property equals an absent one, null does not", () => {
  same({ a: 1 }, { a: 1, b: undefined });
  same({}, { b: undefined });
  same([{ a: { c: 1 } }], [{ a: { b: undefined, c: 1 } }]);
  allDifferent([{ a: 1 }, { a: 1, b: null }]);
  allDifferent([{}, { b: null }]);
});

test("1.6 zero and minus zero are the same", () => {
  same(0, -0);
  same({ a: [-0] }, { a: [0] });
});

test("1.7 content never imitates structure", () => {
  const pairs: [unknown, unknown][] = [
    [[], {}],
    [[], ""],
    [{}, ""],
    [[], [""]],
    [[], [[]]],
    [["a", "b"], ["a,b"]],
    [["a", "b"], ['a","b']],
    [["a"], '["a"]'],
    [{ a: 1 }, '{"a":1}'],
    [["a"], { 0: "a" }],
    [[1, 2], [12]],
    [[1, 2], ["1,2"]],
    [[[1], 2], [1, [2]]],
    [{ a: "1", b: "2" }, { a: '1","b":"2' }],
    [{ a: 1, b: 2 }, { 'a":1,"b': 2 }],
    [{ a: { b: 1 } }, { "a.b": 1 }],
    [{ a: ":b" }, { "a:": "b" }],
    [{ a: "b" }, { "a:b": "" }],
    [{ "": "a" }, { a: "" }],
    [['a"'], ["a\\\""]],
    [["\\"], ["\\\\"]],
    [["\\", "b"], ['\\","b']],
    [["\n"], ["\\n"]],
    [["\u0000"], ["\\u0000"]],
    [["a", "b"], ["a\u0000b"]],
    [["a", "b"], ["a\nb"]],
    [{ a: 1 }, [["a", 1]]],
  ];
  for (const pair of pairs) allDifferent(pair);
});

test("1.8 strings that look alike stay different", () => {
  const forms = [
    "api", "\u0430pi", "API", " api", "api ", "api\u200b", "\uff41pi", // Cyrillic, zero-width space, full width
    "\u00e9", "e\u0301", "\ufb01", "fi", // composed and decomposed, ligature
    "\ud800", "\ud801", "\udc00", "\ufffd", "\\ud800", // lone surrogates
  ];
  allDifferent(forms);
  allDifferent(forms.map((form) => ({ [form]: 1 })));
});

test("1.9 an own __proto__ key counts", () => {
  const plain = JSON.parse('{"a":1}');
  const one = JSON.parse('{"a":1,"__proto__":1}');
  const two = JSON.parse('{"a":1,"__proto__":2}');
  const nested = JSON.parse('{"a":1,"__proto__":{"b":1}}');
  allDifferent([plain, one, two, nested]);
  allDifferent([[plain], [one], [nested]]);
  same(one, JSON.parse('{"__proto__":1,"a":1}'));
});

test("1.10 everything else is refused", () => {
  class Service { name = "api"; }
  const withProperty = (target: object, key: PropertyKey, descriptor: PropertyDescriptor) =>
    Object.defineProperty(target, key, descriptor);

  const unsupported: Record<string, unknown> = {
    NaN: NaN,
    Infinity: Infinity,
    "-Infinity": -Infinity,
    bigint: 1n,
    symbol: Symbol("a"),
    function: () => 1,
    "undefined in an array": [undefined],
    "sparse array": new Array(1),
    "sparse array with a later element": Object.assign([], { 1: "a" }),
    "array with an extra property": Object.assign([1], { extra: 1 }),
    "array with a symbol key": Object.assign([1], { [Symbol("a")]: 1 }),
    "array with an accessor element": withProperty([], 0, { get: () => 1, enumerable: true, configurable: true }),
    "accessor property": { get name() { return "api"; } },
    "setter without getter": { set name(_: string) {} },
    "non-enumerable property": withProperty({}, "name", { value: "api" }),
    "symbol key": { [Symbol("a")]: 1 },
    "non-enumerable symbol key": withProperty({}, Symbol("a"), { value: 1 }),
    Date: new Date(0),
    Map: new Map(),
    Set: new Set(),
    RegExp: /a/,
    "boxed string": new String("api"),
    "typed array": new Uint8Array(1),
    Error: new Error("a"),
    "class instance": new Service(),
    "object with another prototype": Object.create({ name: "api" }),
  };
  refused(undefined, "undefined");
  for (const [label, value] of Object.entries(unsupported)) {
    refused(value, label);
    refused({ a: value }, `${label}, in an object`);
    refused([value], `${label}, in an array`);
  }
});

test("1.11 cycles and very deep nesting", () => {
  const object: Record<string, unknown> = { a: 1 };
  object.self = object;
  refused(object, "object cycle");
  const array: unknown[] = [];
  array.push({ array });
  refused(array, "cycle through an array");

  // The same object twice is not a cycle.
  const shared = { b: 1 };
  same([shared, { x: shared }], [{ b: 1 }, { x: { b: 1 } }]);

  const nest = (levels: number, inner: unknown, wrap: (value: unknown) => unknown) => {
    for (let i = 0; i < levels; i++) inner = wrap(inner);
    return inner;
  };
  for (const wrap of [(value: unknown) => [value], (value: unknown) => ({ a: value })]) {
    assert.ok(canonicalize(nest(100, 1, wrap)) !== canonicalize(nest(100, 2, wrap)), "100 levels");
    // Both a correct string and a CanonicalizationError are fine, nothing else is.
    const deep = [1, 2].map((inner) => {
      try {
        return canonicalize(nest(100_000, inner, wrap));
      } catch (error) {
        if (!(error instanceof CanonicalizationError)) throw error;
        return undefined;
      }
    });
    assert.ok(deep[0] === undefined || deep[0] !== deep[1], "100 000 levels, different values collide");
  }
});

test("1.12 the input is left alone and its code is not run", () => {
  const input = { b: [{ d: 1, c: undefined }], a: "x" };
  const inner = input.b[0]!;
  Object.freeze(input.b);
  Object.freeze(inner);
  Object.freeze(input);
  canonicalize(input);
  assert.deepEqual(Object.keys(input), ["b", "a"]);
  assert.deepEqual(Object.keys(inner), ["d", "c"]);
  const thawed = { b: [2, 1], a: "x" };
  canonicalize(thawed);
  assert.equal(JSON.stringify(thawed), '{"b":[2,1],"a":"x"}');

  let calls = 0;
  const count = () => { calls += 1; return "called"; };
  class WithToJson { toJSON() { return count(); } }
  refused({ toJSON: count }, "own toJSON function");
  refused(new WithToJson(), "inherited toJSON");
  refused(Object.assign(new Date(0), { toJSON: count }), "Date with toJSON");
  refused({ get a() { return count(); } }, "getter");
  refused(Object.defineProperty([], 0, { get: count, enumerable: true }), "getter in an array");
  assert.equal(calls, 0, "code of the input was called");
  allDifferent([{ toJSON: "a" }, { toJSON: "b" }, {}]);
});

test("1.13 keys need their quotes, and an array subclass is refused", () => {
  allDifferent([{ a: 1, b: 2 }, { "a:1,b": 2 }]);
  allDifferent([[{ name: "api", "x:1,y": 2 }], [{ name: "api", x: 1, y: 2 }]]);
  class Steps extends Array<string> {}
  refused(Steps.from(["drain"]), "array subclass");
});
