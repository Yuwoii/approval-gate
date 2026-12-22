import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../../scripts/scrub_check.py", import.meta.url));
const missing = ["git", "python3"].filter((command) => spawnSync(command, ["--version"]).status !== 0);

/** Runs the history scan on a new repository with one empty commit. */
function scanCommit(committer: string, message: string) {
  const cwd = mkdtempSync(join(tmpdir(), "scrub-check-"));
  const env = {
    PATH: process.env.PATH,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Author",
    GIT_AUTHOR_EMAIL: "author@example.com",
    GIT_COMMITTER_NAME: "Committer",
    GIT_COMMITTER_EMAIL: committer,
    SCRUB_PRIVATE_FILE: "/dev/null",
  };
  try {
    execFileSync("git", ["init", "-q"], { cwd, env });
    execFileSync("git", ["commit", "-q", "--allow-empty", "-m", message], { cwd, env });
    return spawnSync("python3", [script, "--history"], { cwd, env, encoding: "utf8" });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

test("the scrub check accepts GitHub's own addresses in the history, and no others", {
  skip: missing.length > 0 && `needs ${missing.join(" and ")}`,
}, () => {
  const github = scanCommit("noreply@github.com", "Bump\n\nSigned-off-by: dependabot[bot] <support@github.com>");
  assert.equal(github.status, 0, github.stdout + github.stderr);

  // Built from parts, so that the scrub check does not report this file.
  for (const address of [["someone", "github.com"], ["xnoreply", "github.com"], ["support", "github.com.invalid"]]) {
    const other = scanCommit(address.join("@"), "Change");
    assert.equal(other.status, 1, other.stdout + other.stderr);
    assert.match(other.stdout, /^git log:2: email$/m);
  }
});
