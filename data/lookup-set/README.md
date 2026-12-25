# data/lookup-set — sentences with their expected base words

For the word lookup of ADR 0007 (#101). **Checked against published sources by agents, not by a German teacher.**

| File | Content |
| --- | --- |
| `sentences.json` | original sentences, A1 to C1, with the expected base word or words of every word. Written for Weg; MIT, like the code |
| `sources.json` | for every word, in which source it was found, and its class. Sources, licences, commits and checksums |
| `misses.json` | every word the app's lookup gets wrong, by cause |

**Checking the set a second time:** read `sentences.json` only, and look every word up before opening the other two files.

A word is `confirmed` when both sources give an expected base word, `one source` when one does and the other cannot answer, `rule only` when neither can, and `sources differ` when one gives something else. Words of the last class are not measured. Nothing from a source is copied here: the sources are linked.

`npm run validate` fails when an entry lacks its links or a sentence comes from `gold/` or `curriculum/`. `src/adapters/lookup-set.test.ts` measures the lookup.
