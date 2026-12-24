// @vitest-environment node
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const list = JSON.parse(readFileSync("data/word-pairs/pairs.json", "utf8"));
const ids = ({ a, b }: { a: string; b: string }) => [a, b].sort().join(" + ");

const folders: string[] = [];

/** What `npm run validate` prints for this list. Throws if the script fails. */
function validate(data: unknown): string {
  const folder = mkdtempSync(path.join(tmpdir(), "weg-pairs-"));
  folders.push(folder);
  try {
    const file = path.join(folder, "pairs.json");
    writeFileSync(file, JSON.stringify(data));
    return execFileSync(process.execPath, ["scripts/validate-content.mjs", file], { encoding: "utf8", stdio: "pipe" });
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

describe("npm run validate and the word pairs", () => {
  it("is the script under test", () => {
    expect(JSON.parse(readFileSync("package.json", "utf8")).scripts.validate).toContain("validate-content.mjs");
  });

  it("reports nothing for the list as it is", () => {
    const output = validate(list);
    expect(output).not.toContain("not judged");
    expect(output).not.toContain("other translations");
    expect(folders.filter((folder) => existsSync(folder))).toEqual([]);
  }, 30_000);

  it("fails on a card id that is not in curriculum/", () => {
    const [first, ...rest] = list.pairs;
    expect(() => validate({ ...list, pairs: [{ ...first, a: "v-gibt-es-nicht" }, ...rest] })).toThrow(
      "v-gibt-es-nicht is not in curriculum",
    );
  }, 30_000);

  it.each(["pairs", "notAccepted"])(
    "reports a pair in %s again when it was judged with other translations",
    (part) => {
      const [first, ...rest] = list[part];
      const output = validate({ ...list, [part]: [{ ...first, judged: "0000000000" }, ...rest] });
      expect(output).toContain("1 word pair(s) judged with other translations");
      expect(output).toContain(ids(first));
    },
    30_000,
  );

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
