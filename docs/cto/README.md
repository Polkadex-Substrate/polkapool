# CTO coordination (Polkapool)

This folder is how the Group CTO and the Polkapool workstream stay in step. It is written for an agent or person of any vendor who has only this repository and GitHub.

Start with the [workstream guide](../../STARTUP.md). Check the
[project](https://github.com/orgs/Polkadex-Substrate/projects/50) and read
the issue and PR comments for current status. Update the issue with evidence,
blockers, owner and next action at each handoff. Verify its project fields. Use Project details > Add update at the end of each working block. Follow the [status template](../../STARTUP.md#6-report-to-the-cto).

## Reference material

- [Project details](https://github.com/orgs/Polkadex-Substrate/projects/50) for the standing README, status updates and closed `[Decision]` items
- [Historical decisions](DECISIONS.md)
- [Development and review process](DEVELOPMENT-PROCESS.md)
- [Technical decision log](../DECISIONS.md)
- [Historical issue map](https://github.com/Polkadex-Substrate/polkapool/issues/240)

## Urgent or blocked
Comment on the issue concerned, or open a new issue in the Project: what you need, from whom, by when. Do not wait for the end of the block. Nothing sensitive goes into an issue: the repository is public.

## Hard rules
1. [Decision #247](https://github.com/Polkadex-Substrate/polkapool/issues/247) authorizes this workstream to push tested branches, open PRs and merge them in Polkapool only. Complete the [review matched to risk](DEVELOPMENT-PROCESS.md#4-review-matched-to-risk), resolve review conversations and verify `ci-ok` on the current head under the [main branch rules](https://github.com/Polkadex-Substrate/polkapool/rules/26564134). Releases, deployments, signing, status file publication, infrastructure, account changes and external messages need separate authorization.
2. No credentials, keys, tokens, seed phrases or connection strings in any file, issue, comment or pull request. Say where a secret lives, never what it is.
3. Test and review by level, MONEY, NORMAL or LIGHT, as AGENTS.md defines them. MONEY is tests first: write the test, see it fail for the intended reason, then implement. Run `npm run check` (Node 22). Keep MONEY code at 100% coverage, all measured code at 90%, and add no ignore hints beyond the two AGENTS.md names. Tests never send real funds.
4. Plain hyphens only. No em or en dashes (a guard fails the build). Do not name an AI tool, model or reviewer in any repository file (a guard fails the build): write "the reviewer".
5. Merge with merge commits, never squash. Do not use the "Update branch" or "Resolve conflicts" buttons (docs/MAINTAINER-GUIDE.md 8.11).
6. Commands that change a server or an account are run by the CEO, not by an agent.
7. Everything in AGENTS.md stays in force, including the evidence you record in the pull request.
