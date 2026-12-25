// Runs the role prompts in prompts/ against gold/ on the models in evals/models.json and writes
// evals/scoreboard.md. See evals/README.md.
//
//   node evals/run.ts                                   every role on every model (full run)
//   node evals/run.ts --role coach --model openai/gpt-oss-20b
//   node evals/run.ts --role partner,generator,coach,examiner --in-order   the nightly run: roles in priority order
//   node evals/run.ts --role coach --sample 40          quick sample: shown on the scoreboard as a sample, never admits a model
//   node evals/run.ts --role generator --learner-at-end  the learner who has finished the sublevel; information, never admits
//
// The key comes from GROQ_API_KEY (environment or the git-ignored .env). It is never printed or written.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { RateLimitedClient, type ModelConfig } from "./lib/client.ts";
import { loadPrompt, loadSpecs, root } from "./lib/data.ts";
import { resultsFile, runOptions, type RunOptions } from "./lib/options.ts";
import { runCoach } from "./roles/coach.ts";
import { runExaminer } from "./roles/examiner.ts";
import { runGenerator } from "./roles/generator.ts";
import { runPartner } from "./roles/partner.ts";
import type { RoleContext, RoleResult } from "./roles/types.ts";
import { writeScoreboard, type Summary } from "./scoreboard.ts";

const ROLES: Record<string, (ctx: RoleContext) => Promise<RoleResult>> = {
  coach: runCoach,
  generator: runGenerator,
  examiner: runExaminer,
  partner: runPartner,
};

const envFile = path.join(root, ".env");
if (!process.env.GROQ_API_KEY && existsSync(envFile)) process.loadEnvFile(envFile);
const apiKey = process.env.GROQ_API_KEY;
if (!apiKey) {
  console.error("GROQ_API_KEY is not set (environment or .env).");
  process.exit(1);
}

const config = JSON.parse(readFileSync(path.join(root, "evals", "models.json"), "utf8")) as { models: ModelConfig[] };
let options: RunOptions;
try {
  options = runOptions(process.argv, Object.keys(ROLES));
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
const { roles: wantRoles, models: wantModels, sample: sampleSize, learnerAtEnd, inOrder } = options;
const models = config.models.filter((m) => !wantModels || wantModels.includes(m.id));
if (!models.length) throw new Error(`no model matches ${wantModels?.join(",")}`);

const specs = loadSpecs();
const today = new Date().toISOString().slice(0, 10);

// Models run in parallel (their limits are separate); roles on one model share its rate-limited queue.
// With --in-order, a model's roles run one after another in the order of --role, so the daily token cap
// is spent on the first roles first; once the cap is reached, the model's remaining roles are skipped.
const runs = models.map(async (model) => {
  const client = new RateLimitedClient(model, apiKey, path.join(root, "evals", ".cache"));
  const runRole = async (role: string): Promise<"done" | "capped" | "failed"> => {
    const prompt = loadPrompt(role);
    const log = (line: string) => console.log(`[${model.id}] ${line}`);
    const started = Date.now();
    try {
      const result = await ROLES[role]!({ client, prompt, specs, sample: sampleSize, learnerAtEnd, log });
      const summary: Summary = {
        role,
        model: model.id,
        promptVersion: prompt.version,
        date: today,
        sample: sampleSize ?? null,
        learnerAtEnd: result.learnerAtEnd,
        metric: result.metric,
        score: result.score,
        bar: result.bar,
        pass: result.pass,
        limits: result.limits ?? [],
        items: result.items,
        invalid: result.invalid,
        extra: result.extra,
        failures: result.failures,
      };
      const file = resultsFile(path.join(root, "evals", "results"), {
        role,
        model: model.id,
        promptVersion: prompt.version,
        sample: sampleSize,
        learnerAtEnd,
      });
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify({ ...summary, records: result.records }, null, 2) + "\n");
      log(`${role}: ${result.metric} ${(result.score * 100).toFixed(1)}% (bar ${(result.bar * 100).toFixed(0)}%) ${result.pass ? "PASS" : "FAIL"} · ${result.items} items, ${result.invalid} invalid · ${Math.round((Date.now() - started) / 1000)} s · ${client.requests} calls, ${client.tokens} tokens, ${client.cached} from cache (model total)`);
      for (const [k, v] of Object.entries(result.extra)) log(`  ${k}: ${v}`);
      for (const f of result.failures.slice(0, 5)) log(`  ✗ ${f}`);
      return "done";
    } catch (e) {
      // A run that stops part-way is not scored: a partial score would be a number nobody measured.
      const message = (e as Error).message;
      log(`${role}: stopped, not recorded: ${message.slice(0, 160)}. Run the same command again after the cap resets: finished calls are cached in evals/.cache/.`);
      return message.startsWith("daily limit") ? "capped" : "failed";
    }
  };
  if (!inOrder) {
    await Promise.all(wantRoles.map(runRole));
    return;
  }
  for (const [i, role] of wantRoles.entries()) {
    if ((await runRole(role)) === "capped") {
      const rest = wantRoles.slice(i + 1);
      if (rest.length) console.log(`[${model.id}] daily cap reached; skipped until the next run: ${rest.join(", ")}`);
      return;
    }
  }
});
await Promise.all(runs);

writeScoreboard();
console.log("Wrote evals/scoreboard.md");
