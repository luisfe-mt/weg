# data/lookup-set — sentences with their expected base words

For the word lookup of ADR 0007 (#101). **Checked against published sources by agents, not by a German teacher.**

| File | Content |
| --- | --- |
| `sentences.json` | original sentences, A1 to C1, with the expected base word or words of every word. Written for Weg; MIT, like the code |
| `sources.json` | for every word, in which source it was found, and its class. Sources, licences, commits and checksums |
| `misses.json` | every word the app's lookup gets wrong, by cause |

**Checking the set a second time:** read `sentences.json` only, and look every word up before opening the other two files.

**Conventions.**

- A separable verb whose prefix stands later in the sentence has the full verb as its base word (`fror … zu` is `zufrieren`), marked `"kind": "split"`.
- The prefix itself (the `zu`, `auf`, `ab` at the end) has the word as written as its base word, not the verb.
- A base word is a word: `jeder`, `dieser`, `etliche`, not the stem a lexicon files it under.
- Where several base words are listed, the lookup is right with any of them.

A word is `confirmed` when both sources give an expected base word, `one source` when one does and the other cannot answer, `rule only` when neither can, and `sources differ` when one gives something else. Words of the last class are not measured and are listed in ADR 0007. No text of a source is copied here: the sources are linked.

**Second check.** A separate agent gave the base words of 541 words without seeing the first one's answers and differed on 42. Two were corrected (`zufrieren`, `gebrauchen`), and `ersten` (`erste` or `erst`) stayed in dispute and is not measured. The rest are the conventions above, or lists that share a base word. Two sentences were reworded afterwards; their new words were checked against the sources only.

`npm run validate` fails when an entry lacks its links or a sentence comes from `gold/` or `curriculum/`. `src/adapters/lookup-set.test.ts` measures the lookup.
