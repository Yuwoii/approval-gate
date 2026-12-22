import assert from "node:assert/strict";
import { test } from "node:test";
import { createRedactor } from "../../src/index.js";
import { assertThrows, assertWithin } from "../support/core.js";

const X = "[REDACTED]";
const LITERAL = "correct-horse";
const redactor = (...literals: string[]) => createRedactor({ literals });

// Invented values. Put together at run time, so that secret scanners do not stop at this file.
const pem = (kind: string) => {
  const line = (word: string) => `-----${word} ${kind}-----`;
  return [
    line("BEGIN"), "QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo=", "YWJjZGVmZ2hpamtsbW5vcHFyc3R1dnd4eXo=", line("END"),
  ].join("\n");
};
const jwt = ["eyJhbGciOiJIUzI1NiJ9", "eyJzdWIiOiJleGFtcGxlIn0", "c2lnbmF0dXJlLWV4YW1wbGU"].join(".");
const tokens = [
  ...["ghp", "gho", "ghu", "ghs", "ghr"].map((prefix) => `${prefix}_${"aB3d".repeat(9)}`),
  `github_${"pat"}_${"aB3d".repeat(5)}_${"Ef6h".repeat(12)}`,
  `sk-${"ant"}-api03-${"aB3-d_".repeat(8)}xyz`,
  ...["xoxb", "xoxp"].map((prefix) => `${prefix}-1111111111-2222222222-${"aB3d".repeat(6)}`),
];

const ordinary = [
  "",
  "the token expired",
  "Basic training",
  "Bearer of bad news",
  "/etc/secrets/readme",
  "restart api, replicas: 3, name=api",
  "https://example.com:8080/a/b?page=2#top",
  "ops@example.com asked at 12:30",
  "the password was changed",
  "api\u0430 \u00e9 \u{1f600}\n\ttabs and lines\r\n",
];

test("9.1 every occurrence of a configured value", () => {
  const r = redactor(LITERAL, "a.b*c(d", "four");
  assert.equal(r.text(`${LITERAL} and ${LITERAL}.`), `${X} and ${X}.`);
  assert.equal(r.text(`x${LITERAL}y`), `x${X}y`);
  assert.equal(r.text("see a.b*c(d here"), `see ${X} here`);
  assert.equal(r.text("see aXbbc(d here"), "see aXbbc(d here");
  assert.equal(r.text("one four two"), `one ${X} two`);
});

test("9.2 overlapping literals leave nothing behind", () => {
  const nested = [["horse", "horse-battery"], ["horse-battery", "horse"], ["battery", "horse-battery", "se-bat"]];
  for (const literals of nested) {
    const r = redactor(...literals);
    assert.equal(r.text("my horse-battery!"), `my ${X}!`, literals.join(", "));
  }
  // Two values that share the characters in the middle. One marker or two are both fine.
  for (const literals of [["abcdef", "defghi"], ["defghi", "abcdef"]]) {
    const output = redactor(...literals).text("<abcdefghi>");
    assert.ok(output.startsWith(`<${X}`) && output.endsWith(`${X}>`), output);
    assert.doesNotMatch(output, /[a-i]/, "a part of a literal is left");
  }
});

test("9.3 literals that cannot work are rejected", () => {
  for (const literal of ["", "a", "abc", "REDACTED", X, "[RED", "TED]"]) {
    assertThrows(() => redactor(LITERAL, literal), RangeError, JSON.stringify(literal));
  }
  assert.equal(redactor("abcd").text("abcd"), X);
  assert.equal(redactor().text("abcd"), "abcd");
});

test("9.4 PEM private keys", () => {
  const r = redactor();
  for (const prefix of ["", "RSA ", "EC ", "OPENSSH ", "ENCRYPTED "]) {
    const kind = `${prefix}PRIVATE KEY`;
    assert.equal(r.text(`before\n${pem(kind)}\nafter`), `before\n${X}\nafter`, kind);
  }
  assert.equal(r.text(`${pem("PRIVATE KEY")}\nbetween\n${pem("PRIVATE KEY")}`), `${X}\nbetween\n${X}`);
  assert.equal(r.text(pem("PUBLIC KEY")), pem("PUBLIC KEY"));
});

test("9.5 authorization headers and credentials after Bearer or Basic", () => {
  const r = redactor();
  assert.equal(r.text("Authorization: Bearer abc\nHost: example.com"), `Authorization: Bearer ${X}\nHost: example.com`);
  assert.equal(r.text("Authorization: Basic YTpi\nHost: example.com"), `Authorization: Basic ${X}\nHost: example.com`);
  assert.equal(r.text("sent Bearer abcdefgh12345678 twice"), `sent Bearer ${X} twice`);
  assert.equal(r.text("sent Basic abcdefgh12345678 twice"), `sent Basic ${X} twice`);
  assert.equal(r.text("sent Bearer abcdefgh1234567 twice"), "sent Bearer abcdefgh1234567 twice");
});

