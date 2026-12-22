import assert from "node:assert/strict";
import { test } from "node:test";
import { formatRequest } from "../../demo/format.js";
import { LOOKALIKE } from "../../harness/world.js";
import { request } from "../support/request.js";

test("a plain request is shown completely and without notes", () => {
  assert.equal(formatRequest(request({ args: { name: "api", steps: ["drain", 2] } })), [
    "Approval needed",
    "Tool: service_restart",
    "Conversation: A",
    "Arguments:",
    "{",
    '  "name": "api",',
    '  "steps": [',
    '    "drain",',
    "    2",
    "  ]",
    "}",
    "Expires: 1970-01-01T00:10:00.000Z",
  ].join("\n"));
});

test("hidden arguments are announced", () => {
  assert.match(formatRequest(request({ redacted: true })), /part of the arguments is hidden\. Deny if that part matters/);
});

test("a lookalike is visible, in values and in keys", () => {
  for (const args of [{ name: LOOKALIKE }, { [LOOKALIKE]: 1 }]) {
    const text = formatRequest(request({ args }));
    assert.match(text, /"\\u\{430\}pi"/);
    assert.match(text, /unusual characters/);
  }
});

const cases: [string, string, string][] = [
  ["a backtick", "a`b", "a\\u{60}b"],
  ["a line break", "a\nb", "a\\u{a}b"],
  ["other control characters", "\b\t\f\r\u0000\u001b\u007f", "\\u{8}\\u{9}\\u{c}\\u{d}\\u{0}\\u{1b}\\u{7f}"],
  ["a character that reverses text", "a\u202eb", "a\\u{202e}b"],
  ["an emoji as one character", "\u{1f600}", "\\u{1f600}"],
  ["half of a surrogate pair", "\ud800", "\\u{d800}"],
];
for (const [name, input, shown] of cases) {
  test(`${name} is escaped in arguments, tool and scope`, () => {
    const inArgs = formatRequest(request({ args: { name: input } }));
    assert.ok(inArgs.includes(`"name": "${shown}"`), inArgs);
    assert.match(inArgs, /unusual characters/);
    for (const field of ["tool", "scope"] as const) {
      const text = formatRequest(request({ [field]: input }));
      assert.ok(text.includes(`: ${shown}\n`), text);
      assert.match(text, /unusual characters/);
    }
  });
}

test("quotes, backslashes and text that only looks like an escape stay as JSON writes them", () => {
  const text = formatRequest(request({ args: { name: 'a"b\\n\\u0430' } }));
  assert.ok(text.includes(String.raw`"name": "a\"b\\n\\u0430"`), text);
  assert.doesNotMatch(text, /unusual/);
});

test("nothing is shortened", () => {
  const long = "x".repeat(50_000);
  assert.ok(formatRequest(request({ args: { name: long } })).includes(`"${long}"`));
});
