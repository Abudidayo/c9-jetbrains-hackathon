# Third-party notices

Open-source work this project uses or learns from. Add a row before copying any code; keep each project's licence and
NOTICE text with the copied files. Package dependencies are listed in `backend/uv.lock` and
`frontend/package-lock.json` and are not repeated here.

## Used or planned

| Project | Licence | How it is used | State |
|---|---|---|---|
| [vrfkit](https://github.com/yakisoba0728/vrfkit) | Apache-2.0 | reads `.vrf` replay files (D-021) | planned, under evaluation |
| [ValoMapper](https://github.com/Shafin-A/ValoMapper) | MIT | reference for map positioning and the board | reference; nothing copied yet |
| [ValorantWebReplayer](https://github.com/talhakoek/ValorantWebReplayer) | MIT | reference for the coordinate conversion and 2D playback | reference; nothing copied yet |

## Read for ideas only - never copy

| Project | Licence | Why not |
|---|---|---|
| [ValoP](https://github.com/KNN-07/ValoP) | AGPL-3.0 | copyleft would cover the whole app |
| [StrinoPlant](https://github.com/sunguraa/StrinoPlant) | GPL-3.0 | copyleft |
| tldraw | custom | production use needs a licence key |

## Game assets and metadata

Map images, agent and ability icons, callouts and coordinate multipliers come from
[valorant-api.com](https://valorant-api.com), an unofficial service; the assets belong to Riot Games. Images are loaded
by URL and are not committed (D-014).

Motif Scout was created under Riot Games' "Legal Jibber Jabber" policy using assets owned by Riot Games. Riot Games
does not endorse or sponsor this project.
