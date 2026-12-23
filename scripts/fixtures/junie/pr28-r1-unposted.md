Review complete: Do not merge.

### Changes
- [P1] [web/src/api/schema.ts:58](https://github.com/Abudidayo/c9-jetbrains-hackathon/blob/1eaad3d0dd8ec3c5fd463f6d1af0d2ec72f38fb4/web/src/api/schema.ts#L58) - The routes are not connected to the web app. Add a game remains a placeholder, so coaches cannot check, import, track, open or remove games.
- [P2] [service/scouter/library.py:198](https://github.com/Abudidayo/c9-jetbrains-hackathon/blob/1eaad3d0dd8ec3c5fd463f6d1af0d2ec72f38fb4/service/scouter/library.py#L198) - Importing the invented sample while another collection is active labels its copy as local, breaking the sample-labeling hard rule.
- No code changes made.

### Verification
- Read-only review; no code was run.

### Notes
- Nits: None.
