# Product

<!-- impeccable:product-schema 1 -->

## Name

Team Scouter.

## Platform

web

## Stack

React, TypeScript, Vite and Tailwind for the web app, and a Python service (FastAPI, uv, ruff, pytest) that reads the
match data and does all the counting (`docs/DECISIONS.md` D-024).

## Users

Coaches and analysts of professional VALORANT teams, preparing for an upcoming opponent or reviewing their own team.
Built for every professional team; Cloud9 is the demonstration case, not the only customer.

## Product Purpose

A scouting tool for the Cloud9 x JetBrains "Sky's The Limit" hackathon (VALORANT category). The coach adds games,
reviews each one, writes up an evaluation, and can ask an assistant questions that are answered only from the match
data.

## What is in it

- **My team** - the coach's own team and its games.
- **Library** - every game on this machine, as cards, with search and filters, and a way to add a game. My team and
  Library use the same game card.
- **Game review**, opened from a card:
  - **Replay** - the map, the round playing out, and tools to draw and mark on it.
  - **Utility** - where and when each ability is used. By ability only.
  - **Stats** - Duels and Economy.
  - **Heatmap** - where players were, and where the kills and deaths happened.
  - **Evaluations** - the coach's write-up: headings, text and camera snapshots, with a status shown on the game's
    card.
- **Little homie** - the assistant on the game review. It answers questions, points at rounds, draws on the map and
  can write a snapshot note. It can look at other games in the library when the question needs them, such as what a
  team usually does or how another team plays.

No screen for combos, lineups or first kills. Little homie can answer about ability order in its chat (D-038).

## Positioning

Every answer and number comes from the match data, and every answer links back to the rounds behind it. Little homie shows how many
rounds it looked at, says when the data cannot answer, and offers options instead of predictions.

## Operating Context

- The version that works on real match data runs on the coach's own machine, with a local model.
- For the submission there is also a public version that shows invented sample games only
  (<https://c9-team-scouter-demo.onrender.com>). Little homie runs on a hosted model there, for judges who sign in, and
  never sees match data (D-060).
- A packaged version judges can run on their own machine is planned, not built yet.

## Capabilities and Constraints

- Match data never enters the repository and never leaves the machine (`docs/DATA_LICENSING.md`).
- Sample screens use real team names, maps and agents with invented results, labelled as invented under About.
- A cast position is never drawn as a landing spot. A round outcome is never presented as caused by a habit.
- Little homie suggests and shows; nothing is saved without a click from the coach.
- The data has no continuous movement, ability landing spots, vision, comms or video.
- No jargon in the product UI.

Open decisions live on the big Linear issue they affect, under "Decide here".

## Evidence on Hand

- The clickable prototype with the agreed screens (private link, held by the team).
- `docs/research/assistant-harness.md` - how little homie works.
- `docs/DECISIONS.md`, `docs/DATA_LICENSING.md`.
- No user testimonials, customers or benchmarks exist; do not invent any.

## Product Principles

1. The data is the source of truth; nothing is shown that the data does not support.
2. Show the evidence: every claim opens the rounds behind it.
3. Say plainly when there is too little data.
4. Visuals before text.
5. Plain language a coach uses, not analyst jargon.
