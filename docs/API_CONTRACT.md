# API contract

**Status: empty on purpose.** The earlier draft described the Motif Scout pattern API and was removed with it.

The contract for Team Scouter is written as part of the Foundation issue in Linear, starting with "Read match data on
this machine". Each later issue that adds a call (game import, saved work, the numbers, little homie's tools) adds it
here in the same pull request.

## Rules the contract must keep

- Local mode only binds to `127.0.0.1`.
- Shared types are defined once and used by both the backend and the web app. No second schema.
- Every result that holds a count says which rounds and games it was counted over.
- Missing data is `null` with a reason, never `0`.
- A position for an ability is where it was cast. There is no field for where it landed.
- After the contract is first agreed, a change goes through a pull request that updates this file, the backend models
  and the web app types together.
