# Polkapool workstream startup

Start here on a fresh checkout, after a pause or when taking over from another
maintainer. The [Polkapool project](https://github.com/orgs/Polkadex-Substrate/projects/50)
holds the queue and the handoff. The linked issue holds acceptance criteria,
decisions still needed, evidence and the next action. Code, tests and merged
technical decisions live in this repository.

For another workstream, use its own repository instructions, project, CI and
authorization. Link cross-project dependencies in both directions. Put each
task on the owning team's board once. A request for evidence belongs on the
existing issue when possible.

## 1. Resume before starting anything new

1. Each working day, read [AGENTS.md](AGENTS.md). Open
   [Project 50](https://github.com/orgs/Polkadex-Substrate/projects/50),
   choose **Project details** and read the **README** for standing instructions.
   Read the latest status update, current items and new comments. Check closed
   `[Decision]` items for answers and the [technical log](docs/DECISIONS.md)
   for implementation choices.
2. Read the issue's latest comments and linked PRs. Inspect the actual head,
   review threads, check results, merge commit and any required release evidence.
   Check existing worktrees before switching branches. Preserve unrelated work.
3. Resume unfinished reviews, fixes or conflicting branches first. Compare the
   current and next iterations with the
   [prioritized backlog](https://github.com/orgs/Polkadex-Substrate/projects/50/views/3).
   Pick the highest actionable priority, then the lowest rank. Check dependencies
   and ownership. A stale card alone is insufficient reason to reimplement a fix.
4. For a blocker, record the missing evidence or decision, responsible role,
   deadline if known and what can proceed. Continue the next actionable item.
   The [testnet gate](https://github.com/Polkadex-Substrate/polkapool/issues/157)
   governs mainnet launch. Read its current criteria before claiming readiness.

```sh
git status --short --branch
git worktree list
git fetch origin --prune
git log -5 --oneline origin/main
bash scripts/check-runtime.sh
```

If the checkout cannot reach GitHub, verify the current revision through
authorized GitHub access. If project fields are unavailable through the CLI,
use the signed-in project UI and read the saved values back. Record any
remaining gap. Never guess a priority, assume a write succeeded or copy a
credential into a command, file or issue.

## 2. Plan one issue

Search open and closed issues first. Describe the user-visible outcome,
acceptance tests, dependencies, owner and limits. Check the issue appears in
Project 50 and set its priority. Preserve assignments and record the agreed
rank and iteration. Check the Project README for the current definitions.

| Priority | Use |
| --- | --- |
| Urgent | Deadline within seven days or live risk to funds, uptime or security |
| High | Blocks launch or another workstream |
| Medium | Planned work |
| Low | Optional improvement |

Use `[CTO]` for process and cross-project instructions. For an open decision,
create a prioritized `[Decision] ...` item with the options and a recommendation.
Check for an existing item first. Record the CEO's answer as a comment and
close the item. Closed decision items are the decision record. Track any
implementation in its own linked issue.

Project membership is private but repository issues and comments are public.
Give the CEO private findings directly for private tracking. Never post names,
prices, server addresses, security weaknesses or money movements on public
issues. Never paste credentials into any record.

| Project status | Evidence |
| --- | --- |
| Backlog | Scope captured, possibly blocked or unscheduled |
| Ready | Criteria and inputs available |
| In progress | Active branch or remaining acceptance work, named next step |
| In review | Linked PR under review or a result awaiting verification |
| Done | All criteria met, including required rollout and live evidence |

### Coordinate overlapping work

1. Before writing code, recheck the issue's timeline, linked branches, open
   PRs and recent merges. Look for the issue number and the affected feature.
   A PR can arrive before the project card changes.
2. Before starting a branch, leave one public-safe note on the issue with
   the proposed branch, acceptance criteria and next check. Read it back
   alongside any concurrent updates. Resolve overlapping claims before
   coding. Preserve the active branch, assignee and review status. Review
   existing work or take only uncovered criteria. For an unclaimed item,
   set the current iteration and **In progress** on the project and verify
   both fields.
3. Recheck the timeline before opening a PR and again before merging. If
   someone else covered the same criteria, verify their change on the latest
   main or review their PR. Keep only uncovered cases in a follow-up. Link
   the two PRs and state which must merge first.
4. When a PR lands during verification, test the combined result. If any
   required evidence is missing, keep the issue open, record the remaining
   checks and put the card in the matching status. Replace the branch note
   with the handoff in section 5 when possible.

Use one branch per issue from current main. For a dependency, state the
base and merge order on both issues. Keep old product identifiers searchable
via the [issue map](https://github.com/Polkadex-Substrate/polkapool/issues/240).
The dated roadmap and test records describe previous work.

## 3. Build and test

Use Node 22.12 or later within Node 22 and npm 10.9.x.
See [checkout setup](docs/STARTUP.md) for runtime and worktree troubleshooting.
Run the following in the intended checkout. Install dependencies on a fresh
checkout. Pick a branch name that identifies the issue.

```sh
git switch -c fix/issue-number-short-description origin/main
npm ci --ignore-scripts
```

1. Set the level of the change: MONEY, NORMAL or LIGHT, as
   [AGENTS.md](AGENTS.md#the-three-levels) defines them. The highest level
   touched counts. If unsure, go one level up.
2. For MONEY, write the failing test first, commit it alone, then make the
   smallest change that passes in a separate commit, also for review findings.
   For NORMAL, add tests for the main behaviour and the likely failures in the
   same pull request. For LIGHT, check the links or look at the screen at
   desktop and phone width; no new tests.
3. Test normal use and failure paths. Include keyboard, small screens and
   enlarged text for UI. For transaction flows include cancellation, account
   changes, stale reads, uncertain outcomes and reload recovery. Use fixtures.
   Never sign or send real funds in tests. Keep visible copy in src/copy/en.ts.
4. Run all applicable checks. Record exact counts and any environment failures.
   Keep the coverage gates and all socket tests enabled. For a safety check,
   remove it locally, observe the test fail, then restore it and rerun. Run the
   affected tests while working and the full suite once at the end.

```sh
git diff --check origin/main...HEAD
git log --oneline origin/main..HEAD
git diff origin/main...HEAD
npm run check
npm run test:e2e
```

## 4. Review and merge

- Review the full diff against the intended base and every acceptance criterion.
  Check regressions, error paths, permissions, missing tests and documentation,
  and for MONEY the commit order. Fix findings in one round. Request the
  [risk-appropriate independent review](docs/cto/DEVELOPMENT-PROCESS.md#4-review-matched-to-risk).
  A self-review and a passing workflow are separate from independent review.
- With authorization, push the branch and open a PR. Include the level
  with a one-line reason, issue links, test results (red and green for MONEY),
  self-review findings, remaining gaps and the exact revision tested. Use `Closes #n` only if merge completes every
  criterion. Use `Refs #n` for staged work, especially live verification.
- Recheck open review threads and the latest head. Resolve conflicts locally,
  preserve both sets of changes, rerun checks and review again. Use the next
  free technical decision number. Keep earlier merged numbers unchanged.
- In an authorized merge run, merge eligible PRs as they pass. Require the
  current head's expected checks, including the CI gate, and honor repository
  protections. Inspect skipped jobs against the workflow's scope. Use a merge
  commit and check the expected head. Verify the merge SHA on main. Record a
  permission or review blocker on the issue and continue independent work.
- Merge authority covers the repository only. Deployments, infrastructure or
  account changes, signing, publishing a status file, real transfers and live
  external reports each need separate authorization. See the
  [release procedure](docs/RELEASE.md) for operator work.

## 5. Hand off in the project

Reconcile the card whenever work changes and at the end of each block.
Update an existing handoff when nothing new would be learned from another
comment. Use a concise issue comment such as the following.

> **Evidence**  PR link, tested head, merge SHA if merged, test counts and any
> live evidence required or still missing.
>
> **Next**  One action, responsible role, dependencies and due date if known.
>
> **Blocked**  Specific decision or access needed, options and what can continue.

Keep issues public-safe. Omit credentials, unpublished security details,
private infrastructure, personal data and transaction details. Verify priority,
iteration and status after saving. Keep partial work open. Review the next
ranked item and repeat.

## 6. Report to the CTO

At the end of every working block or handoff, open **Project details**, select
**Add update** and publish one project status update. Verify that it appears
under **Status updates**. This is separate from the issue comments. Include
each of these fields, writing "None known" where appropriate.

- **Shipped** - PR links and verified scope. Distinguish merged code from a live release.
- **In progress** - issue, branch or PR, current check and next action.
- **Blocked** - dependency, responsible role and what will unblock it.
- **CEO decisions** - links to the open decision items and the requested answer.
- **Next 14 days** - dates and owners for known deadlines. Label iteration
  boundaries separately from delivery commitments.

If you lack write access, report the specific unrecorded update to the owner.
When no actionable work remains, report what is complete, outstanding owners
and the conditions for resuming. The next workstream starts with the Project
README, its latest update and the linked issues.
