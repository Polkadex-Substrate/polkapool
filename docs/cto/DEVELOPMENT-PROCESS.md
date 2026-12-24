# Polkapool development process

How work moves from an idea to a deployed release, written so that a new agent
or person can pick up where the last one stopped. Read this with
`docs/cto/README.md` (daily routine and hard rules), `AGENTS.md` (the three
levels: MONEY, NORMAL and LIGHT) and `docs/MAINTAINER-GUIDE.md` section 8 (toolchain, commands, guards).
If this file and one of those disagree, those win; fix this file.

## 1. Roles

| Role | Does | Never does |
|---|---|---|
| CEO | Decides product policy, approves deployments, signs status files and sets live amounts. | |
| Maintainers | Review and merge eligible pull requests and own assigned issues. | Merge an unreviewed money-path change or bypass protection. |
| Lead | Plans iterations, reviews results, keeps Project items current and reports to the CEO. | Counts self-review as independent review or uses merge authority for deployments or signing. |
| Engineer | Builds one issue on one branch, tested as its level asks. | Acts as the independent checker of its own work; settles a design or spend decision. |
| Checker | Independent review of work it did not write: reads the diff, runs the tests, tries to break the safety gates. | Fixes silently. |
| UX reviewer | Reviews screens against the written design spec and screenshots. | |
| Group CTO | Sets cross-project priorities; owns infrastructure (hosts, DNS, servers). Infrastructure changes go through it. | |

