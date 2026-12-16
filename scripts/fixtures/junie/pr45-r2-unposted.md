Findings:
1. [P2] [service/scouter/teams.py:124](https://github.com/Abudidayo/c9-jetbrains-hackathon/blob/cd226ca18cc84b9ed7d6b6592467612fbea3235b/service/scouter/teams.py#L124) - Missing kill events are counted as zero. If a player has one recorded death in the first round and kills an opponent in the second, but the feed shows the opponent dead without the kill event, My team shows 0.00 K/D over both rounds. That breaks the hard rule against showing missing data as zero.
2. [P2] [service/scouter/teams.py:305](https://github.com/Abudidayo/c9-jetbrains-hackathon/blob/cd226ca18cc84b9ed7d6b6592467612fbea3235b/service/scouter/teams.py#L305) - One unreadable timeline can hide the entire team page. If a game has a valid card and final score but one player position has a nonnumeric coordinate, timeline validation fails outside the read-error handler. The coach loses the record and cards as well as the player stats.
3. [P2] [service/scouter/teams.py:139](https://github.com/Abudidayo/c9-jetbrains-hackathon/blob/cd226ca18cc84b9ed7d6b6592467612fbea3235b/service/scouter/teams.py#L139) - The same agent can be counted as two different agents. If one game records Omen by name and another records only Omen's ID, the roster shows two one-game entries instead of two games on Omen. This can also pick the wrong main agent.
4. [P2] [service/scouter/teams.py:205](https://github.com/Abudidayo/c9-jetbrains-hackathon/blob/cd226ca18cc84b9ed7d6b6592467612fbea3235b/service/scouter/teams.py#L205) - The recent strip discards a known opponent name when the ID is blank. A dated game with a recorded opponent name shows that name on the card but says "Unknown opponent" in the strip.

Round 1 findings 1-6 are fixed.

Nits:
None

Verdict: Do not merge
