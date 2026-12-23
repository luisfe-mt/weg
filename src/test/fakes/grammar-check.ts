import type { GrammarCheck, GrammarMatch } from "../../ports/grammar-check";

/** Returns the same matches for every text; give an Error to fake LanguageTool being unreachable. */
export function createFakeGrammarCheck(result: GrammarMatch[] | Error = []): GrammarCheck {
  return {
    check: async () => {
      if (result instanceof Error) throw result;
      return structuredClone(result);
    },
  };
}
