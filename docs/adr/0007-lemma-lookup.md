# ADR 0007 — Lemma lookup as build-time tables from Wiktionary and Leipzig

Status: proposed · 14 Nov 2026 · awaits LuisFe's approval with the F2 pull request

## Context

Two rules of the north star need to know which base word (lemma) a word form belongs to:

- **The 95% rule (P3).** A generated text is shown only if 95% of its words are known to the learner. The learner knows lemmas (`gehen`); a text contains forms (`ging`, `gegangen`).
- **Vocabulary bands.** Each sublevel teaches words "in frequency order". Published frequency lists count forms, so `ist`, `war` and `sind` are three entries and `sein` has none.

The installed app has no Python (hard rule) and must work offline, so spaCy, a server or a model download are out. ARCHITECTURE section 11 left this as an open question.

## Decision

A Node script, `scripts/build-lemma-data.mjs`, builds two plain tables at build time. They are committed in `data/lemma/` and are the whole lemmatiser: a lookup, no rules engine, no model.

| File | Holds | Size |
| --- | --- | --- |
| `de-forms.tsv` | word form → lemma or lemmas (`ging → gehen`, `gehört → gehören\|hören`) for every form of a ranked lemma | about 94,000 lines, 2 MB |
| `de-frequency.tsv` | rank, lemma, occurrences per million, parts of speech, noun genders, plurals, for the 15,000 most frequent lemmas | 0.5 MB |
| `de-closed-class.tsv` | articles, pronouns and determiners with their forms, written by hand | 35 lines |

**Inputs, pinned by checksum in the script.**

- Forms: the German entries of English Wiktionary as extracted by kaikki.org (wiktextract), CC BY-SA.
- Counts: two Leipzig Corpora Collection corpora of one million sentences each, CC BY: `deu_news_2023_1M` and `deu_mixed-typical_2011_1M`, averaged per million words.

**How a count reaches a lemma.**

1. Tokens are counted from the corpus sentences. The first word of a sentence is shared between its capitalised and lower-case spelling in the proportion the rest of the corpus shows, so sentence-initial `Ich` does not become the noun `das Ich`.
2. A form in the hand-written closed-class table belongs to that lemma only. Wiktionary's pronoun tables link every person to every other, which made `ihr` and `das` absorb most pronouns.
3. A capitalised form that is itself a noun lemma stays that noun (`Essen`). A lower-case form that is itself an uninflected word stays that word (`schon`, not `schonen`).
4. Any other ambiguous form is shared between its lemmas in proportion to their unambiguous evidence (`gehört` between `gehören` and `hören`).