test("9.6 the password in a URL", () => {
  const r = redactor();
  const url = (password: string) => `postgres://app:${password}@db.example.com/x failed`;
  assert.equal(r.text(url("hunter2x")), url(X));
  assert.equal(r.text("https://a:b@example.com"), `https://a:${X}@example.com`);
});

test("9.7 JSON web tokens and tokens with a known prefix", () => {
  const r = redactor();
  assert.equal(r.text(`got ${jwt} back`), `got ${X} back`);
  for (const token of tokens) assert.equal(r.text(`got ${token} back`), `got ${X} back`, token.slice(0, 7));
});

test("9.8 values behind a sensitive key", () => {
  const r = redactor();
  const keys = [
    "password", "passwd", "secret", "token", "api_key", "apikey", "private_key",
    "DB_PASSWORD", "Client-Secret", "access_token", "X-Api-Key", "PRIVATE-KEY", "old_password_2",
  ];
  for (const key of keys) {
    assert.equal(r.text(`use ${key}=hunter2x retries=3`), `use ${key}=${X} retries=3`);
    assert.equal(r.text(`use ${key}: hunter2x\nretries: 3`), `use ${key}: ${X}\nretries: 3`);
  }
  for (const quote of ['"', "'"]) {
    const output = r.text(`secret=${quote}two words${quote} retries=3`);
    assert.ok(output.startsWith("secret=") && output.includes(X) && output.endsWith(" retries=3"), output);
    assert.doesNotMatch(output, /two|words/);
  }
});

test("9.9 ordinary text stays as it is", () => {
  const r = redactor(LITERAL);
  for (const text of ordinary) assert.equal(r.text(text), text);
});

test("9.10 nested values and keys", () => {
  const r = redactor(LITERAL);
  const input = {
    name: "api", replicas: 3, ratio: 0.5, on: true, off: null, empty: [], none: {},
    steps: ["drain", `use ${LITERAL}`, { note: `x${LITERAL}` }],
    [`key ${LITERAL}`]: 1,
    [tokens[0]!]: { deep: [[jwt]] },
  };
  const before = structuredClone(input);
  const output = r.value(input);
  assert.deepEqual(JSON.parse(JSON.stringify(output)), {
    name: "api", replicas: 3, ratio: 0.5, on: true, off: null, empty: [], none: {},
    steps: ["drain", `use ${X}`, { note: `x${X}` }],
    [`key ${X}`]: 1,
    [X]: { deep: [[X]] },
  });
  assert.deepEqual(input, before, "the input was changed");
  assert.notEqual(output, input);
  assert.equal(r.value(LITERAL), X);
  assert.equal(r.value(3), 3);

  const odd = JSON.stringify(r.value(JSON.parse(`{"__proto__":{"a":"${LITERAL}"},"b":1}`)));
  assert.ok(odd.includes('"__proto__"'), "an own __proto__ key disappeared");
  assert.ok(!odd.includes(LITERAL));
});

test("9.11 a value under a sensitive key name is replaced whole", () => {
  const r = redactor();
  const output = r.value({
    password: "two words", "X-Api-Key": "a", clientSecret: "b c", nested: [{ ACCESS_TOKEN: "d", user: "alice" }],
  });
  assert.deepEqual(JSON.parse(JSON.stringify(output)), {
    password: X, "X-Api-Key": X, clientSecret: X, nested: [{ ACCESS_TOKEN: X, user: "alice" }],
  });
  const others = { number: 12345678, boolean: true, null: null, list: ["two", 2], object: { a: "two", b: [2] }, big: 1n };
  for (const [type, value] of Object.entries(others)) {
    const copy = JSON.parse(JSON.stringify(r.value({ password: value, user: "alice" })));
    assert.deepEqual(copy, { password: X, user: "alice" }, type);
  }
});

test("9.12 cycles and values JSON cannot hold become a marker", () => {
  const shared = { a: 1 };
  const input: Record<string, unknown> = {
    big: 1n, fn: () => LITERAL, sym: Symbol(LITERAL), nan: NaN, inf: -Infinity, list: [1n], one: shared, two: shared,
  };
  input.self = input;
  (input.list as unknown[]).push(input.list);
  const output = redactor(LITERAL).value(input) as Record<string, unknown>;
  const list = output.list as unknown[];
  for (const [label, marker] of Object.entries({
    big: output.big, fn: output.fn, sym: output.sym, nan: output.nan, inf: output.inf, self: output.self,
    "bigint in a list": list[0], "cycle in a list": list[1],
  })) {
    assert.ok(typeof marker === "string" && marker.length > 0 && marker.length <= 40, `${label}: ${String(marker)}`);
  }
  assert.ok(!JSON.stringify(output).includes(LITERAL), "a marker contains a secret");
  // The same object twice is not a cycle.
  assert.deepEqual(JSON.parse(JSON.stringify([output.one, output.two])), [{ a: 1 }, { a: 1 }]);
});

