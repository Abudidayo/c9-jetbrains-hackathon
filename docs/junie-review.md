# Junie pull request reviews

Junie reviews every pull request before it merges. A review runs when someone asks for it, not on every push, so a
pull request with several pushes costs one review.

## How to use it

1. When a pull request is ready, comment `/junie review` on it.
2. Within a minute an 👀 reaction shows the request was picked up. About five minutes later Junie's verdict appears as a comment: "Safe to merge", "Merge after fixes" or "Do not
   merge", with numbered findings and the cost.
3. After fixing, push and comment `/junie review` again. A re-review looks only at what changed since the last review
   and checks the earlier findings first.
4. Each pull request gets 2 rounds. After that, move what is left to a Linear follow-up, or comment
   `/junie review force` for one more round.

When the verdict is posted, the request gets a 👍. A 😕 means the run failed; the "Junie reviews" thread in T3 says why.

Pull requests that change only `.md` or `.txt` files get no Junie run. The merge gate still checks them.

## What happens behind the comment

```text
PR comment "/junie review"
  -> GitHub webhook (issue_comment, signed)
  -> T3 automation "Junie reviews" on Abudi's Mac (own thread, fresh session each run)
  -> scripts/junie_review.py prepare   brief from .junie/review-brief.md, the diff and the Linear issue
  -> scripts/junie_review.py run       Junie CLI in a throwaway checkout under ~/.cache/junie-review
  -> scripts/junie_review.py comment   verdict, findings and cost posted on the pull request
```

- Junie runs away from the licensed data repo, with `STL_DATA_DIR` unset, and is told never to open match data. It
  reviews code, the invented samples, tests and docs only.
- Junie doesn't check CI. The merge gate does.
- Each verdict comment carries a hidden record (`<!-- junie-review {...} -->`): the head commit, round, verdict,
  counts, model and credits. The next round, the gate and the build log all read it.
- Costs come from Junie's own usage report for that run, never from an estimate.

## Settings

The automation prompt starts with one line:

```text
Settings: account=abudi model=gpt-6.1-terra effort=high max_steps=60 max_rounds=2 tooling=origin/main
```

