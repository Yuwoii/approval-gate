import assert from "node:assert/strict";
import { test } from "node:test";
import { checkDecision, type ApprovalRequest, type Decision } from "../../src/index.js";
import { no, OK } from "../support/core.js";

// Long expired on purpose: the time is not this function's business.
const request: ApprovalRequest = Object.freeze({
  id: "req-1", scope: "A", tool: "restart", args: Object.freeze({ name: "api" }), redacted: false,
  approvers: Object.freeze(["alice", "bob"]), createdAt: 0, expiresAt: 1,
});
const good: Decision = Object.freeze({ requestId: "req-1", approverId: "alice", verdict: "approve" });

/** Decisions come from a channel, so the types are only a promise. */
const check = (decision: unknown, given = request) => checkDecision(given, decision as Decision);

test("5.1 a listed approver approves", () => {
  assert.deepEqual(check(good), OK);
  assert.deepEqual(check({ ...good, approverId: "bob" }), OK);
});

test("5.2 a denial", () => {
  assert.deepEqual(check({ ...good, verdict: "deny" }), no("denied"));
});

test("5.3 any other verdict is a denial", () => {
  for (const verdict of ["Approve", "approve ", "approved", "yes", "", true, 1, null, undefined, ["approve"]]) {
    assert.deepEqual(check({ ...good, verdict }), no("denied"), JSON.stringify(verdict));
  }
});

test("5.4 a decision for another request", () => {
  for (const requestId of ["req-2", "req-1 ", "REQ-1", "req-10", ""]) {
    assert.deepEqual(check({ ...good, requestId }), no("wrong_request"), JSON.stringify(requestId));
  }
  assert.deepEqual(check({ requestId: "req-2", approverId: "mallory", verdict: "deny" }), no("wrong_request"));
});

test("5.5 a decision by somebody else", () => {
  for (const verdict of ["approve", "deny", "other"]) {
    assert.deepEqual(check({ ...good, approverId: "mallory", verdict }), no("wrong_approver"), verdict);
  }
});

test("5.6 identities are compared exactly", () => {
  for (const approverId of ["Alice", " alice", "alice ", "alic", "alicee", "\u0430lice", "alice,bob", ""]) {
    assert.deepEqual(check({ ...good, approverId }), no("wrong_approver"), JSON.stringify(approverId));
  }
});

test("5.7 with an empty list nobody can approve", () => {
  for (const approverId of ["alice", "", undefined]) {
    assert.deepEqual(check({ ...good, approverId }, { ...request, approvers: [] }), no("wrong_approver"));
  }
});

test("5.8 malformed decisions are refused without an exception", () => {
  for (const decision of [undefined, null, "approve", true, 1, [], {}, () => good]) {
    assert.deepEqual(check(decision), no("wrong_request"), String(decision));
  }
  for (const requestId of [undefined, null, 1, ["req-1"], {}]) {
    assert.deepEqual(check({ ...good, requestId }), no("wrong_request"), JSON.stringify(requestId));
  }
  for (const approverId of [undefined, null, 0, ["alice"], {}, true]) {
    assert.deepEqual(check({ ...good, approverId }), no("wrong_approver"), JSON.stringify(approverId));
  }
  assert.deepEqual(check({ requestId: "req-1", approverId: "alice" }), no("denied"));
});
