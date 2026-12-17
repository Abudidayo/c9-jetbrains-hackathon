Review verdict: Merge after fixes.

### Changes
- [P1] service/scouter/app.py:65 - The app never calls the new endpoints, so the coach's team and work cannot be saved or restored.
- [P2] service/scouter/store.py:97 - The Library does not display saved evaluation statuses.
- [P2] service/scouter/store.py:129 - There is no Library removal flow or confirmation before deleting saved work.

### Verification
- Read the diff and relevant files; tests were not run as requested.
