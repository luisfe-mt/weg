// Checks what the installer put on disk: `node scripts/check-bundle.mjs <installed folder> <setup.exe>`.
// North star: no Python, no bundled model or LLM. Also walks dist/, which is inside weg.exe.
import { appendFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import process from "node:process";

// The whole program is one file. Anything else in the folder has to be added here on purpose.
const INSTALLED = new Set(["weg.exe", "uninstall.exe"]);
const FORBIDDEN = [
  [/\.(onnx|gguf|ggml|safetensors|pt|pth|ckpt|tflite|bin)$/i, "a model file"],
  [/(^|\/)python[^/]*(\/|$)|\.(py|pyc|pyd|whl)$/i, "Python"],
  [/llama|ollama|ggml/i, "an LLM runtime"],
];
// A model inside weg.exe would not show in the file list, but it would in the size.
const MAX_SETUP_MB = 15;
const MAX_INSTALLED_MB = 25;
const MB = 1024 * 1024;

/** What is wrong with these files. `installed` and `front` are lists of {name, size}. */
export function problems(installed, front, setupSize) {
  const found = [];
  for (const { name } of [...installed, ...front]) {
    for (const [pattern, what] of FORBIDDEN) if (pattern.test(name)) found.push(`${name} is ${what}`);
  }
  for (const { name } of installed) if (!INSTALLED.has(name)) found.push(`${name} is not an expected installed file`);
  if (!installed.some((file) => file.name === "weg.exe")) found.push("weg.exe is missing");
  const total = installed.reduce((sum, file) => sum + file.size, 0);
  if (total > MAX_INSTALLED_MB * MB) found.push(`the installed app is over ${MAX_INSTALLED_MB} MB`);
  if (setupSize > MAX_SETUP_MB * MB) found.push(`the installer is over ${MAX_SETUP_MB} MB`);
  return found;
}

function walk(folder) {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => {
      const file = path.join(entry.parentPath, entry.name);
      return { name: path.relative(folder, file).replaceAll("\\", "/"), size: statSync(file).size };
    });
}

function main([folder, setup]) {
  if (!folder || !setup) throw new Error("Usage: node scripts/check-bundle.mjs <installed folder> <setup.exe>");
  const installed = walk(folder);
  const setupSize = statSync(setup).size;
  const mb = (size) => `${(size / MB).toFixed(1)} MB`;
  const report = [
    `Installer ${path.basename(setup)}: ${mb(setupSize)}`,
    ...installed.map((file) => `Installed ${file.name}: ${mb(file.size)}`),
  ].join("\n");
  console.log(report);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\`\`\`\n${report}\n\`\`\`\n`);
  const found = problems(installed, walk(path.resolve(import.meta.dirname, "..", "dist")), setupSize);
  if (found.length > 0) throw new Error(found.join("\n"));
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
