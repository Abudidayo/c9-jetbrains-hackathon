# Testing

There is no app code yet, so the only check today is the restricted-data guard. It needs no GRID data:

```sh
python3 scripts/check_no_restricted_data.py --all
```

CI (`.github/workflows/ci.yml`) runs it on every push to `main` and every pull request. With the GRID data repo
present locally (`STL_DATA_DIR`), the same command also scans for real series IDs.

CI also runs the tests for the Junie review script (`docs/junie-review.md`):

```sh
python3 -m unittest discover -s scripts -p 'test_*.py'
```

## Rules

- Tests use invented data only; never commit a test fixture built from GRID data (`fixtures/synthetic/README.md`).
- Every count the app shows is worked out in one tested place (`docs/ARCHITECTURE.md`, "Numbers").
- Each Linear issue lists its own "Done when" checks. Cover them with tests in the same pull request.
- Test commands for the app are added here when the Foundation issue sets up the stack.
