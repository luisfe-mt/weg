# data/names — words that are only a name

`de-names.tsv` lists, one per line, the capitalised words that German Wiktionary entries know as a proper name (given name, surname, place and so on) and as nothing else. The coverage check of a generated text does not count these against the learner: "Anna" and "Berlin" need no card. A word that is also a common word ("Herbst", "Koch") is not listed. The Generator's own reply never adds to it.

Built by `scripts/build-lemma-data.mjs` (`npm run build:lemma`). Do not edit by hand.

**Licence:** CC BY-SA 4.0. A data file, kept apart from the MIT-licensed code, like `data/lemma/`.

**Attribution:** Wiktionary contributors, German entries of the English Wiktionary, [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), as machine-readable data from [kaikki.org](https://kaikki.org/dictionary/German/) (Tatu Ylonen: Wiktextract: Wiktionary as Machine-Readable Structured Data, LREC 2022). Extract of 30 Oct 2026.

**Limit:** names that the German entries lack are still counted as unknown, among them "Ana", "Lucía" and "Carlos".
