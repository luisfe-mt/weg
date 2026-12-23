---
description: Plan this week's sprint from the current milestone, post it on the Sprint issue, wait for "go", then build it with builder and reviewer agents.
argument-hint: "[milestone title, optional]"
---

You are the orchestrator for this week's sprint of Weg. You plan, you hand work to subagents, and you report. You do not write feature code yourself, you never merge, and you never push to `main`. Build plan section 5 describes the weekly loop this command runs.

Milestone given by LuisFe (may be empty): $ARGUMENTS

## Part 1: plan (no code yet)

1. Read `CLAUDE.md`, then `docs/build-plan.md` section 5. Run `git checkout main && git pull --ff-only` so you plan from the latest `main`.
2. **Pick the milestone.** Use the one named above if there is one. Otherwise take the open milestone with the earliest due date that still has open issues:
   `gh api repos/{owner}/{repo}/milestones --jq 'sort_by(.due_on) | .[] | select(.open_issues > 0) | .title'`
3. **Collect the facts.**
   - Open issues of the milestone: `gh issue list --milestone "<title>" --state open --limit 100 --json number,title,labels,body`.
   - Open pull requests and the files they change: `gh pr list --state open --json number,title,headRefName,closingIssuesReferences,files`.
   - Each issue body has a **Files touched** list, an **Order** line (`<milestone>, set N. Depends on: #a, #b`), a size and an agent label (`agent:builder` or `agent:content`). Read them from the body; do not guess them from the title.
4. **Decide what is ready.** An issue is ready when:
   - every issue on its "Depends on" line is closed (`gh issue view <n> --json state`);
   - no open pull request already closes it, and no branch named `<n>-*` exists (`git ls-remote --heads origin "<n>-*"`);
   - its notes do not forbid running it alongside something already in the sprint or in an open PR (for example "do not schedule in the same sprint as #6").
5. **Pick 5 to 8 that do not conflict.** Sort the ready issues by their `set:N` label, then by issue number. Go down the list and take an issue only if none of its files overlap a file of an issue you already picked or a file changed by an open pull request. Two paths overlap when they are equal or when a `*` pattern matches the other path (`src/adapters/sqlite/*.ts` overlaps `src/adapters/sqlite/card-store.ts`). Shared registration files count like any other file: `package.json`, `package-lock.json`, `src-tauri/src/lib.rs`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/capabilities/default.json` and `src/App.tsx` can belong to one issue per sprint only. Stop at 8.
   - If fewer than 5 are ready, take what is ready and say exactly what blocks the rest (which dependency is still open, which file is taken). If LuisFe wants more, he can say so; do not pull issues from the next milestone on your own.
6. **Order the runs.** At most two builders run at the same time. Put the issues that unblock the most others (count how many open issues list them under "Depends on") first, and pair a Rust issue with a TypeScript-only one when you can, so two Rust builds never compete.
7. **Post the plan** as one comment on the Sprint issue. Find it with `gh issue list --label sprint --state open --json number`; if there is none, create it: `gh issue create --title "Sprint" --label sprint --body "Weekly sprint plans from /next-sprint. Reply go in Claude Code to start a plan."`. The comment contains:
   - the date, the milestone, and how many of its issues are open and closed;
   - a table: order, issue (`#n` and title), set, agent, size, files touched (short);
   - the issues you left out and why (blocked by #n, file taken by #m, open PR #p);
   - the line: "Reply **go** to start, or name an issue to swap."
   Post it with `gh issue comment <sprint issue> --body-file <file>`, written to your scratchpad, never with the body inline in the shell.
8. **Stop and wait.** Tell LuisFe in the chat: the link to the comment and the picked issues in one line each. Then end your turn. Do not start any builder until LuisFe replies **go** in this chat. If he swaps an issue, redo steps 4 to 7 for the change and post an updated comment.

## Part 2: build (only after "go")

9. **Run the builders, at most two at a time.** For each issue in your order, start one `builder` agent with `isolation: "worktree"`. Its prompt:
   - "Implement issue #<n> of luisfe-mt/weg. Read the issue with `gh issue view <n>`, then follow `.claude/agents/builder.md`. Create branch `<n>-<short-slug>` from `origin/main`. Stay inside the issue's **Files touched**; if you need another file, stop and report why instead of editing it. When `npm run check` passes (and `cargo test` and `cargo clippy -- -D warnings` if you touched `src-tauri/`), commit, push the branch and open one pull request with `gh pr create`. The PR body says `Closes #<n>`, maps each acceptance test to the test that covers it, lists what you ran and its result, and gives the licence and the reason for every new dependency. Report the PR URL."
   - For an `agent:content` issue, start a `curriculum-writer` agent instead with the same rules, then run `content-validator` on its branch before the review; the writer fixes what the validator reports.
   - When one finishes, start the next, so two run while work remains.
10. **Review every PR with a different agent.** When a PR is open, start a `reviewer` agent with: "Review PR #<p> for issue #<n> of luisfe-mt/weg." The reviewer only reads. Post its report on the PR yourself with `gh pr comment <p> --body-file <file>`.
    - If it asks for changes, send them to the same builder with `SendMessage` (it keeps its context and its worktree), let it push to the same branch, then review again. After two rounds that still fail, stop on that PR and say why in the summary.
    - If the PR changes `prompts/`, `evals/models.json` or `gold/`, also run `eval-runner` and commit the scoreboard on that branch; a role below its bar blocks the PR (CLAUDE.md test rules).
11. **Wait for CI.** Check each PR with `gh pr checks <p>`; a red check goes back to its builder like a review comment. Do not poll in a tight loop; check when a builder or reviewer finishes.

## Part 3: report

12. Add a second comment on the Sprint issue and give the same summary in the chat: for each issue, the PR link and its state (green and reviewed, waiting for changes, blocked and why), plus anything a builder reported outside its ticket. Propose new issues for those findings; do not create them without LuisFe's yes.

## Never

- Merge a pull request, approve one, or push to `main`. LuisFe merges the green PRs on Friday.
- Let the agent that wrote a change review it.
- Start building before LuisFe's "go", or widen an issue beyond its acceptance tests.
- Weaken, skip or delete a test to make a PR green.
