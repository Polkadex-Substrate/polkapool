# Polkapool development process

How work moves from an idea to a deployed release, written so that a new agent
or person can pick up where the last one stopped. Read this with
`docs/cto/README.md` (daily routine and hard rules), `AGENTS.md` (test-first
rules) and `docs/MAINTAINER-GUIDE.md` section 8 (toolchain, commands, guards).
If this file and one of those disagree, those win; fix this file.

## 1. Roles

| Role | Does | Never does |
|---|---|---|
| CEO | Decides. Pushes branches, opens and merges pull requests, approves deploys, signs status files, sets live amounts. | |
| Maintainers (the CEO and the second maintainer) | Review and merge pull requests; own the UI issues assigned to them. | Merge their own unreviewed money-path change. |
| Lead | Plans each iteration, writes briefs, reviews every result against the code, keeps the Project and `docs/cto/STATUS.md` current, reports to the CEO. | Pushes, merges, deploys or signs. |
| Engineer | Builds one issue on one branch, test first. | Acts as the independent checker of its own work; settles a design or spend decision. |
| Checker | Independent review of work it did not write: reads the diff, runs the tests, tries to break the safety gates. | Fixes silently. |
| UX reviewer | Reviews screens against the written design spec and screenshots. | |
| Group CTO | Sets cross-project priorities; owns infrastructure (hosts, DNS, servers). Infrastructure changes go through it. | |

An agent that cannot push (for example one working in a sandbox) leaves
committed branches in the shared clone and hands the push to the CEO.

## 2. The backlog: GitHub Project "Polkapool Backlog"

https://github.com/orgs/Polkadex-Substrate/projects/50

- **Every new requirement, bug or decision is an issue** in this repository,
  added to the Project with a Priority, when it is found. Nothing lives only in
  a chat, a status file or someone's notes.
- **Fields.**
  - Status: Backlog, Ready, In progress, In review, Done.
  - Priority: Urgent, High, Medium, Low.
  - Iteration: two weeks, starting on a Monday (Iteration 1 was
    30 Nov to 13 Dec 2026).
- **Priority means.** Urgent: blocks the public testnet or is broken on it.
  High: needed for mainnet, or unblocks Urgent work. Medium and Low: later.
- **Planning.** Urgent items go into the current iteration if they can finish
  in it, otherwise the next. High items go into the current or next
  iteration. An item that depends on something unfinished goes into the
  iteration after that dependency.
- **Status moves with the work.** In progress when a branch exists; In review
  when the pull request is open; Done when it is merged (and deployed, if it
  ships). Pull requests say `Closes #n`.
- **Decisions for the CEO** are issues too (Urgent or High), with the options
  written out. The answer is recorded in the issue and then in
  `docs/DECISIONS.md`.
- **Views.** Current iteration, Next iteration, Prioritized backlog, Roadmap,
  In review, My items.
- **Trap.** In the table view, choosing the option a field already has clears
  the field. Check the current value before setting it.
- Nothing sensitive goes into an issue: no credentials, no server addresses
  or weaknesses, no people, no money movements (FROM-CTO standing
  instruction 2).

## 3. The cycle for one issue

1. **Pick** the highest priority item in the current iteration that is not
   blocked. Read the issue, `docs/cto/DECISIONS.md`, and search
   `docs/DECISIONS.md` for the area.
2. **Brief.** The Lead writes the goal, the files to read, what is already
   ruled out, the safety rules, the expected commits and the report format.
3. **Branch** from the current `main`: `fix/...`, `feat/...`, `docs/...`,
   `chore/...`. When an old branch must be replayed on a newer main, make a
   new branch with a `-2` suffix rather than rewriting the pushed one.
4. **Red commit:** tests only, and they fail for the intended reason. Say so
   in the report, with the failure count.
5. **Green commit:** code and documentation only, no test edits. If a fixture
   must change, that change belongs in the red commit.
6. **Checks:** `npm run check` (typecheck, build, tests with 100% coverage,
   guards) on Node 22 and npm 10.9. Browser tests (`npm run test:e2e`) run in
   CI or on a machine with Chromium. Report anything you could not run.
7. **Review.** The author self-reviews the complete branch diff against the
   intended base before every pull request, including docs-only PRs. Verify the
   acceptance criteria, failure paths, test evidence and commit order. Apply
   the same red and green cycle to each behavior fix found in review. Recheck
   the final diff and record the result and outstanding checks in the PR or
   CEO hand-off. Then obtain **independent review**, matched to risk (section 4).
   Independent findings are ranked
   High, Medium or Low, each with a file and line and a one-line fix.
8. **Fix round:** another red and green pair for the findings. For a safety
   gate, prove the test is real: remove the gate, see a test fail, restore it.
9. **Lead verification:** commit order, no test edits in green commits, no
   dashes or names, decision numbers unique, the branch diff matches the
   brief.
10. **Status:** a dated entry at the top of `docs/cto/STATUS.md` in the same
    branch (what shipped, what waits, on whom).
11. **CEO:** pushes, opens the pull request, CI runs, merges with a merge
    commit. Never squash; never the hosting site's "Update branch" or
    "Resolve conflicts" buttons (MAINTAINER-GUIDE 8.11). Conflicts are merged
    locally, checked with `npm run check`, then pushed.
12. **Release and deploy** per `docs/RELEASE.md`, then verify the live site
    (`scripts/release/verify-live.sh`). Close the issue.

## 4. Review matched to risk

