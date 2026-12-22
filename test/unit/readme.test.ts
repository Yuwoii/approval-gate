import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

// `npm run typecheck` checks readme-example.ts; this keeps the README equal to it.
test("the SDK example in the README is the one that is typechecked", () => {
  const blocks = [...read("../../README.md").matchAll(/^```ts\n(.*?)^```$/gms)].map((match) => match[1]);
  const example = read("./readme-example.ts")
    .replace(/^\/\/ placeholders:start.*^\/\/ placeholders:end\n\n/ms, "")
    .replace('"../../src/index.js"', '"approval-gate"');
  assert.deepEqual(blocks, [example]);
});
