# Starting a local checkout

For issue selection, review, merging and handoffs start with the [workstream guide](../STARTUP.md).

Run these commands inside the checkout you intend to use. Check the selected
runtime before asking npm to install anything:

```sh
bash scripts/check-runtime.sh &&
npm ci --ignore-scripts &&
npm run check &&
npm run dev
```

Open the address printed by Vite. The check accepts Node 22.12 or newer within
Node 22 and npm 10.9.x, matching the package engine requirements. It prints the
executable paths, preserves startup errors, and stops without modifying your
machine. It does not verify dependencies, chain connectivity or wallet readiness.
Use `npm run diagnose` and `npm run diagnose:bridge` for network diagnostics.

## Branch is already used by a worktree

Git permits a branch to be checked out in only one worktree. This is normal
when development uses a separate directory. Find the checkout:

```sh
git worktree list
```

Change directory to the path shown alongside the desired branch. Then run:

```sh
git status --short &&
git branch --show-current &&
git pull --ff-only
```

Review any local changes before updating. Use that directory to run the app;
do not force the same branch into a second worktree or delete a worktree to
resolve this message. A failed `git switch` leaves you on your original branch.
An “Already up to date” message afterward refers to that original branch.

## Node aborts with a missing Homebrew library

`dyld: Library not loaded: ...libsimdjson...` means Node failed before npm or
the app started. Reinstalling app dependencies or changing the testnet URL
cannot repair the runtime. Select a working supported Node installation by
putting its `bin` directory first on PATH, then rerun the shell check. If you
manage Node through a version manager, activate Node 22 there instead.

A temporary Node installation under `/tmp` can unblock a session, but may be
removed by the operating system. Do not depend on that path for permanent setup.
Repair the Homebrew installation through your normal package-management process
if you want to keep using it. Do not symlink a differently versioned library to
the missing name; that does not establish binary compatibility.

## npm version is unsupported

Only after Node and npm can start, select the supported npm line:

```sh
npm install -g npm@10.9 &&
bash scripts/check-runtime.sh
```

The check never automatically installs npm, modifies PATH, or selects a
checkout. Keep the printed paths when reporting another startup failure.
