/** One LanguageTool finding. All strings have already passed sanitizeAiText in the adapter. */
export interface GrammarMatch {
  /** Where it starts in the checked text, in UTF-16 units (as String.slice counts). */
  offset: number;
  length: number;
  message: string;
  replacements: string[];
  ruleId: string;
  /** LanguageTool category id, such as "STYLE" or "TYPOGRAPHY". */
  categoryId: string;
}

export interface GrammarCheck {
  /** Rejects when LanguageTool cannot be reached; an empty list means it found nothing. */
  check(text: string): Promise<GrammarMatch[]>;
}
