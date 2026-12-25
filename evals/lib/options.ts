// The command line of evals/run.ts, and the file a run is written to. Apart from run.ts, which
// calls providers, so that the rules deciding what may admit a model can be tested.
import path from "node:path";

export interface RunOptions {
  roles: string[];
  models?: string[];
  sample?: number;
  learnerAtEnd: boolean;
  inOrder: boolean;
}

/** Throws when an option cannot be honoured: a run nobody asked for would spend the day's tokens. */
export function runOptions(argv: readonly string[], allRoles: readonly string[]): RunOptions {
  const arg = (name: string) => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const roles = arg("role")?.split(",") ?? [...allRoles];
  for (const role of roles) if (!allRoles.includes(role)) throw new Error(`unknown role ${role}`);
  const learnerAtEnd = argv.includes("--learner-at-end");
  if (learnerAtEnd && roles.join() !== "generator") throw new Error("--learner-at-end goes with --role generator only.");
  const sample = arg("sample");
  return {
    roles,
    models: arg("model")?.split(","),
    sample: sample ? Number(sample) : undefined,
    learnerAtEnd,
    inOrder: argv.includes("--in-order"),
  };
}

const slug = (s: string) => s.replace(/[^a-z0-9.]+/gi, "-");

/** Where a run is written. Only what may admit a model lies in results/ itself. */
export function resultsFile(
  results: string,
  run: { role: string; model: string; promptVersion: string; sample?: number; learnerAtEnd: boolean },
): string {
  const { role, model, promptVersion, sample, learnerAtEnd } = run;
  const name = `${role}__${slug(model)}__v${promptVersion}${sample ? `__n${sample}` : ""}${learnerAtEnd ? "__end" : ""}.json`;
  return path.join(results, sample || learnerAtEnd ? "samples" : "", name);
}
