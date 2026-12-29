// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { problems } from "./check-bundle.mjs";

const MB = 1024 * 1024;
const file = (name: string, size = MB) => ({ name, size });
const app = [file("weg.exe"), file("uninstall.exe")];

describe("the installer check", () => {
  it("passes the program and its uninstaller", () => {
    expect(problems(app, [file("assets/index.js")], 5 * MB)).toEqual([]);
  });

  it("finds a model, Python or an LLM, in the folder or in the front end", () => {
    for (const name of ["models/voice.onnx", "x.gguf", "python312.dll", "python/lib.zip", "tool.py", "llama.dll"]) {
      expect(problems([...app, file(name)], [], MB), name).not.toEqual([]);
      expect(problems(app, [file(name)], MB), name).not.toEqual([]);
    }
  });

  it("refuses an unexpected file and a missing program", () => {
    expect(problems([...app, file("extra.dll")], [], MB)).toEqual(["extra.dll is not an expected installed file"]);
    expect(problems([file("uninstall.exe")], [], MB)).toEqual(["weg.exe is missing"]);
  });

  it("refuses a size that could hide a model", () => {
    expect(problems([file("weg.exe", 26 * MB)], [], MB)).toEqual(["the installed app is over 25 MB"]);
    expect(problems(app, [], 16 * MB)).toEqual(["the installer is over 15 MB"]);
  });
});

describe("the Windows installer", () => {
  it("installs for one user, without admin", () => {
    const config = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8"));
    expect(config.bundle.windows.nsis.installMode).toBe("currentUser");
    expect(config.bundle.windows.nsis.compression).toBe("zlib");
  });
});
