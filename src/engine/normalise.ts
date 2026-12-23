/**
 * Removes the differences in a typed answer that say nothing about the learner's German.
 * Both the answer and the expected answer go through this before they are compared.
 * Capitals and other punctuation stay: the caller decides what they are worth.
 */
export function normaliseAnswer(text: string): string {
  return (
    text
      .normalize("NFC")
      .replace(/\s+/g, " ")
      // German and curly quotes, plus the accent keys people type for an apostrophe.
      .replace(/[\u2018\u2019\u201a\u201b\u2039\u203a\u00b4`]/g, "'")
      .replace(/[\u201c\u201d\u201e\u201f\u00ab\u00bb]/g, '"')
      .trim()
      // One final full stop is optional; an ellipsis is left alone.
      .replace(/(?<!\.)\.$/, "")
      .trim()
  );
}
