Review found two open parser bugs. Round 4 findings 1-4 are fixed.

### Changes
- [P2] [scripts/junie_review.py:121](https://github.com/Abudidayo/c9-jetbrains-hackathon/blob/a2a590c473fcca46bff74a45f7fc3b60503d3e7e/scripts/junie_review.py#L121) - A nit quoting `Verdict` + `: Safe to merge.` is accepted as the verdict even when the reply has no verdict, so an incomplete review can be approved.
- [P2] [scripts/junie_review.py:132](https://github.com/Abudidayo/c9-jetbrains-hackathon/blob/a2a590c473fcca46bff74a45f7fc3b60503d3e7e/scripts/junie_review.py#L132) - A nit quoting `Verdict` + `: Safe to merge.` ends the nit count early, so it and later nits are not recorded.

### Verification
- Read-only review; no code was run. Nits: None.
- Verdict: Merge after fixes