- `model` and `effort`: any id from `junie list-models`. `gpt-6.1-terra` at `high` is the model `mix.normal` uses.
- `account`: whose JetBrains AI credits pay. `abudi` uses the Junie login on Abudi's Mac. Any other name reads a Junie
  token from `~/.config/junie-review/<account>.token` (create it at https://junie.jetbrains.com/cli).
- `max_steps` caps how much one review can spend. `max_rounds` is the round cap.

To switch to Jessica's credits: save her token as `~/.config/junie-review/jessica.token`, then change `account=abudi`
to `account=jessica`. The verdict comment says whose credits paid and roughly how many are left on that account, so the
first run shows whether the switch worked.

Cost test on 2026-12-08, same brief, first version of PR #24 (it had 3 bugs that were later confirmed):

| Setting | Credits | Known bugs found | Verdict |
|---|---|---|---|
| `mix.normal`, effort high | 0.117 | 2 of 3, plus 4 other real gaps | Merge after fixes |
| `mix.normal`, effort low, plan mode | 0.137 | 1 of 3 | Merge after fixes; plan mode stops to ask about building |
| Claude Fable 5.2, effort low, eco | 0.934 | 0 of 3 | Safe to merge (wrong) |

## Merge gate

Once Junie's latest verdict is "Safe to merge":

1. Add the build-log rows and push them to the pull request:

   ```sh
   python3 scripts/junie_review.py log --pr <n>
   ```

   This writes one row per real Junie review of that pull request, from the review records: date, whose credits,
   model, findings, verdict and credits.

2. Run the gate on the new head and merge only when it says ready:

   ```sh
   GH_TOKEN=$(gh auth token -u Abudidayo) python3 scripts/junie_review.py gate --pr <n>
   ```

It is ready only when all three hold on the current head:

1. Junie's latest verdict is "Safe to merge" and it reviewed this head. A later commit that changes only
   `docs/build-log.md` still counts. Pull requests that change only `.md` or `.txt` files skip this check.
2. Every GitHub check passed or was skipped, and at least one passed. Pending checks are not green; run the gate again
   when they finish.
3. The data guard passes on the head. The gate runs its own copy of `scripts/check_no_restricted_data.py`, not the pull
   request's.

Only records posted by the automation's GitHub login count, so a comment written by hand can't fake a verdict.

## Setting it up on a Mac

1. Junie CLI signed in (T3 installs it under `~/.t3-custom/tools/junie`), `gh` signed in to an account that can see the
   repository, and Python 3.9 or newer.
2. Create a T3 automation with a webhook trigger and the prompt below. Filter it to `issue_comment` events, action
   `created`, pull request comments starting with `/junie review`, from the team's GitHub logins.
3. Add a repository webhook (Settings, Webhooks) for "Issue comments" that points at the automation's URL, using the
   same signing secret.

The automation prompt:

```text
Junie review for Team Scouter (docs/junie-review.md in the repository).
Settings: account=abudi model=gpt-6.1-terra effort=high max_steps=60 max_rounds=2 tooling=origin/main

A GitHub webhook started this run because someone commented on a pull request in Abudidayo/c9-jetbrains-hackathon.
T3 fills in: pull request {{body.issue.number}}, comment id {{body.comment.id}}, commenter {{body.comment.user.login}}.
If any of those still shows double braces, the webhook data did not arrive: report that here and stop, without guessing.
The script reads the comment itself and checks that it is exactly "/junie review" or "/junie review force".

1. Setup. Run `export GH_TOKEN=$(gh auth token -u Abudidayo)` in every shell and pass `-R Abudidayo/c9-jetbrains-hackathon`
   to gh. Never switch the active gh account. The tooling checkout is ~/.cache/junie-review/tooling. If it is missing,
   create it with `git -C <main checkout> fetch --quiet origin` and
   `git -C <main checkout> worktree add --detach ~/.cache/junie-review/tooling <tooling>`. Then, inside
   it, run `git fetch --quiet origin` and `git checkout --quiet --detach <tooling>`. Run every command below from it.
   Then run `python3 scripts/junie_review.py react --pr <n> --comment-id <comment id>` so the commenter sees an 👀.
2. Linear issue. Read the pull request's title and branch with gh. If they name a Linear key like C9-36, read that
   issue with the Linear tools and write its title and description, unchanged, to
   ~/.cache/junie-review/pr-<n>/issue.md.
3. Run `python3 scripts/junie_review.py prepare --pr <n> --comment-id <comment id> --max-rounds <max_rounds>`, adding
   `--issue-file <that file>` when you wrote one.
4. If its status is "not-a-request", reply here with one line and stop. If it is anything else but "ready", run
   `python3 scripts/junie_review.py comment --state <folder>/state.json` and the react command with `--status done`,
   reply here with one line, and stop.
5. Run `python3 scripts/junie_review.py run --state <folder>/state.json --model <model> --effort <effort>
   --max-steps <max_steps> --account <account>`. It takes several minutes: run it in the background and wait for it,
   allowing up to 30 minutes.
6. Read <folder>/result.json. If the verdict is "Unclear", or the text quotes values from real match data, post
   nothing and report it here. Otherwise run `python3 scripts/junie_review.py comment --state <folder>/state.json`.
7. Run `python3 scripts/junie_review.py react --pr <n> --comment-id <comment id> --status done`, then reply here with
   one line: pull request, verdict, findings, credits, credits left.

Rules: never open, list or read licensed match data (data/, ../stl-hackathon-2026-grid-starter, STL_DATA_DIR). Don't
edit code, commit, push, merge or message anyone. If a step fails, post nothing on the pull request, run the react
command with `--status failed`, and report the error here.
```
