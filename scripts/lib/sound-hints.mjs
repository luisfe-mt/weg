// The one matcher for sound hints, and what the sound-hint schema cannot say about the file.
// The rules are written down in schemas/sound-hint.schema.json, which the engine has to follow.

const VOWELS = "aeiouäöüy";

/** Every place where the pattern sits in the word (lower case). */
function occurrences(word, pattern) {
  const found = [];
  for (let i = word.indexOf(pattern); i >= 0; i = word.indexOf(pattern, i + 1)) found.push(i);
  return found;
}

function inPosition(word, start, end, position) {
  if (position === "start") return start === 0;
  if (position === "end") return end === word.length;
  if (position !== "beforeVowel") return true;
  const before = word[start - 1] ?? "";
  const after = word[end] ?? "";
  return after !== "" && VOWELS.includes(after) && (VOWELS + "lmnr").includes(before);
}

/** The hints that apply in one text, as { id, start, end } in reading order for each word. */
export function matchSounds(text, hints) {
  return (text.toLowerCase().match(/\p{L}+/gu) ?? []).flatMap((word) => {
    const matches = hints.flatMap((hint, order) => {
      const excluded = (hint.exceptions ?? []).flatMap((e) => occurrences(word, e).map((i) => [i, i + e.length]));
      return hint.patterns.flatMap((p) =>
        occurrences(word, p)
          .map((start) => ({ id: hint.id, order, start, end: start + p.length }))
          .filter((m) => inPosition(word, m.start, m.end, hint.position))
          .filter((m) => !excluded.some(([from, to]) => from <= m.start && m.end <= to)),
      );
    });
    // Longer first, then the one that starts earlier, then the hint listed first.
    matches.sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start || a.order - b.order);
    const taken = [];
    for (const m of matches) {
      if (!taken.some((t) => m.start < t.end && t.start < m.end)) taken.push(m);
    }
    return taken.sort((a, b) => a.start - b.start).map(({ id, start, end }) => ({ id, start, end }));
  });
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
    for (const e of h.exceptions ?? []) {
      if (!h.patterns.some((p) => e.includes(p))) problems.push(`${h.id}: exception ${e} has none of its patterns`);
    }
    for (const word of h.examples) {
      if (!words.has(word)) problems.push(`${h.id}: ${word} is not in the A1 or A2 vocabulary`);
      if (!matchSounds(word, hints).some((m) => m.id === h.id)) problems.push(`${h.id}: the hint does not apply to ${word}`);
    }
  }
  return problems;
}
