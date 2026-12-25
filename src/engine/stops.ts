// Full stops that end no sentence: in times and dates ("um 6.30 Uhr", "am 3. Mai") and after
// common abbreviations ("Dr. Weber", "z. B."). Any other stop after a number ends the sentence.
// scripts/lib/lemma.mjs repeats this.
const AFTER_AN_ORDINAL = [
  "Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November",
  "Dezember", "Stock", "Etage", "Obergeschoss", "Mal", "Jahrhundert", "Klasse", "Semester", "Lebensjahr", "Platz",
].join("|");

export const INNER_STOP = new RegExp(
  [
    "(?<=\\d)\\.(?=\\d)",
    // "3. Mai", or a small letter next: the sentence goes on.
    `(?<=\\d)\\.(?=\\s+(?:(?:${AFTER_AN_ORDINAL})(?!\\p{L})|\\p{Ll}))`,
    "(?<=(?<!\\p{L})(?:Dr|Prof|Nr|Hr|Fr|Str|St|ca|bzw|vgl|inkl|evtl|ggf|Mio|sog))\\.",
    // "z. B.", "d. h.", "u. a.", "o. Ä.": both stops.
    "(?<=(?<!\\p{L})[zduo])\\.(?=\\s*(?:B|h|a|Ä)\\.)",
    "(?<=(?<!\\p{L})[zduo]\\.\\s?(?:B|h|a|Ä))\\.",
  ].join("|"),
  "gu",
);
