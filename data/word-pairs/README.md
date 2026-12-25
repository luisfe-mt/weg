# data/word-pairs — words that mean the same

`pairs.json` lists the pairs of vocabulary cards for which either word is a right answer to the other card. Cards are named by their id in `curriculum/`.

**Checked against published sources by agents, not by a German teacher.**

## How the list was made

The candidates are all pairs of cards of one word class that share a translation in both English and Spanish (notes in brackets aside). Two agents judged each pair without seeing the other's verdict. A pair is in `pairs` only if both said "same" and OpenThesaurus or German Wiktionary confirms it. Everything else is in `notAccepted`:

| `verdict` | Meaning |
| --- | --- |
| `no` | at least one agent said the words do not mean the same |
| `doubtful` | not both agents said "same" |
| `unconfirmed` | both said "same", but no source confirmed it |

The pairs added for #207 were judged by two agents apart: the reviewing agent gave its verdicts before it opened this file.

Some verdicts were informed by DWDS before we found that it does not allow this. No pair rests on it: every one in `pairs` is confirmed by one of the two sources above.

Where German Wiktionary relates two words but does not call them synonyms, `relation` says how: `side-form` (darin, drin) or `related-meaning` (genehmigen, bewilligen).

Every entry holds `judged`, a fingerprint of both cards' translations when it was judged. If a translation changes, `npm run validate` reports the pair: judge it again, then take the new fingerprint from `judgedWith` in `scripts/lib/word-pairs.mjs`.

A pair says nothing about a third word: A with B and B with C does not make A with C.

A `note` on a pair says where the two words cannot replace each other inside a sentence. Do not ask for such a word in a gap.

## When `npm run validate` reports a new pair

A new or changed card, or a line taken out of the list, left a candidate that nobody has judged. It does not fail the build, and the app does not accept the pair until it is checked and added to `pairs` or `notAccepted`.

## Licence and attribution

`pairs.json` is CC BY-SA 4.0. It is a data file, kept apart from the MIT-licensed code.

- **OpenThesaurus**, <https://www.openthesaurus.de/>, offered under CC BY-SA 4.0 or LGPL; used here under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) ([download page](https://www.openthesaurus.de/about/download)).
- **German Wiktionary** contributors, <https://de.wiktionary.org/>, [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).

No text of either source is copied, only how two words are related.
