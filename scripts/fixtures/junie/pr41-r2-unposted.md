Merge after fixes. Round 1 findings 1, 2, and 3 are fixed.

### Changes
- [P2] [web/src/review/stats/DuelsView.tsx:84](https://github.com/Abudidayo/c9-jetbrains-hackathon/blob/e54291ef38947aa173cf4c352f16c36611ea106d/web/src/review/stats/DuelsView.tsx#L84) - With the missing round start used in the test, "Watch from the start" selects the right round but shows a start-time error instead of the replay. The test does not check that the map opens.
- [P2] [web/src/review/stats/stats.css:48](https://github.com/Abudidayo/c9-jetbrains-hackathon/blob/e54291ef38947aa173cf4c352f16c36611ea106d/web/src/review/stats/stats.css#L48) - The pinned player column can hide keyboard focus. In a five-a-side grid at 375 px, scroll all the way right and Shift-Tab from the fourth opponent cell to the third. The third cell is inside the scroll area but behind the pinned column.
- [P2] [web/src/review/stats/DuelsView.tsx:223](https://github.com/Abudidayo/c9-jetbrains-hackathon/blob/e54291ef38947aa173cf4c352f16c36611ea106d/web/src/review/stats/DuelsView.tsx#L223) - If a team's only recorded player is listed on both teams, the empty-grid message says the players were not recorded, contradicting the exclusion note just below it.

### Verification
- Read the full diff and followed the affected service and Replay calls. No edits, tests, or builds.

### Notes
- No nits.