**How the tables are read** (`scripts/lib/lemma.mjs` now; the engine's `coverage` module later, by the same three rules): look the token up in the forms table; if absent, it is its own lemma when the frequency table has it; at the start of a sentence also try the lower-case spelling. Which lemmas of a form count is decided below (#170).

**What checks use it today.** `scripts/check-coverage.mjs`, part of `npm run validate` and CI: every vocabulary item's `frequencyRank` equals the table; noun article and plural agree with Wiktionary; no lemma is taught twice; the German text of each sublevel spec is at least 95% words taught so far; and the vocabulary taught by the end of a sublevel holds at least 80% of the most frequent lemmas up to that sublevel's rank (`data/frequency-bands.json`).

## Why

- A lookup table is the only lemmatiser that is trivially the same in Node (build, validation) and in the WebView (engine), needs no native code and no download, and can be unit-tested with a ten-line fixture.
- German inflection is mostly listable: Wiktionary has full tables for the common words, which are the ones a learner up to C1 meets.
- Building our own lemma frequency list removes the need to copy anyone's word list; Goethe and Profile Deutsch lists are not used.
- 2.5 MB of text is small next to the speech models and adds nothing to install time.

## Alternatives rejected

- **spaCy or another Python lemmatiser at run time.** Breaks the no-Python rule. At build time it would only pre-compute a table like this one, with a heavier toolchain.
- **Rule-based stemming** (Snowball, MIT). Conflates different words and cannot map `ging` to `gehen`.
- **Asking the AI provider to lemmatise.** The 95% rule must be code, offline and deterministic.
- **wordfreq's ready lists.** Form counts again, and the data licence mixes sources that need per-source review.
- **One corpus.** News alone ranks `Prozent` and `Polizei` in the top 150 and has little everyday speech. The "typical sentences" corpus alone contains almost no subordinate clauses (`weil` barely occurs). The average of the two is still news-heavy; see consequences.
- **German Wiktionary instead of English Wiktionary.** Comparable coverage; the English edition's extract has cleaner form tables in kaikki.org's output. Can be revisited.

## Consequences

- **Licence.** `de-forms.tsv` and `de-frequency.tsv` are derived from Wiktionary and are CC BY-SA 4.0, with attribution in `data/lemma/README.md`. They stay data files apart from the MIT code and are never inlined into source. The attribution screen must name Wiktionary, kaikki.org and the Leipzig Corpora Collection.
- **No word-class disambiguation.** The lookup works on spelling. `sein` the verb and `sein` the possessive share one rank; a learner who knows either is counted as knowing both. Accepted for a coverage estimate.
- **Ranks lean towards written news language.** Everyday words rank low (`danke` about 3,700, `Brot` about 3,700). A vocabulary band is therefore frequency plus theme words, and the frequency floor is 80%, not 100%. A spoken corpus with an open licence (for example OpenSubtitles-based counts) would improve this and needs a licence check first.
- **Compounds** that Wiktionary lacks have no forms and no rank. A vocabulary item for one gets `frequencyRank` 15001, meaning "outside the list". The coverage check accepts a taught compound with a common ending and reports unknown capitalised words separately, because it cannot tell a name from an untaught compound.
- **Separable verbs** count as the joined verb only (`rufe … an` → `anrufen`; the prefix is not counted). The rule is `src/engine/separable.ts`, used by coverage and by tapping a word, and repeated in `scripts/lib/lemma.mjs`.
  - A prefix ends its clause: last before a sentence end, comma, bracket or dash, before `als` or `wie`, or before `und`, `oder`, `aber`, `sondern`, `denn` (not between two prepositions). "Er sieht besser aus als ich." is `aussehen`. In "Ich rufe dich an um acht." it is unsure, so `rufen` and `an` count separately. Set phrases (`nach wie vor`, `ab und zu`) and an `aus` or `an` after `von` are no prefix.
  - The verb is looked for before the prefix back to the last `und`, comma and the like, and further only while those parts hold no verb, over subordinate clauses. So "Er lädt Anna und Paul ein" is `einladen`, and "Er kocht und räumt auf" is `aufräumen`.
  - Capitalised words inside a sentence, and words filed as a small word, a number, an adjective or an adverb, are not taken for the verb.
  - A split verb takes the base words the sentence leaves to the bare verb: `führt … aus` is `ausführen`, `legen … vor` is `vorlegen`.
  - `zuzumachen` is filed under `zumachen`.
  - A blank (`___`) stands for a word, so no prefix ends before it.
  - A full stop in a time or date (`6.30`, `3. Mai`) or after a common abbreviation (`Dr.`, `z. B.`) ends no sentence (`src/engine/stops.ts`); any other stop after a number does. The reading block's shadow lines use the same rule.
  - "Licht aus!" after a comma is a call, not `ausgehen`. A form that is itself a verb (`stellen`) is not also read as another verb (`stehen`).
- **Accuracy is measured on a sentence set**, see below. The set was checked against published sources by agents, not by a German teacher.
- **Updating** means downloading the three archives into `.cache/`, running `npm run build:lemma`, reviewing the diff of the tables, and updating the checksums. A changed rank changes `frequencyRank` values in `curriculum/`, so an update is its own pull request.
- The engine port that serves these tables to the WebView is a later ticket; the files and the three reading rules above are its contract.

## A form with several base words (#170)

`src/engine/readings.ts`, repeated in `scripts/lib/lemma.mjs`. Only `data/lemma/` and the sentence are used, in this order:

1. "Du", "Dich" and "das" are the small word, whatever else the capital is filed under. `damit` or `wofür` count through their preposition too, until they are taught. A form that is only a particle (`am`) goes with any of its base words.
2. The capital: inside a sentence a capital means the noun. At the start of a sentence a small word or adverb wins over a noun (`Ich`, `Er`).
3. A base word under a twentieth as frequent as another of the same form is a stray entry (`haten`, the verb `einen`). `am` under `auf` is a wrong entry, dropped when the table is built.
4. A form that is itself a verb, small word, adverb or (written so) noun is that word: `legen` is not `liegen`, `Minister` not `Ministerin`. Not for a `ge-` form with `haben`, `sein` or `werden` in its clause.
5. After `ich`, `du`, `er`, `es`, `wir`, `man` it is the verb.
6. Between verbs, the more frequent one when the form starts with it, umlauts aside (`fällt` is `fallen`), else the one the form starts with (`führt` is `führen`).
7. Base words of one word family count as one (`lang`, `lange`, `langen`; a participle and its verb). A base word with a small letter counts for its family even where an earlier rule passed it over: "das Schreiben" is known with `schreiben`.

A listed plural of a known noun is known (`Brüder`), and a single capital letter (`Aufgabe B`) is no word to judge.

The first base word left is the one named. **For the 95% rule, a form the sentence does not settle counts as known only when every plausible base word is known** ("Er hat es gehört" needs `hören` and `gehören`). A wrong "unknown" costs a new draft; a wrong "known" shows the learner a word they never met. A tapped word offers a card for each base word the vocabulary has and saves none by itself.

## The sentence set that measures the lookup (#101)

`data/lookup-set/` holds 60 original sentences with the expected base word of each of their 543 words. **It is checked against published sources by agents, not by a German teacher.** `src/adapters/lookup-set.test.ts` runs the app's lookup over it.

**Sources.** Both are independent of Wiktionary, from which `de-forms.tsv` is built. They were looked up and are linked by commit and checksum; no data of theirs is in the repo.

| Source | Licence | Weakness |
| --- | --- | --- |
| Morphy lexicon, as LanguageTool's `german-pos-dict` | CC BY-SA 4.0 | extended by korrekturen.de and LanguageTool, so single entries copied from elsewhere cannot be ruled out; files all personal pronouns under `ich`, keeps contractions, old spellings and some stems as base words |
| Universal Dependencies German-GSD and German-PUD | CC BY-SA 4.0 and 3.0 | holds only forms that occur in its sentences; GSD's README calls its base words automatic and also says those of content words were replaced from TIGER |

| Class | Words | Meaning |
| --- | --- | --- |
| confirmed | 457 | both sources give the expected base word |
| one source | 73 | one does; the other does not hold the word or cannot answer |
| rule only | 11 | neither can: split verbs and compounds |
| sources differ | 2 | left out of the measurement: `Deutsch` in "spricht schon gut Deutsch" (noun or adjective) and `ersten` in "den ersten Zug" (`erste` or `erst`; the two agents also disagree) |

- **Split verbs.** No source names the full verb of a split verb. For the treebanks it was joined from the verb and the word they mark `compound:prt`, so these words are `one source` or `rule only`, never confirmed.
- **Stems.** Morphy files `dieses`, `diesem`, `beiden` and `Etliche` under a stem (`dies`, `beid`, `etlich`), which is no word, so these four rest on the treebanks alone.
- **Several base words.** Some confirmed words accept more than one (`Am`, `nächsten`, participles such as `vergangenen`).

**Measured on the confirmed words.** The test passes no `declaredNames` to the lookup, unlike the reading screen.

| Measure | Result | Held by the test at |
| --- | --- | --- |
| counted as known to a learner who has the base word | 456 of 457 | at least 99% |
| given the right base word when the learner lacks it | 451 of 457 (98.7%) | at least 95% |
| counted as known to a learner who knows every base word of the tables but the expected ones | 38 of 457 | at most 38 |
| confirmed words measured | 457 | exactly |

The first is high partly by construction: a word written as its base word is nearly always found. The one miss is the first `gehört` of "Er hat von seinem Onkel gehört, dass das Grundstück der Gemeinde gehört": with `hat` in its clause it may be `hören` or `gehören`, so both are needed. The third is the worst case possible, not what a learner meets. Its 38 words are: 22 whose own spelling, with either capital, is a base word (`Essen` and `essen`), 15 with a second base word the sentence does not rule out, and 1 (`liebsten` counting for `gerne`).

**Split verbs, measured on their own** (12 words, whatever their class): all 12 are counted as known to a learner who has the full verb, 11 are given it as their base word when the learner lacks it, and 1 is still counted as known with only the bare verb (`fror … zu`: the tables lack `zufrieren`, so it is joined only for a learner who knows it). The test holds all three. A prefix that was joined is not counted; it is right only if it went to a split verb of the set.

Every wrong result of every measured class is listed with its cause in `data/lookup-set/misses.json`. Fixes are separate tickets.

**Limits.** The sentences were written by the agent that measured them. The expected base words were written before the sources were read; afterwards some were corrected: capitals at the start of a sentence, `Frau`, `Freie`, `treten` in "in Kraft treten", `am` before a superlative and `Angeklagter`. A separate agent then gave the base words without seeing these, which led to `zufrieren` and `gebrauchen` and left `ersten` in dispute, and two sentences were reworded after the review; their new words were checked against the sources only.
