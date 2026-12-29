# Weg: status

The orchestrator reads this file first after an interruption. The orchestrator updates it after every merge; the rules are in `CLAUDE.md`, section Autonomy.

**Current milestone:** Core loop. **First priority reached:** A2.2 lesson 1 is on `main` (PR #157). LuisFe's first real session is still to come; the steps are in the last two comments on #41.

**In progress** (30 Dec 2026): the ten vocabulary lists of #6 and #11 are merged, 2,560 new cards for A1.2 to C1.2 (PRs #233, #234, #237, #238, #239, #241, #242, #244, #245 and #246). Every list was read by a second agent; no teacher has checked the German and no native speaker the Spanish. Now running: word pairs across the lists and `topRank` for B2.1 to C1.1; about 150 more C1.2 words, because the path holds 78.5% of the top 8000 and #11 asks for 80%; neutral Spanish in the older texts (#250, part 1: everything except the translations on the cards); the last points of #252. #61 (PR #210) waits for LuisFe on money. The points left on #146 wait for #144.

**On 29 Dec 2026** LuisFe asked for as many agents as possible while they are away for the week. The orchestrator takes this to lift the limit of two builders until they are back. This did not answer the open questions below, so those stay on hold.

**Stopped by the two-strikes rule:** #45 (PR #172), #54 (PR #173, three items left), #52 (PR #198, one function left), #50 (PR #205, part 1 of three: mostly a button to remove) #170 (PR #206, ordinary A1 sentences count as unknown) and the follow-ups of #48 (PR #248, one line left). What is left is short and listed on each issue; a third round needs LuisFe's yes.

**Next up:** #253 (notes on cards that give the German away) and part 2 of #250 (translations on the cards), after the vocabulary work above, because they edit the same files. #160 and #97 share files with PRs #144 and #206. #51 waits for #48 and #45, #59 for #54, #62 and the rest of #60 for #50.

**Working on this computer:** the repo is on a slow hard disk (F:). Builders run only the test files, lint and validation that concern their change, and CI runs the full check for every push. Nothing is merged without it. On 25 Dec 2026 `main` failed its type check for a while: #180 was merged on a CI result from before #182, and the two did not fit together. PR #190 fixed it. Since then a branch is brought up to date with `main` and checked again before every merge.

**Keep** the worktree `.claude/worktrees/evals-run`: its `evals/.cache/` holds the replies of the samples for #92.

**Before opening the app on real data**, copy the folder `%APPDATA%\io.github.luisfe-mt.weg`: migrations 0003 to 0006 run at the next start and nobody has tried them on a real database. The steps are on #41.

**LuisFe asked on 24 Dec 2026**, before going to sleep, that the orchestrator keep working until finished and use the option it recommends for any question. Such decisions are recorded on their issues. Without LuisFe the orchestrator spends no money, uses none of their accounts or keys for anything new, publishes no release and makes no licence exception.

States: `todo`, `in progress`, `done (PR #n)`, `blocked: why`. An open PR counts as in progress whatever its row says on `main`.

## Core loop

| Issue | Title | Depends on | State |
| --- | --- | --- | --- |
| #18 | Content: typed loader for curriculum/ with validation at load | none | done (PR #67) |
| #19 | Ports: interfaces and test fakes for clock, stores, AI, speech and grammar check | none | done (PR #68) |
| #20 | Migration 0002: core-loop tables, and migrations registered from the folder | none | done (PR #72) |
| #21 | Engine: coverage checker (share of known words in a German text) | none | done (PR #70) |
| #22 | Engine: hours ledger ("42 of 100 hours", gate unlock at 90%) | none | done (PR #75) |
| #23 | Content: writing tasks per sublevel (schema field + A2.2 tasks) | none | done (PR #76) |
| #24 | Engine: FSRS scheduler for vocabulary cards (10 new a day, both directions) | #18, #19 | done (PRs #79, #84, #87) |
| #25 | Engine: today's grammar point and its drills | #18, #19 | done (PRs #81, #85, #88) |
| #26 | Adapters: SQLite stores and the lemma tables | #19, #20 | done (PR #78) |
| #27 | Rust: key store, ai_request and grammar_check commands | #19 | done (PR #83) |
| #28 | Engine: generated reading text with coverage check and repair | #19, #21 | done (PR #90) |
| #29 | Engine: merge Coach corrections with LanguageTool (unsure rule, top three) | #19 | done (PR #95) |
| #30 | Engine: session planner (today's five blocks) | #18, #19, #23 | done (PR #86) |
| #31 | App shell: navigation, Session frame and screen placeholders | #19 | done (PR #74) |
| #32 | Adapter: AI gateway (roles, prompts, validation, sanitising, call log) | #19, #26, #27 | done (PR #93) |
| #33 | Rust: German speech with the voice built into Windows | #19 | done (PR #120) |
| #34 | Session: SRS block (type the German, self-rate the meaning) | #24, #31, #100, #112, #134 | done (PR #138) |
| #35 | Session: grammar block (explanation, examples, drills) | #25, #31 | done (PR #106) |
| #36 | Session: reading block with tap-to-card and a typed retell | #28, #31 | done (PR #115) |
| #37 | Session: shadowing block (model audio, repeat aloud) | #31 | done (PR #123) |
| #38 | Session: write block with Coach and LanguageTool (hints first, unsure in grey) | #23, #29, #31, #102 | done (PR #118) |
| #39 | Today screen: sublevel, hours bar, five blocks, one Start button | #22, #30, #31 | done (PR #108) |
| #40 | Settings: AI provider and key, explanation language, daily minutes | #26, #27, #31 | done (PR #99) |
| #41 | Vertical slice: A2.2 lesson 1 end to end | #18 to #40, #91, #100, #102, #105, #112, #119, #134, #145 | in progress: built (PR #157); open until LuisFe has done one real session |
| #91 | Engine: minimum length for reading texts, no endings on closed-class words | #28 | done (PR #139) |
| #92 | Generator: same request in app and evals, and a list of real names | #28, #32, #140, #152, #154, #158 | blocked: waits for LuisFe's decision on reading texts. PR #144 failed review twice and passed in a third round that LuisFe approved; not merged |
| #96 | AI gateway: retry Groq's invalid-JSON 400, tell a wrong key from an outage | #32 | done (PR #135) |
| #97 | Evals: nightly run rebuilds the admitted models, results record parameters | #32 | todo |
| #100 | Engine: another right word on a vocabulary card | #24 | done (PR #109) |
| #101 | Word lookup: sentence set checked against published sources | #28 | done (PR #168) |
| #102 | Engine: corrections that disagree show as one item, stricter agreement | #29 | done (PR #111) |
| #105 | Settings: privacy text, empty key message and small fixes | #40 | done (PR #129) |
| #112 | Vocabulary: checked list of words that mean the same | #100 | done (PR #127) |
| #116 | Session: one ä ö ü ß shortcut for every block, doubled word stems | #34, #35, #36, #38 | done (PR #181) |
| #119 | Engine: hints that give the answer away, remarks that cannot be placed | #102 | done (PR #131) |
| #122 | Docs: speech output is the Windows voice | #33 | todo; waits for LuisFe to confirm the voice |
| #130 | Reading block: separable verbs after dates and abbreviations, missing tests | #36 | done (PR #200) |
| #132 | Settings: clearer message for a kept key, and rare save cases | #105 | done (PR #143) |
| #134 | Vocabulary cards: gerne for gern, nouns declined like adjectives, and checks of the pairs file | #112 | done (PR #137) |
| #140 | Coverage check: hard words that count as known through an ending | #91 | done (PR #156) |
| #145 | Groundwork for lesson 1: today's lesson, known words, time spent | #26, #30 | done (PR #147) |
| #146 | After lesson 1: closing the app, offline switch and other gaps | PR #157 | in progress: PRs #166, #171 and #176 done; the points left in `read/load.ts` wait for #144 |
| #148 | Time spent keeps its own day after a time zone change | #145 | done (PR #182) |
| #152 | Reading text: at most 900 known words, the ones nearest to today first | #145 | done (PR #153) |
| #154 | Known words: count the words inside a taught phrase, and two missing reading tests | #145, #152 | done (PR #159) |
| #158 | Content: erste is missing beside zweite and dritte | none | done (PR #161) |
| #160 | Curriculum coverage check: same rule for known words as the app | #154 | todo |
| #162 | Vocabulary cards: accept an adjective with its article and its other endings | #158 | done (PR #165) |
| #169 | Word lookup: a split separable verb counts as the bare verb | #101 | done (PR #191) |
| #170 | Word lookup: a form with several base words counts as known through any of them | #101 | blocked: PR #206 failed review twice, waits for LuisFe's yes to a third round |
| #187 | Write block and corrections: small points left from #116 | #116, #146 | done (PR #193) |
| #189 | CI: build Rust with --locked | #44 | done (PR #192) |

## Speak + write

| Issue | Title | Depends on | State |
| --- | --- | --- | --- |
| #42 | Migration 0003 and store: gate results | #20, #26 | done (PR #186) |
| #43 | Engine: gate (unlock, timing, scoring, pass rule, never on a guess) | #18, #22 | done (PR #180) |
| #44 | Rust + adapters: microphone recordings and Whisper transcription | #27, #32 | done (PR #183) |
| #45 | Content: sound hints for Spanish and English speakers | none | blocked: PR #172 failed review twice, waits for LuisFe's yes to a third round |
| #46 | Engine: Talk turn rules (level check, short turns, feedback after the turn) | #19, #21 | done (PR #178) |
| #47 | Talk screen: scenario card, push-to-talk, transcript first, feedback after | #44, #46, #32, #33 | done (PRs #194 and #196); not tried with a real microphone |
| #195 | Transcription: say how sure the recogniser is, so a gate never judges a guess | #44 | done (PR #201) |
| #202 | Talk and Write: missing tests and small points from the reviews | #47, #49 | done (PR #209) |
| #48 | Shadowing v2: record each line, show the transcript and sound hints | #44, #45, #37 | blocked: recording and transcript done (PR #235); the follow-ups, PR #248, failed review twice and wait for LuisFe's yes to a third round; sound hints wait for #45 |
| #49 | Write screen: exam-format practice and gate writing tasks | #38 | done (PR #199) |
| #50 | Gate screen v1: the A2.2 gate as a practice score, with a human rating | #42, #43, #44, #32, #33 | blocked: PR #205 (part 1 of 3) failed review twice, waits for LuisFe's yes to a third round |
| #51 | Azure pronunciation hints in shadowing (learner's own key) | #48, #40 | todo |
| #52 | Remedial week after a failed gate | #43, #30 | blocked: PR #198 failed review twice, waits for LuisFe's yes to a third round |
| #113 | Error log: count mistakes both sources see but do not agree how to fix | #102 | done (PRs #213 and #216); on 39 entries, 4 were false (10.3%, rough interval 3 to 24%) |
| #53 | Speak block: shadowing, timed retell and conversation days | #47, #48 | done (PRs #236 and #249); not tried with a real microphone |
| #252 | Speak block: small points from the review of #249 | #53 | in progress: PR #254 merged; three small points are being built; the shared offline text waits for #248 |
| #184 | Gate: should an off-topic answer be able to pass? | #43 | blocked: waits for LuisFe's decision |

## Full path + release

| Issue | Title | Depends on | State |
| --- | --- | --- | --- |
| #54 | Content: placement test items A1.1 to C1.2 | none | blocked: PR #173 failed review twice, waits for LuisFe's yes to a third round |
| #55 | Content: writing tasks for the other ten sublevels | #23 | done (PR #179) |
| #56 | Path screen and path engine | #22, #42 | done (PR #175) |
| #57 | Data ownership: Anki and JSON export, delete all data | #26, #40 | done (PRs #203 and #204); not tried with a real Anki import or real data |
| #58 | Engine: reconcile learner state when a sublevel's specVersion changes | #18, #26 | done (PR #174) |
| #59 | Placement test | #54, #56 | todo |
| #207 | Content: damit, dafür, darauf and other da-/wo- words are not taught | none | done (PR #218); no teacher has checked it |
| #60 | Progress screen: hours per skill, gate results, error patterns, monthly speaking sample | #57, #50 | in progress: part 1 done (PR #229); the rest waits for #50 |
| #61 | AI gateway: fallback chain, daily budget and offline mode | #32, #44 | blocked: PR #210 approved, waits for LuisFe's decision on the daily limit |
| #62 | B1.2 full mock exam and exam-readiness verdict | #43, #50 | todo |
| #63 | Mensch: the weekly human conversation slot from A2.1 | #39, #42 | in progress: the card is done (PR #219); recording waits for the consent wording |
| #64 | Windows installer and v1.0 release | #41, #57, #61 | in progress: part 1 done (PR #231); then a test on a clean Windows 11 computer and the decisions below |
| #124 | Content: verb cards whose example uses a separable verb | none | done (PR #214) |
| #141 | Content: wegen is taught in B1.1 but listed in B2.1 | none | done (PRs #217 and #218) |
| #149 | Known words follow a corrected sublevel | #145 | done (PR #212) |
| #211 | Export and delete: hints on Anki cards, old keys message, error detail | #57 | in progress: built (PR #215); trying it by hand is left |
| #220 | Content: German headings and situations for the weekly conversation card | #63, #141, #207 | done (PR #225); no teacher has checked it |
| #221 | Saves outside the session have no time limit | #63 | done (PR #222) |
| #224 | Late saves: an older card state can overwrite a newer one, and three texts | #221 | done (PR #226) |
| #227 | Card review fails when the computer clock was set back | #224 | done (PR #228) |
| #230 | Card store: index test for the new due query, and a clock set far back | #227 | done (PR #240) |
| #250 | Content: Spanish for all Spanish speakers, not only for Spain | #6, #11 | in progress: part 1 |
| #253 | Vocabulary cards: notes in the translation that give the German away | #6, #11 | todo |

## Without a milestone

#5, #6, #8, #11 and #243 are open. #4 is done (PRs #177 and #188); an agent checked it, not a teacher. For #6 the pronunciation table is on `main` (PR #232) and the cards show it after the answer (PR #247); about 750 of 4,697 items have none yet. #243 waits for LuisFe.

## Known problem

The Generator score on the scoreboard on `main` (97 of 100 for qwen3.8-27b, bar 90) is too good: it was measured on another request than the one the app sends, and it does not check the length of a text. PR #144 (#92) corrects this. Samples with that branch, for a learner at the start of a sublevel:

| Model | Texts the app would show (bar 90%) | Quality, judged by an agent and not a teacher |
| --- | --- | --- |
| gpt-oss-120b, 30 requests | 96.7% (first try 36.7%) | final texts: none good, 25 of 30 in the two lowest grades |
| qwen3.8-27b, 10 requests | 40% (first try 10%) | not judged one by one; 3 requests gave no text |

So neither model that was sampled is fit to write reading texts live. No full run starts and PR #144 is not merged until LuisFe decides (first open question). `main` still uses the old admission, so the reading text in lesson 1 should not be trusted as correct German. Details are on #92.

## Open questions for LuisFe

- **Reading texts (#92): prepared in advance instead of written live?** The orchestrator recommends texts written and checked by agents in advance; the app picks one that fits the words the learner knows. Start with about 10 for A2.2 for LuisFe to read; all sublevels need about 66 to 110. A1.1 gets very short prepared texts. This changes two lines of the north star (the reading module and the Generator row). The other way is to keep live texts and look for a better model, which might cost money; then it must also be decided whether the app may repair a text once, as the north star says, or twice, as it does now.
- **Sound hints (#45): a third round?** Two reviews asked for changes. About a dozen words still get a wrong hint, and one test is missing. The orchestrator recommends yes.
- **Placement items (#54): a third round?** Two reviews asked for changes; three items are left, with proposals on the issue. The orchestrator recommends yes. The placement test (#59) waits for it.
- **Remedial week after a failed gate (#52): a third round?** Two reviews asked for changes; one function is left, and the reviewer had missed the problem in the first round. The orchestrator recommends yes.
- **Gate screen, part 1 (#50): a third round?** The first problems are fixed. The button for a new sitting, which the orchestrator had asked for, can be misused and deletes answers; it should go. The orchestrator recommends yes.
- **Shadowing follow-ups (#48, PR #248): a third round?** Two reviews asked for changes; one line is left, with a proposed fix on the issue. Until then a number counts as different when the recogniser writes it in digits. The orchestrator recommends yes.
- **Word lookup (#170): a third round?** Two reviews asked for changes; ordinary sentences such as "Ich habe Musik gehört" count as unknown at A1. The orchestrator recommends yes.
- **Daily AI limit (#61): may Settings ask whether the key costs money?** PR #210 as approved counts every key as paid and stops at 0.09 USD or 100,000 tokens a day, so a free key is stopped too. The orchestrator recommends adding the question: "no" means no money cap; "yes" or no answer keeps it; a conversation already started may finish. This is more work and another review before the merge.
- **Recording the weekly conversation (#63): what should the consent text say?** It records a second person, so nothing is built before LuisFe agrees to the wording.
- **Off-topic answers in a gate (#184).** With the rules as written, an off-topic answer with good German can pass. The orchestrator recommends that it cannot.
- **German voice (#33): keep the one built into Windows?** The orchestrator chose it while LuisFe was asleep, because it needs no licence exception. Every learner needs German speech added in the Windows settings; this computer does not have it yet, so nobody has heard the German voice in the app. CSS10 (open licence point) and Thorsten (more work) remain possible; details are on the issue.
- **Interface language.** Explanations are written in English and Spanish; buttons and menus are in English only. That is how the agents read coding rule 10. Say so if the menus should be in Spanish too.
- **DWDS (#112): anything more to do?** On the orchestrator's instructions, agents looked up words for 71 word pairs, and 19 words for the review of PR #109, on DWDS, a dictionary site that forbids automated access. This was noticed afterwards, and it had a part in which pairs were checked further. Agents no longer open the site, no DWDS link goes into the app, and every chosen pair has another source. For two of them (darin/drin, genehmigen/bewilligen) that source is weaker than for the others; the pairs file says so since #134. Details are on the issue.
- **Installer (#64), none urgent.** Keep zlib compression (recommended, no licence exception)? Pay for code signing, without which Windows shows a warning? May the installer download Microsoft's WebView2 when it is missing (recommended)? Keep the present app identifier (ADR 0008, recommended)?
- **Old recordings (#243).** Nothing removes them except "Delete all data". The proposal is to remove, after 7 days, recordings that no saved record points to, or to offer only a button in Settings.
- **Wiktionary (#6, #11): anything more to do?** Its robots.txt disallows addresses under `/w/`. Four vocabulary writers used them anyway: one request each for B1.1 and C1.2, nine for C1.1, and several early lookups (number not recorded) for A2.1 (PR #245). The A2.1 writer checked its confirmed word pairs again on `/wiki/` pages, but did not fetch gender, plural or verb forms again. All writers are now told to open only normal pages under `/wiki/`.
