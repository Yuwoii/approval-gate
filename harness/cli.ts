import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderDetails, renderSummary, replaceResults } from "./report.js";
import { runAll, type Row } from "./run.js";
import { scenarios } from "./scenarios.js";

export interface ReportFiles {
  readme: string;
  results: string;
}

/** Brings the files up to date and returns those that were not. With `check`, only looks. */
export function updateReport(rows: readonly Row[], files: ReportFiles, check: boolean): string[] {
  const wanted: [string, string][] = [
    [files.results, renderDetails(rows, scenarios)],
    [files.readme, replaceResults(readFileSync(files.readme, "utf8"), renderSummary(rows, scenarios))],
  ];
  const outdated = wanted.filter(([path, text]) => readIfPresent(path) !== text);
  if (!check) for (const [path, text] of outdated) writeFileSync(path, text);
  return outdated.map(([path]) => path);
}

function readIfPresent(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

async function main(args: string[]): Promise<number> {
  if (args.some((arg) => arg !== "--check")) {
    console.error("usage: npm run eval [-- --check]");
    return 2;
  }
  const check = args.includes("--check");
  const inRepo = (path: string) => fileURLToPath(new URL(`../${path}`, import.meta.url));
  const rows = await runAll();
  console.log(renderSummary(rows, scenarios));
  const outdated = updateReport(rows, { readme: inRepo("README.md"), results: inRepo("docs/results.md") }, check);
  if (!check || outdated.length === 0) return 0;
  console.error(`\nOut of date, run \`npm run eval\`:\n${outdated.join("\n")}`);
  return 1;
}

const script = process.argv[1];
if (script && realpathSync(script) === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
