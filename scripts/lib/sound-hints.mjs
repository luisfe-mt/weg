// What the sound-hint schema cannot say: unique ids and patterns, and example words that are
// taught in A1 or A2 and really contain the letters the hint is about.

/** Whether the word has the pattern in the hint's position (see schemas/sound-hint.schema.json). */
export function hasPattern(word, pattern, position) {
  const w = word.toLowerCase();
  if (position === "start") return w.startsWith(pattern);
  if (position === "end") return w.endsWith(pattern);
  if (position !== "beforeVowel") return w.includes(pattern);
  for (let i = w.indexOf(pattern); i >= 0; i = w.indexOf(pattern, i + 1)) {
    const before = w[i - 1] ?? "";
    const after = w[i + pattern.length] ?? "";
    if (after && "aeiouäöüy".includes(after) && "aeiouäöüylmnr".includes(before)) return true;
  }
  return false;
}

/** `cards` are vocabulary items of any sublevel. */
export function soundHintProblems({ hints }, cards) {
  const words = new Set(
    [...cards].filter((c) => /^A[12]\./.test(c.sublevel)).flatMap((c) => [c.lemma, c.plural]).filter(Boolean),
  );
  const problems = [];
  const ids = new Set();
  const owners = new Map();
  for (const h of hints) {
    if (ids.has(h.id)) problems.push(`duplicate id ${h.id}`);
    ids.add(h.id);
    for (const p of h.patterns) {
      const key = `${p} ${h.position}`;
      if (owners.has(key)) problems.push(`${h.id}: pattern ${p} is also in ${owners.get(key)}`);
      owners.set(key, h.id);
    }
    for (const word of h.examples) {
      if (!words.has(word)) problems.push(`${h.id}: ${word} is not in the A1 or A2 vocabulary`);
      if (!h.patterns.some((p) => hasPattern(word, p, h.position))) {
        problems.push(`${h.id}: ${word} has none of its patterns`);
      }
    }
  }
  return problems;
}