Under [decision #247](https://github.com/Polkadex-Substrate/polkapool/issues/247),
the Polkapool workstream can push tested branches, open PRs and merge them
in this repository. This authority is specific to Polkapool. Releases,
deployments, signing, publishing status files, infrastructure, account
changes and external messages require separate authorization.

## 2. The backlog: GitHub Project "Polkapool Backlog"

https://github.com/orgs/Polkadex-Substrate/projects/50

- **Every public-safe requirement, bug or decision is an issue** in this repository,
  added to the Project with a Priority, when it is found. Nothing lives only in
  a chat, a status file or someone's notes.
- **Fields.**
  - Status: Backlog, Ready, In progress, In review, Done.
  - Priority: Urgent, High, Medium, Low.
  - Iteration: two weeks, starting on a Monday (Iteration 1 was
    30 Nov to 13 Dec 2026).
- **Priority** follows the Project README. See the [startup guide](../../STARTUP.md#2-plan-one-issue).
- **Planning.** Urgent items go into the current iteration if they can finish
  in it, otherwise the next. High items go into the current or next
  iteration. An item that depends on something unfinished goes into the
  iteration after that dependency.
- **Status moves with the work.** In progress when a branch exists; In review
  when the pull request is open; Done when it is merged (and deployed, if it
  ships). Use `Closes #n` only for complete scope and `Refs #n` for partial work.
- **Decisions for the CEO** use a prioritized `[Decision]` item with options
  and a recommendation. Record the answer as a comment and close the item.
  Use `[CTO]` for process and cross-project instructions.
- **Views.** Current iteration, Next iteration, Prioritized backlog, Roadmap,
  In review, My items.
- **Trap.** In the table view, choosing the option a field already has clears
  the field. Check the current value before setting it.
- Nothing sensitive goes into an issue: no credentials, no server addresses
  or weaknesses, no people, prices or money movements. See the Project README.

## 3. The cycle for one issue

1. **Pick** the highest priority item in the current iteration that is not
   blocked. Read the issue and closed `[Decision]` items, then search
   `docs/DECISIONS.md` for the area.
2. **Brief.** The Lead writes the goal, the files to read, what is already
   ruled out, the level (MONEY, NORMAL or LIGHT), the safety rules and the
   report format. Keep it short, with exact file paths and one deliverable.
3. **Branch** from the current `main`: `fix/...`, `feat/...`, `docs/...`,
   `chore/...`. When an old branch must be replayed on a newer main, make a
   new branch with a `-2` suffix rather than rewriting the pushed one.
4. **Red commit:** required for MONEY only. Tests only, and they fail for the
   intended reason. Say so in the pull request, with the failure count.
   First assert that a new export exists (e.g. `expect(typeof imageText).toBe('function')`) so a missing export fails the assertion before the test calls it.
5. **Green commit:** for MONEY, code and documentation only, no test edits. If a
   fixture must change, that change belongs in the red commit. For NORMAL, code
   and tests can share commits. LIGHT needs no new tests.
6. **Checks:** `npm run check` (typecheck, build, tests with
   coverage, guards) on Node 22 and npm 10.9. Browser tests (`npm run test:e2e`) run in
   CI or on a machine with Chromium. Report anything you could not run.
7. **Review.** The author self-reviews the complete branch diff against the
   intended base before every pull request, including docs-only PRs. Verify the
   acceptance criteria, failure paths and test evidence, and for MONEY the commit
   order. For MONEY apply the red and green cycle to each fix found in review. Recheck
   the final diff and record the result and outstanding checks in the PR or
   issue handoff. Then obtain **independent review**, matched to risk (section 4).
   Independent findings are ranked
   High, Medium or Low, each with a file and line and a one-line fix.
8. **Fix round:** one per pull request. A second only for a blocker or a High
   finding; other findings go to the backlog. For a safety
   gate, prove the test is real: remove the gate, see a test fail, restore it.
9. **Lead verification:** commit order, no test edits in green commits, no
   dashes or names, decision numbers unique, the branch diff matches the
   brief.
10. **Status:** update the project issue with evidence and the next owner.
11. **Merge.** Push the tested branch and open a PR against `main`. Follow the
    [active rules](https://github.com/Polkadex-Substrate/polkapool/rules/26564134)
    and complete the review in section 4 even when GitHub requires no approvals.
    Resolve all review conversations and verify `ci-ok` passed for the current head.
    Check the workflow scope before accepting skipped jobs. After any new
    commit, recheck the diff, reviews and CI. Use a merge commit with the
    expected head SHA and verify the merge on `main`. Do not squash or use
    the site's "Update branch" or "Resolve conflicts" buttons. Resolve conflicts
    locally, rerun `npm run check` and push the result (Maintainer Guide 8.11).
    Never bypass protection, force push or delete `main`. If blocked, record
    the missing requirement and next owner on the issue and continue other work.
12. **Release and deploy** only when separately authorized. The operator follows
    `docs/RELEASE.md` and verifies the live site. Close the issue when its own
    acceptance evidence is complete.

## 4. Review matched to risk

| Level (AGENTS.md) | Review |
|---|---|
| MONEY | A separate full review by a senior reviewer, with a mutation check of every gate; a second review before a production deploy |
| NORMAL | One review by someone who did not write the code |
| LIGHT | None beyond the author's check at desktop and phone width. New screens still get a UX review against the design spec |

The reviewer can raise the level.

A pull request from a maintainer gets the same review as any other.

## 5. Decision numbers

`docs/DECISIONS.md` takes the next free number, gap-free, in one to three lines;
`test/guards/qualityDocs.test.ts` fails on a gap or a duplicate.

- Several branches can be open at once, so before taking a number search
  every open branch (`git grep -n "^NNN\. " <branch> -- docs/DECISIONS.md`)
  and the issues tracking open decisions.
- A branch whose number sits after a number another branch holds lists the
  held number in the guard test's `held` set, with a comment naming that
  branch. Remove it when the other branch merges.
- On a collision, renumber the branch that will merge later, before it
  merges. Never renumber an entry that is already on `main`.
- Record the merge order on the related issues. Recheck numbering against
  the latest main and other open PRs when integrating branches.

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

## 8. Reporting and resuming

Read the Project README in Project details daily. At the end of every work
block, use Add update and the [status template](../../STARTUP.md#6-report-to-the-cto).
Put handoffs, blockers,
evidence, merge order and decisions needed on the linked project issues.
Check the saved priority, status, rank and iteration. Link dependencies
to the owning workstream. Read the issue history and compare it with
current code and checks before starting more work.
