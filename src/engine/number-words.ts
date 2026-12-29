// A recogniser often writes a spoken number as digits ("3" for "drei"). Which German words say a
// given number, so that the two are not taken for different words. Words are lower case.

const ONES = [
  "null", "eins", "zwei", "drei", "vier", "fünf", "sechs", "sieben", "acht", "neun", "zehn", "elf",
  "zwölf", "dreizehn", "vierzehn", "fünfzehn", "sechzehn", "siebzehn", "achtzehn", "neunzehn",
];
const TENS = ["zwanzig", "dreißig", "vierzig", "fünfzig", "sechzig", "siebzig", "achtzig", "neunzig"];
/** Ordinals that are not the number plus "t" or "st". */
const ORDINAL_STEMS: Record<number, string[]> = { 1: ["erst"], 3: ["dritt"], 7: ["siebt", "siebent"], 8: ["acht"] };

/** Below a million. Before "tausend" and "hundert" a one is "ein". */
function spell(n: number): string {
  if (n < 20) return ONES[n]!;
  if (n < 100) {
    const one = n % 10;
    return (one ? `${one === 1 ? "ein" : ONES[one]}und` : "") + TENS[Math.floor(n / 10) - 2]!;
  }
  const size = n < 1000 ? 100 : 1000;
  const times = Math.floor(n / size);
  const rest = n % size;
  return (
    spell(times).replace(/eins$/, "ein") + (size === 100 ? "hundert" : "tausend") + (rest ? spell(rest) : "")
  );
}

function cardinals(n: number): string[] {
  const forms = [spell(n)];
  if (n === 1) forms.push("ein", "eine", "einen", "einem", "einer", "eines");
  // Years: 1998 is "neunzehnhundertachtundneunzig".
  if (n >= 1100 && n < 2000) forms.push(`${spell(Math.floor(n / 100))}hundert${n % 100 ? spell(n % 100) : ""}`);
  // "hundert" and "tausend" are also said without the "ein".
  return forms.flatMap((form) => [form, form.replace(/^ein(?=hundert|tausend)/, "")]);
}

function ordinals(n: number): string[] {
  const last = n % 100;
  let stems: string[];
  if (last > 0 && last < 20) {
    const before = n - last ? spell(n - last) : "";
    stems = (ORDINAL_STEMS[last] ?? [`${spell(last)}t`]).map((stem) => before + stem);
  } else stems = [`${spell(n)}st`];
  return stems
    .flatMap((stem) => [stem, stem.replace(/^ein(?=hundert|tausend)/, "")])
    .flatMap((stem) => ["e", "en", "er", "es", "em"].map((ending) => stem + ending));
}

/** Whether `word` says the number that `written` gives in digits, such as "8", "3." or "1.000". */
export function saysNumber(word: string, written: string): boolean {
  // Only punctuation and quotes: "-3", "3er", "3-mal" and "A4" are not the bare number.
  const digits = written.replace(/^[\p{Ps}\p{Pi}\p{Pf}"']+|[\p{Pe}\p{Pi}\p{Pf}"'.,!?;:…]+$/gu, "");
  // "8:30" or "3,50" are several words, and are left to the plain comparison.
  if (!/^(\d{1,6}|\d{1,3}\.\d{3})$/.test(digits)) return false;
  const n = Number(digits.replace(".", ""));
  return cardinals(n).includes(word) || ordinals(n).includes(word);
}
