// The role prompts, and the chat messages each role is asked with. The messages must stay exactly
// what evals/roles/<role>.ts sends: the scoreboard only measured that shape. gateway.test.ts runs
// the eval code next to this and compares.
import type { Role, RoleInputs } from "../../ports/ai-gateway";

export interface Message {
  role: "system" | "user" | "assistant";
  content: string;
}

// Bundled into the app by Vite, so nothing is read from disk at run time.
const files = import.meta.glob<string>("../../../prompts/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
});

/** The version in the front matter and the system prompt under it. */
export function loadPrompt(role: Role): { version: string; system: string } {
  const text = files[`../../../prompts/${role}.md`]?.replace(/\r\n/g, "\n");
  const parts = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text ?? "");
  const version = /^version:\s*(\S+)/m.exec(parts?.[1] ?? "")?.[1];
  if (!parts?.[2] || !version) throw new Error(`prompts/${role}.md has no version or no text`);
  return { version, system: parts[2].trim() };
}

// The answer limit each role was measured with.
export const MAX_TOKENS: Record<Role, number> = {
  partner: 1200,
  coach: 1200,
  generator: 3000,
  examiner: 3000,
};

const user = (value: unknown): Message => ({ role: "user", content: JSON.stringify(value) });

// Each object is rebuilt field by field, so that the order of the fields and what is left out do
// not depend on how the caller built its input.
const turns: { [R in Role]: (input: RoleInputs[R]) => Message[] } = {
  partner: ({ card, history }) => [
    {
      role: "user",
      content: `Scenario card: ${JSON.stringify({
        sublevel: card.sublevel,
        register: card.register,
        partnerRole: card.partnerRole,
        learnerRole: card.learnerRole,
        situation: card.situation,
        partnerFacts: card.partnerFacts,
        targetGrammar: card.targetGrammar,
        maxWordsPerTurn: card.maxWordsPerTurn,
        knownWords: card.knownWords,
      })}\nStart the conversation.`,
    },
    ...history.map(
      (turn): Message =>
        turn.speaker === "partner"
          ? { role: "assistant", content: JSON.stringify({ say: turn.text }) }
          : { role: "user", content: turn.text },
    ),
  ],
  // The evals send no sublevel, so neither does the app.
  coach: ({ level, l1, lang, text }) => [user({ level, l1, lang, text })],
  generator: (input) => [
    user({
      sublevel: input.sublevel,
      textType: input.textType,
      theme: input.theme,
      grammar: input.grammar.map(({ id, title }) => ({ id, title })),
      words: input.words,
      allowedWordsAre: input.allowedWordsAre,
      allowedWords: input.allowedWords,
      draft: input.draft,
      replaceWords: input.replaceWords,
      lengthProblem: input.lengthProblem,
    }),
  ],
  examiner: ({ sublevel, skill, task, rubric, response }) => [
    user({
      sublevel,
      skill,
      task: {
        format: task.format,
        instructions: task.instructions,
        wordCount: task.wordCount,
        scenario: task.scenario,
      },
      rubric: {
        bands: rubric.bands,
        criteria: rubric.criteria.map(({ id, weight, descriptors }) => ({ id, weight, descriptors })),
      },
      response,
    }),
  ],
};

export function messagesFor<R extends Role>(role: R, system: string, input: RoleInputs[R]): Message[] {
  return [{ role: "system", content: system }, ...turns[role](input)];
}
