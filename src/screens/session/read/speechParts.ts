// The Windows voice refuses a text of more than 2,000 characters (src-tauri/src/tts.rs), and a
// long C1 text is longer. It is read in parts that end with a sentence.
const MAX_CHARS = 2000;

export function speechParts(text: string): string[] {
  if (text.length <= MAX_CHARS) return [text];
  const parts: string[] = [];
  for (const sentence of text.split(/(?<=[.!?…])\s+|\n+/u)) {
    // A sentence longer than the limit is cut between words.
    const pieces = sentence.match(new RegExp(`.{1,${MAX_CHARS}}(?=\\s|$)|.{1,${MAX_CHARS}}`, "gsu")) ?? [];
    for (const piece of pieces.map((p) => p.trim()).filter(Boolean)) {
      const last = parts.at(-1);
      if (last !== undefined && last.length + piece.length < MAX_CHARS) parts[parts.length - 1] = `${last} ${piece}`;
      else parts.push(piece);
    }
  }
  return parts;
}