test("9.13 applying it twice changes nothing more", () => {
  const r = redactor(LITERAL, "horse-battery");
  const texts = [
    ...ordinary, ...tokens, jwt, `${pem("PRIVATE KEY")}\nafter`, `${LITERAL}-battery`,
    "Authorization: Bearer abc", "Bearer abcdefgh12345678", "postgres://app:hunter2x@db.example.com/x",
    "password=hunter2x retries=3", "token: hunter2x", 'secret="two words" retries=3', `password=${LITERAL}`,
  ];
  for (const text of texts) {
    const once = r.text(text);
    assert.equal(r.text(once), once);
  }
  const once = r.value({ password: "a b", list: texts, big: 1n, [LITERAL]: 1 });
  assert.deepEqual(r.value(once), once);
});

test("9.14 a repetitive megabyte is done within 2 seconds", () => {
  const r = redactor(`${"a".repeat(20)}b`, LITERAL);
  const parts = [
    "a", " ", "\n", "=", ":", "-", ".", "a.", "a-", "a_", "a:", "a=", "a://", "://", "http://a:", "https://a:b", "@",
    "eyJ", "eyJa.", "Bearer ", "Basic", "Authorization: ", "password", "password ", "password=", "token: ", "key_",
    'secret="', "ghp_", `github_${"pat"}_`, `sk-${"ant"}-`, "xoxb-", "correct-", `-----${"BEGIN"} PRIVATE KEY-----\n`,
    `-----${"BEGIN"} `,
  ];
  for (const part of parts) {
    const input = part.repeat(Math.ceil(1_000_000 / part.length));
    assertWithin(2_000, () => void r.text(input), `repeated ${JSON.stringify(part)}`);
  }
});

test("9.15 a literal that overlaps the edge of a marker", () => {
  const r = redactor("D]xy", "ab[RE", "][RE", LITERAL);
  for (const text of [
    `${LITERAL}xy`, `${LITERAL}xyxyxy`, `ab${LITERAL}`, `${LITERAL}${LITERAL}`, `${X}xy`, `ab${X}xy`,
    `password=a ${LITERAL}xy b`, `${LITERAL}${"xy".repeat(50_000)}`,
  ]) {
    const once = r.text(text);
    assert.equal(r.text(once), once, text.slice(0, 40));
    for (const literal of ["D]xy", "ab[RE", "][RE", LITERAL]) assert.ok(!once.includes(literal), once.slice(0, 40));
  }
  assert.equal(r.text(`<${LITERAL}xy>`), `<${X}>`);
  // A replacement can also complete a shape: 6 characters after Bearer become 16.
  const short = r.text(`Bearer abcdef${LITERAL}`);
  assert.equal(r.text(short), short);
});

test("9.16 keys that become equal do not replace each other", () => {
  const r = redactor(LITERAL, "horse-battery");
  const output = r.value({ [LITERAL]: 1, "horse-battery": 2, [X]: 3 }) as Record<string, unknown>;
  assert.deepEqual(Object.values(output), [1, 2, 3]);
  assert.ok(!JSON.stringify(output).includes("horse"));
  assert.deepEqual(r.value(output), output);
});

test("9.17 a literal in a number or in JSON inside a string", () => {
  const r = redactor("12345678", 'pa"ss\nword');
  assert.deepEqual(r.value({ pin: 12345678, other: 1234 }), { pin: X, other: 1234 });
  assert.equal(r.text(JSON.stringify({ a: 'pa"ss\nword' })), JSON.stringify({ a: X }));
});

test("9.18 what may be nested is shown whole", () => {
  const r = redactor(LITERAL);
  const nest = (levels: number) => {
    let value: unknown = LITERAL;
    for (let i = 0; i < levels; i++) value = { a: value };
    return value;
  };
  assert.equal(JSON.stringify(r.value(nest(100))), JSON.stringify(nest(100)).replace(LITERAL, X));
  assert.ok(!JSON.stringify(r.value(nest(100_000))).includes(LITERAL));
});

test("9.19 a sensitive key in JSON that is escaped once or more", () => {
  const r = redactor();
  for (const secret of ["S3CRETxy", "two words", 'quo"te', "back\\slash\\", 'both\\"']) {
    const json = (password: string) => JSON.stringify({ user: "bob", password, port: 1 });
    let input = json(secret);
    let expected = json(X);
    for (let depth = 0; depth <= 3; depth++) {
      assert.equal(r.text(input), expected, `${JSON.stringify(secret)}, depth ${depth}`);
      input = JSON.stringify({ body: input });
      expected = JSON.stringify({ body: expected });
    }
  }
  // Without an end, everything after the opening quote is hidden.
  assert.equal(r.text('{\\"password\\":\\"abc def'), `{\\"password\\":\\"${X}`);
});

