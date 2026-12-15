# Junie pull request reviews

Junie reviews every pull request before it merges. A review runs when someone asks for it, not on every push, so a
pull request with several pushes costs one review. It runs on GitHub Actions, so it works for everyone at any time.

## How to use it

1. When a pull request is ready, comment exactly `/junie review` on it.
2. Within a minute an 👀 reaction shows the request was picked up. A few minutes later Junie's verdict appears as a
   comment: "Safe to merge", "Merge after fixes" or "Do not merge", with numbered findings and the cost.
3. After fixing, push and comment `/junie review` again. A re-review looks at the pull request's whole diff against
   `main` and checks the earlier findings first. Merging `main` into the branch doesn't add `main`'s changes to it.
4. Each pull request gets 2 rounds. After that, move what is left to a Linear follow-up, or comment
   `/junie review force` for one more round.

When the verdict is posted, the request gets a 👍. A 😕 means the run failed; the "Junie review" run in the Actions tab
says why. "Failed to build 'issue.md.junie_standalone'" with "Failed to authenticate" means Junie rejected the key:
renew the `JUNIE_API_KEY` secret (see Settings).

Only comments from Abudidayo and Jessicacat0305 start a review. Pull requests that change only `.md` or `.txt` files get
no Junie run, and the merge gate still checks them. Junie reviews against the pull request description, so say there
what the Linear issue asks for.

## What happens behind the comment

```text
PR comment "/junie review"
  -> .github/workflows/junie-review.yml (issue_comment, on GitHub's runner)
  -> scripts/junie_review.py prepare   brief from .junie/review-brief.md, the diff and the pull request description
  -> scripts/junie_review.py run       Junie CLI in a throwaway checkout of the pull request
  -> scripts/junie_review.py comment   verdict, findings and cost posted on the pull request
```

- Junie doesn't check CI. The merge gate does.
- Each verdict comment carries a hidden record (`<!-- junie-review {...} -->`): the head commit, round, verdict,
  counts, model and credits. The next round, the gate and the build log all read it. Only records posted by
  `github-actions[bot]` count, so a comment written by hand can't fake a verdict.
- Costs come from Junie's own usage report for that run, never from an estimate.

### Safety

- `issue_comment` always runs the workflow and the scripts from `main`, never the pull request's copy. A pull request
  that changes them is reviewed with the old ones, and its changes take effect only after merge.
- The pull request is fetched as data into a throwaway checkout. Junie runs there without `--trust-project`, so it sets
  the checkout's `.junie` folder aside (config, MCP servers, skills, guidelines). The guidelines come from `main`.
- Junie is told to read the code and never run it, and to use only read-only commands. That is an instruction, not a
  sandbox: the runner itself is the boundary.
- The Junie key is only in the step that runs Junie, which has no GitHub token. The GitHub token is only in the steps
  that never touch the pull request's code, and the checkout keeps no credentials.
- There is no match data on the runner. The data guard runs on the head before anything is sent to Junie, and a head
  that fails it is not reviewed. Junie is told never to read `data/` or anything outside the checkout.
- Pull requests from forks are skipped.

## Settings

Change these under Settings > Secrets and variables > Actions > Variables. No edit to the workflow is needed.

| Variable | Default | What it does |
|---|---|---|
| `JUNIE_ACCOUNT` | `abudi` | Whose credits pay: `abudi` uses secret `JUNIE_API_KEY`, `jessica` uses `JUNIE_API_KEY_JESSICA` |
| `JUNIE_MODEL` | `gpt-6.1-terra` | Any id from `junie list-models`. `gpt-6.1-terra` at `high` is what `mix.normal` uses |
| `JUNIE_EFFORT` | `high` | Reasoning effort |
| `JUNIE_MAX_STEPS` | `60` | Caps how much one review can spend |
| `JUNIE_MAX_ROUNDS` | `2` | Round cap per pull request |

To switch to Jessica's credits, add her key as the secret `JUNIE_API_KEY_JESSICA` and set the variable
`JUNIE_ACCOUNT` to `jessica`. The verdict comment says whose credits paid and roughly how many are left on that
account, so the first run shows whether the switch worked.

The Junie CLI version is pinned in the workflow with its published checksum. To update it, take the newest
`linux-amd64` entry from https://raw.githubusercontent.com/jetbrains-junie/junie/main/update-info.jsonl and change
`JUNIE_VERSION` and `JUNIE_SHA256`.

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

2. From an up-to-date `main` checkout, run the gate on the new head and merge only when it says ready:

   ```sh
   GH_TOKEN=$(gh auth token -u Abudidayo) python3 scripts/junie_review.py gate --pr <n>
   ```

It is ready only when all three hold on the current head:

1. Junie's latest verdict is "Safe to merge" and the pull request still makes the changes Junie reviewed.
   Merging `main` into the branch and updating `docs/build-log.md` are fine. The gate compares the current branch
   with the result of applying the reviewed changes to the version of `main` the branch includes. If Git can't
   apply those changes cleanly, ask for another review. Pull requests that change only `.md` or `.txt` files skip
   this check.
2. Every GitHub check passed or was skipped, and at least one passed. Pending checks are not green; run the gate again
   when they finish.
3. The data guard passes on the head. The gate runs its own copy of `scripts/check_no_restricted_data.py`, not the pull
   request's, and hides series IDs in what it prints.

## Setting it up

Add one repository secret under Settings > Secrets and variables > Actions > Secrets:

```
JUNIE_API_KEY=<Abudi's Junie token from https://junie.jetbrains.com/cli>
```

For Jessica's credits, also add `JUNIE_API_KEY_JESSICA` (see Settings above).

The workflow runs from `main`, so it starts working once this file is merged. To check it, comment `/junie review` on an
open pull request and watch the "Junie review" run in the Actions tab.

To run a step by hand on a Mac (for example to debug), the script needs `gh` signed in, the Junie CLI on `PATH` or in
`JUNIE_BIN`, and Python 3.9 or newer. `python3 scripts/junie_review.py --help` lists the steps.
