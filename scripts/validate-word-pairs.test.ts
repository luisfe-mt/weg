// @vitest-environment node
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const list = JSON.parse(readFileSync("data/word-pairs/pairs.json", "utf8"));
const ids = ({ a, b }: { a: string; b: string }) => [a, b].sort().join(" + ");

/** What `npm run validate` prints for this list. Throws if the script fails. */
function validate(data: unknown): string {
  const file = path.join(mkdtempSync(path.join(tmpdir(), "weg-pairs-")), "pairs.json");
  writeFileSync(file, JSON.stringify(data));
  return execFileSync(process.execPath, ["scripts/validate-content.mjs", file], { encoding: "utf8" });
}

describe("npm run validate and the word pairs", () => {
  it("is the script under test", () => {
    expect(JSON.parse(readFileSync("package.json", "utf8")).scripts.validate).toContain("validate-content.mjs");
  });

  it("reports nothing for the list as it is", () => {
    expect(validate(list)).not.toContain("not judged");
  }, 30_000);

  it.each(["pairs", "notAccepted"])(
    "reports a candidate that is missing from %s, without failing",
    (part) => {
      const [dropped, ...rest] = list[part];
      const output = validate({ ...list, [part]: rest });
      expect(output).toContain("1 word pair(s) not judged yet");
      expect(output).toContain(ids(dropped));
    },
    30_000,
  );
});