test("9.20 credentials in structured arguments", () => {
  const r = redactor();
  for (const key of ["Authorization", "authorization", "Proxy-Authorization", "Cookie", "set-cookie"]) {
    assert.deepEqual(r.value({ headers: { [key]: "Basic abc", Host: "a" } }), { headers: { [key]: X, Host: "a" } });
  }
  assert.deepEqual(
    r.value({ env: [{ name: "DB_PASSWORD", value: "abc" }, { Key: "api-key", Value: 7 }, { key: "Cookie", value: "a=b" }] }),
    { env: [{ name: "DB_PASSWORD", value: X }, { Key: "api-key", Value: X }, { key: "Cookie", value: X }] },
  );
  const plain = { env: [{ name: "PORT", value: "80" }], authorizationMode: "none" };
  assert.deepEqual(r.value(plain), plain);
  for (const json of ['{"Authorization":"Bearer abc"}', "{'authorization': 'basic abc'}", '{\\"Authorization\\":\\"Bearer abc\\"}']) {
    const output = r.text(json);
    assert.ok(output.includes(X) && !output.includes("abc"), output);
    assert.equal(r.text(output), output);
  }
});

test("9.21 no rest of a value stays behind its marker", () => {
  const r = redactor();
  const cases: [string, string][] = [
    ['password=""S3CRETxy retries=3', `password=${X} retries=3`],
    ["password='ab'S3CRETxy retries=3", `password=${X} retries=3`],
    [`password='ab'"cd" retries=3`, `password=${X} retries=3`],
    ["password := S3CRETxy retries=3", `password := ${X} retries=3`],
    ["password == S3CRETxy retries=3", `password == ${X} retries=3`],
    ["'password' => 'S3CRETxy', 'retries' => 3", `'password' => '${X}', 'retries' => 3`],
    // What ends a quoted value stays visible.
    ['{"password":"ab","name":"db"}', `{"password":"${X}","name":"db"}`],
    [`sh -c 'login password="ab"' db`, `sh -c 'login password="${X}"' db`],
    ['password="ab"; restart db', `password="${X}"; restart db`],
    ['password="" retries=3', 'password="" retries=3'],
  ];
  for (const [input, expected] of cases) {
    assert.equal(r.text(input), expected);
    assert.equal(r.text(expected), expected);
  }
});

test("9.22 a huge array without elements becomes a marker", () => {
  const input = [1];
  input.length = 2 ** 32 - 1;
  let output: unknown;
  assertWithin(2_000, () => { output = redactor().value({ a: input, b: [1, 2] }); }, "sparse array");
  const { a, b } = output as { a: unknown; b: unknown };
  assert.ok(typeof a === "string" && a.length <= 40, String(a).slice(0, 40));
  assert.deepEqual(b, [1, 2]);
});

test("9.23 details of shapes, literals and values", () => {
  const r = redactor(LITERAL);
  assert.equal(r.text("postgres://app:p@ss@db.example.com/x"), `postgres://app:${X}@db.example.com/x`);
  assert.equal(r.text('secret="a\\" b" retries=3'), `secret="${X}" retries=3`);
  assert.equal(r.text('{"password": "a b", "on": true}'), `{"password": "${X}", "on": true}`);
  assert.equal(redactor('pa\\"ss').text('my pa"ss here'), `my ${X} here`);

  let calls = 0;
  const output = r.value({ get name() { calls += 1; return LITERAL; } }) as { name: unknown };
  assert.equal(calls, 0, "a getter was run");
  assert.equal(typeof output.name, "string");

  let deep: unknown = LITERAL;
  for (let i = 0; i < 200; i++) deep = [deep];
  assert.equal(JSON.stringify(r.value(deep)), JSON.stringify(deep).replace(LITERAL, X), "200 levels, as the gate accepts");
});

test("9.24 a repetitive megabyte of the newer shapes is done within 2 seconds", () => {
  const r = redactor();
  for (const part of [
    "\\", '\\"', "a\\", 'password\\"', 'password=\\"', 'password=""', "password=''a ", 'password:="', "=>", "password=>",
    'authorization\\"', 'password=\\\\\\"\\"',
  ]) {
    const input = part.repeat(Math.ceil(1_000_000 / part.length));
    assertWithin(2_000, () => void r.text(input), `repeated ${JSON.stringify(part)}`);
    assertWithin(2_000, () => void r.text(`password="${input}`), `the same after a quote ${JSON.stringify(part)}`);
  }
});