| Change | Review |
|---|---|
| Amounts, signing, transaction tracking, the signed status file and kill switch, release and deploy scripts, anything that moves funds | Independent Checker, full review, mutation check of every gate; a second review before a production deploy |
| Screens and copy | UX reviewer against the design spec and screenshots, then a Checker for tests |
| Documentation only | Lead review |

A pull request from a maintainer gets the same review as any other.

## 5. Decision numbers

`docs/DECISIONS.md` takes the next free number, gap-free;
`test/guards/qualityDocs.test.ts` fails on a gap or a duplicate.

- Several branches can be open at once, so before taking a number search
  every open branch (`git grep -n "^NNN\. " <branch> -- docs/DECISIONS.md`)
  and the notes in `docs/cto/STATUS.md`.
- A branch whose number sits after a number another branch holds lists the
  held number in the guard test's `held` set, with a comment naming that
  branch. Remove it when the other branch merges.
- On a collision, renumber the branch that will merge later, before it
  merges. Never renumber an entry that is already on `main`.
- Record the intended merge order in `docs/cto/STATUS.md`. Both branches
  usually append to `docs/DECISIONS.md` and `docs/cto/STATUS.md`, so the
  second one to merge has a small conflict to resolve locally.

## 6. Scripts against live networks

- A script that could sign or send is a dry run by default. Sending needs an
  explicit flag, a cap that the CEO has set, every check passing, the signed
  status file allowing the action, and a typed confirmation.
- The CEO runs it on his own machine and pastes the output back. Give him one
  command he can copy and run, with public addresses already filled in.
- Keys come from a hidden prompt (or a variable set by a hidden prompt in a
  subshell), never from a file, an argument or the repository. Evidence
  files are ignored by git and never contain secrets.
- When a run fails, find the cause in the code and on chain before changing
  anything: a refusal by a safety check is usually the check working.

## 7. Releases, deploys and the status file

- Testnet: the GitHub Actions workflow "deploy-testnet" (manual button, CEO
  approval in the Environment "testnet") once its one-time setup is done
  (`docs/RELEASE.md` section 5b); until then, the deploy script from the
  CEO's Mac. Mainnet stays manual.
- The signed status file is the kill switch. Only the key holders sign it and
  only the CEO publishes it. A pre-signed halt file is kept ready.
- A deploy never needs a new status file (DECISIONS 262 and 263).

## 8. Reporting

- `docs/cto/STATUS.md`: updated at the end of every working block, newest
  first, under 40 lines.
- `docs/cto/FROM-CTO.md`: standing instructions; read first each day.
- Day-to-day notes and urgent questions: a comment on the issue concerned,
  or a new issue in the Project, so nobody waits for the end of a block
  (issue #145 was closed on 12 Dec).
- Findings about something outside this repository (a chain setting, a
  contract, infrastructure) go as a comment on the matching issue, with the
  evidence, and to its owner.

## 9. Stopping and resuming

Before stopping:

1. Every branch is committed. Nothing important is only in a scratch
   directory or a temporary worktree.
2. `docs/cto/STATUS.md` says which branches wait for a push, in which merge
   order, and what blocks each one.
3. The Project matches reality: status, priority and iteration on every item
   touched.
4. Open questions for the CEO are issues with the options written out.
5. Section 10 below is updated.

To resume: read `docs/cto/README.md`, then this file, then FROM-CTO,
and STATUS, then open the Prioritized backlog view and continue
with the highest priority item that is not blocked.

## 10. Where we left off (update on every hand-off)

As of 12 Dec 2026 (CEO): #214, #202, #204 and #200's Worker fix are merged and
live on testnet (v0.9.0-testnet and later). #157, the 7 green days, gates the
**mainnet launch only, not development**. Keep taking the highest ranked open
issue in the Project's "Prioritized backlog" view (Priority, then Rank),
including the Mainnet release milestone's preparation work, one issue per
branch. Skip an item only when something specific blocks it, and write that
reason on the issue. Track the daily check for #157 in PR #234. Decisions
291 to 293 belong to #228, #101 and #206. #208 takes 294. Carry its release
verification into the daily check as well. Keep the daily requirement for a
served signed status. #106 still needs an operator for the rollback drill.

The following is the 9 Dec hand-off. Subsequent updates are in STATUS.md.

Branches committed and pushed, waiting for pull requests, in this merge
order:

1. `fix/status-publish-readback-2` (#162, DECISIONS 272): status publish
   waits out the cached read back.
2. `fix/status-min-seq-2` (#161, DECISIONS 264): minimum status sequence in
   each release; review findings fixed.
3. `feat/s7-live-roundtrip-2` (#104, #168, DECISIONS 273 and 274): the
   scripted bridge round trip, dry run by default.

Blocked:

- Bridge moves on testnet: the Sepolia token contracts report a different
  bridge host from the app's configuration, so the app refuses moves in both
  directions. Details and the questions for the chain team are on #102. Once
  confirmed: update the host setting and its tests, release testnet, rerun
  the round trip.
- Round trip relayer check: the public Sepolia endpoint refuses log searches
  older than about 10,000 blocks; the check must read history in smaller
  pieces.
- Testnet faucet: `fix/faucet-direct` (#158, DECISIONS 278) calls the faucet
  host from the browser; it needs the nginx checklist in
  docs/TESTNET-FAUCET.md on the faucet server, an infrastructure change
  through the Group CTO, then a testnet release.
- Deploy from GitHub: needs the one-time setup (#163).

Waiting on the CEO: the round trip live cap per transfer, the PB-007 decisions
(#166), who leads development (#135), the USDT contract owner (#136), and the
mainnet price source and swap cap.

Owned by the second maintainer this iteration: #153, #154, #155.
