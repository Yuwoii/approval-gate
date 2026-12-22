import type { ApprovalRequest } from "../src/index.js";

const SHORT_ESCAPES: Record<string, string> = { b: "8", t: "9", n: "a", f: "c", r: "d" };

/**
 * What the approver sees. Nothing is shortened. Every character outside printable ASCII appears as `\u{…}`, so that a
 * lookalike is noticed. So do backticks, which lets a channel put the text into a code block.
 */
export function formatRequest(request: ApprovalRequest): string {
  const tool = escapeText(request.tool);
  const scope = escapeText(request.scope);
  const args = escapeJson(JSON.stringify(request.args, null, 2));
  const lines = [
    "Approval needed",
    `Tool: ${tool.text}`,
    `Conversation: ${scope.text}`,
    "Arguments:",
    args.text,
    `Expires: ${new Date(request.expiresAt).toISOString()}`,
  ];
  if (request.redacted) lines.push("Note: part of the arguments is hidden. Deny if that part matters.");
  if (tool.unusual || scope.unusual || args.unusual) {
    lines.push("Note: this request contains unusual characters, shown as \\u{...}. Check the names.");
  }
  return lines.join("\n");
}

interface Escaped {
  text: string;
  unusual: boolean;
}

const codePoint = (character: string) => `\\u{${character.codePointAt(0)!.toString(16)}}`;

function escapeText(input: string): Escaped {
  const text = input.replace(/[^\x20-\x7e]|`/gu, codePoint);
  return { text, unusual: text !== input };
}

/** `json` has raw line breaks only from its layout. Those inside strings are escapes, which are rewritten here too. */
function escapeJson(json: string): Escaped {
  const text = json.replace(/\\(?:u([0-9a-f]{4})|(.))|[^\n\x20-\x7e]|`/gu, (match, hex?: string, short?: string) => {
    if (hex) return `\\u{${Number.parseInt(hex, 16).toString(16)}}`;
    if (short) return short in SHORT_ESCAPES ? `\\u{${SHORT_ESCAPES[short]}}` : match; // an escaped " or \ stays
    return codePoint(match);
  });
  return { text, unusual: text !== json };
}
