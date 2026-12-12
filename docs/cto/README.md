# CTO coordination (Polkapool)

This folder is how the Group CTO and the Polkapool workstream stay in step. It is written for an agent or person of any vendor who has only this repository and GitHub.

## Who is who
- The Group CTO is a coordinating role for the CEO across the group's projects. It sets priorities, reviews work and records decisions. It does not build in this repository.
- The CEO decides. Only the CEO approves a merge, a release, a deploy, a signature, or anything posted or sent outside the team.
- You are the Polkapool workstream: you build and fix in this repository, in small pull requests.

## Where things are
| What | Where |
|---|---|
| Backlog (every item has a priority) | https://github.com/orgs/Polkadex-Substrate/projects/50 |
| Standing instructions and notes from the CTO | docs/cto/FROM-CTO.md |
| Decisions that bind this workstream | docs/cto/DECISIONS.md |
| Your status | docs/cto/STATUS.md |
| Day-to-day notes and urgent questions | a comment on the issue concerned, or a new issue in the Project |
| How work moves from issue to release, and where we left off | docs/cto/DEVELOPMENT-PROCESS.md |

Every backlog item goes into the Project, with a priority, when you find it. Status files hold state; the Project holds the backlog. docs/PRODUCT-BACKLOG.md still records sprint evidence as AGENTS.md rule 7 requires, until the CEO says otherwise.

## Start of each working day, in this order
On your first day, and after each hand-off, read docs/cto/DEVELOPMENT-PROCESS.md first (section 10 says where work stopped).

1. docs/cto/FROM-CTO.md (standing instructions first, then new dated entries).
2. docs/cto/DECISIONS.md.
3. Then pick work from the Project's Prioritized backlog view, highest priority and rank first, and read new comments on the issues you take.

## End of each working block
Update docs/cto/STATUS.md: newest entry first, dated, the file under 40 lines (fold old entries into one line each; git history keeps the rest). Each entry says what shipped, what is in progress, what is blocked and on whom, what decisions the CEO must make, and deadlines in the next 14 days.
Make the update in the same pull request as the work, or in a docs-only pull request. Do not leave it for later.

## Urgent or blocked
Comment on the issue concerned, or open a new issue in the Project: what you need, from whom, by when. Do not wait for the end of the block. Nothing sensitive goes into an issue: the repository is public.

## Hard rules
1. Nothing goes live, is merged, posted, signed or sent without the CEO. This includes testnet and mainnet deploys and publishing a signed status file.
2. No credentials, keys, tokens, seed phrases or connection strings in any file, issue, comment or pull request. Say where a secret lives, never what it is.
3. Tests first, as AGENTS.md requires: write the test, see it fail for the intended reason, then implement. Run `npm run check` (Node 22). Keep coverage at 100% and add no ignore hints beyond the two AGENTS.md names. Tests never send real funds.
4. Plain hyphens only. No em or en dashes (a guard fails the build). Do not name an AI tool, model or reviewer in any repository file (a guard fails the build): write "the reviewer".
5. Merge with merge commits, never squash. Do not use the "Update branch" or "Resolve conflicts" buttons (docs/MAINTAINER-GUIDE.md 8.11).
6. Commands that change a server or an account are run by the CEO, not by an agent.
7. Everything in AGENTS.md stays in force, including the evidence you record in the pull request.
