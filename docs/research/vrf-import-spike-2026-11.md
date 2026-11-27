# Spike C9-9: importing VALORANT `.vrf` replays with vrfkit

Date: 2026-11-27. Status: finding, nothing decided. Next ticket: C9-12 (the real converter).

Tags used in this document. **[ran]** = I executed it on this machine and saw the result. **[read]** = taken from code,
docs or a README, not executed. **[not tested]** = open. No claim is untagged.

## Summary

1. **vrfkit is the right parser.** It builds on macOS arm64 [ran], parsed all 7 real replays I could find with zero
   decode errors [ran], and gives positions at 128 Hz that map onto valorant-api.com minimap constants with 100 % of live
   samples inside the map [ran].
2. **It compiles to WebAssembly and runs, after one small change to vrfkit.** The core-only crate builds for
   `wasm32-unknown-unknown` unchanged but traps at run time on a helper thread; replacing that thread with a loop fixed
   it. The wasm is 749 KB (239 KB gzip, 190 KB brotli) and parsed the 7 clips in 7 to 30 ms in Node [ran]. I did not run
   it in a browser tab [not tested].
3. **Everything MatchTimeline needs is reachable, but vrfkit stops short of a match.** It gives rows (movement, fields,
   actors, native events), not rounds, kills, teams or names. The semantic layer is ours to write (C9-12). Display names
   do not exist in the file. Player-to-team is undocumented and unverified.
4. **No real full match was parsed.** The only real files are 7 short single-player clips (24 to 148 s, no kills, no
   plants) shipped in a parser repo's tests. Kills, plants, defuses, team assignment and 10-player behaviour come from
   reading code and docs only. We need one real file from the owner.
5. **Legal status is unknown.** Riot's Terms of Service forbid reverse engineering Riot's code; every parser README only
   says it is not affiliated with Riot. The team should ask the organisers before shipping.

**Recommendation: (a) in-browser WebAssembly**, in a Web Worker, with the file never leaving the machine. Reasons: a real
replay is about 85 MB so a service means an upload of that size; the privacy story (PRD: the user's own file stays on
their machine) is free; it fits static hosting. **Main risk: payload-transform rotation.** Every VALORANT build uses a
different obfuscation key set that vrfkit's maintainer has to recover from the shipped binary, so a replay from a build
newer than 13.10 is refused until upstream adds a line. Option (b) does not remove that risk, it uses the same parser.

## 1. Does vrfkit build on this machine?

Yes. [ran]

| Item | Value |
|---|---|
| Machine | macOS (Darwin 27.0.0), aarch64-apple-darwin |
| Toolchain | rustc 1.100.0 (0ef1bc386 2026-11-09), cargo 1.100.0. vrfkit's MSRV is 1.86 [read]; I did not test 1.86 |
| Repo | https://github.com/yakisoba0728/vrfkit |
| Commit tested | `868dcda75f0fe0213edfff2d356d4a22e99ad98e` (main, 2026-11-24, "Merge pull request #87 ... tracked-rewards") |
| Also tested | tag `v0.7.0` = `fb63d5442f94f45d2afaf7c6373153384ca82b8c` (main is 25 commits ahead). Both build and give byte-identical `movement.parquet` on all 7 files [ran]. Both register 13.10 [ran: `grep` of the transform table] |
| Licence | Apache-2.0 in `LICENSE`. `NOTICE.md` keeps the MIT notice for releases up to v0.2.0 and the MIT notice for ValorantReplayParser (it is derived from that C# parser) |
| Build | `cargo build --release -p vrfkit --locked` took 63 s from a cold cache (v0.7.0) and 33 s for main with dependencies already built. No warnings that matter |
| Binary | `target/release/vrfkit`, 5.4 MB. Subcommands: `inspect`, `validate`, `diag`, `export` (`--checkpoints` optional) |

The README says the workspace crates "are not published to crates.io", so a dependency is a git `rev` pin [read].
`default-features = false` removes arrow, parquet and zstd-sys from the graph [read, and ran for the wasm build].

Commands to repeat:

```sh
git clone https://github.com/yakisoba0728/vrfkit && cd vrfkit
git checkout 868dcda75f0fe0213edfff2d356d4a22e99ad98e
cargo build --release -p vrfkit --locked
./target/release/vrfkit validate match.vrf      # exit 0 pass, 1 fail, 2 no content blocks
./target/release/vrfkit export match.vrf --out out/   # six Parquet tables + manifest.json; out/ must be new or empty
```

## 2. What does it output?

Output is **rows**, written as Parquet by the CLI (`fields`, `movement`, `actors`, `net_guids`, `events`, `partials`,
plus `manifest.json`; seven more tables with `--checkpoints`) or delivered as Rust structs by `ReplayReader` [read,
and ran the CLI]. A Python layer in `tools/` (`extract_rounds.py` and others) derives rounds and the like from the
Parquet [read]. The Rust API has an opt-in `gameplay` module for native round starts, deaths and spike events [read].

| Question | Answer |
|---|---|
| **Position sample rate** | The server tick, about 128 Hz, one row per character per tick. Steps measured: 22,196 of 8 ms and 5,115 of 7 ms in `viper_wall` [ran]; docs give 127.995 Hz over 37.8 M steps [read]. Timestamps are not strictly increasing, and 0.45 % of steps are neither 7 nor 8 ms [read] |
| **Coordinates** | Unreal world units in centimetres: `pos_x`, `pos_y`, `pos_z` (`f32`), plus yaw, pitch and velocity [ran]. Compatible with valorant-api.com map multipliers if the axes are crossed: `u = pos_y * xMultiplier + xScalarToAdd`, `v = pos_x * yMultiplier + yScalarToAdd`. Checked on all 7 files (6 Ascent, 1 Fracture): 100 % of the live samples fall in [0,1]^2 with crossed axes; uncrossed axes put 0 % in range on five files and only 12 % and 54 % on the other two, so the crossing is real [ran]. Hidden or parked actors sit at `pos_x` about -50000 and a fall passes through very low `z`, so filter both [read] |
| **Map identity** | `manifest.level_names_and_times[0].name`, e.g. `/Game/Maps/Ascent/Ascent`. It equals valorant-api.com's `mapUrl` exactly, which gives the map uuid and display name [ran: Ascent and `/Game/Maps/Canyon/Canyon` = Fracture both resolved]. The Range and a few other modes have zero multipliers [ran] |
| **Rounds and timing** | Game-phase RPC `MulticastSetPhase.NewPhase`: 2 reset, 3 round start, **4 buy phase end = barrier drop**, 5 post-round, 6 side switch [read: `tools/extract_rounds.py`; ran: phases 2,3,4,5 repeat in every clip]. `events.roundStarted` fires at the buy phase's start, not at the barrier drop [read]. `RoundResults[n]` gives `RoundNumber`, `WinningTeam` (`Red`/`Blue`), `WinningTeamRole` (`attacker`/`defender`), `RoundResult` (seen: `time_expired`, `surrendered`) [ran]. A surrender pads `RoundResults` with awarded rounds nobody played (12 on `viper_wall`) [ran] |
| **Barrier drop time** | **Available.** Time of phase 4 on the replay clock. Proven by joining: `AbilityCastsThisRound.CastTime` counts from that moment, and `phase4_time + CastTime` lined up with the caster's movement sample to within 1 ms [ran] |
| **Ability casts** | `AbilityCastsThisRound[]` rows (`Comp_AbilityStatisticsReplicator`): `Player` (account uuid), `Slot`, `Round`, `RoundPhase`, `CastTime` (seconds from barrier drop), `CastLocation` (x,y,z), plus `EffectLocations`, `DestroyedCount`. The array is re-sent as a round goes on, so de-duplicate by (player, round, slot, cast time) [read; ran]. `Slot` is a number: 3 = Grenade, 4 = Ability1, 5 = Ability2, 9 = Ultimate (valorant-api.com names) [read: icarus `docs/replay-format.md`; ran: slots 3, 4, 5, 9 and 0 observed, all four named ones consistent with the agents]. Slot 0 is Astra's passive [read]. **No ability name in the file**; names come from valorant-api.com by agent and slot. **`CastLocation` is the position of the casting pawn**: 16 of 17 casts were within 1 cm (3-D) of a live pawn sample at the same millisecond (13.01 clips only). The one exception, an Astra cast, was 1,890 cm from every sample, probably because Astra controls a second pawn in her astral form [ran for the distances; the cause is a guess] |
| **Kills** | Native Event chunk `characterDeath`: two words, killer and killed NetGUID, 132/132 matching the `MulticastNotifyKilledEnemy` RPC on one replay and 9,677/9,677 on 71 replays [read]. `KillData[]` arrays add weapon class, headshot, wallbang, assists, round number [read]. **No kill exists in any of the 7 files I have** [ran: only `roundStarted` x42 and `characterUltimateUsed` x2] |
| **Plant, defuse** | Native events `spikePlanted`, `spikeDefused`, `spikeExploded` (the canonical detonation signal). Planter from `BombPlantedRPC.BombPlanter`, site from `PlantedAtSite` / `PlantSite` (an absent handle means the default site; 4 of 9 plants on 13.01 carried no site) with a position-based fallback, defuser from `CurrentDefuser` [read]. **None in my 7 files** [ran] |
| **Economy** | Per player `Money`, `StartOfRoundMoney`, `TotalMoneyGranted`; per team `TeamEconomy[].LoadoutValue` / `AverageLoadoutValue`; weapon and armour over time; purchases only as inventory observations, no cost ledger [read]. `Money` and `StartOfRoundMoney` rows exist in the clips (custom games, 99999 credits) [ran] |
| **Player identity** | The account UUID (`subject`) per player; `manifest.players` maps subject to the pawn NetGUID (`character_net_guid`, last non-zero write wins, and `character_net_guids` for reconnects, which give a second pawn) [read; ran: 1 player each]. **No display name or Riot ID**; `ProfileName` is the crosshair profile ("Imported Crosshair 04-24-2026 19:29:19" in `viper_wall`) [ran, and documented]. Agent: header JSON `playerLoadouts[].characterId`, a valorant-api.com agent uuid [ran: all 7 resolved to the right agent name]. Replays from 11.06 to 11.09 headers carry no loadouts [read]; a replicated agent GUID in PlayerState is the fallback [read] |
| **Match identity** | `BombGameState.MatchID` (a uuid), 1 distinct value in each of the 7 files [ran]. Replay timestamp: `FDateTime` ticks, no time zone on the wire; the 7 files decode to 2026-05-05 .. 2026-07-20 [ran] |
| **Supported versions** | 27 registered builds: 11.06 to 11.11, 12.00 to 12.11, 13.00, 13.01, 13.02, 13.04, 13.05, 13.06, 13.08, 13.09, 13.10 [read]. Verified by its authors on 1,018 private replays through 13.06 plus 3 (13.08), 5 (13.09) and 28 (13.10) [read; I cannot check these]. I ran builds 12.08, 12.10, 12.11, 13.00, 13.01 only. Unregistered builds are refused early [read: C# parser README; vrfkit "Adding a build is one `transforms!` line"] |
| **Known failure modes** | (1) New game build: transform key set unknown, file refused [read]. (2) One 13.08 replay of 3 fails an internal cross-check (a name differing only in case) [read]. (3) Counts of "decode errors 0" do not prove values are right; the maintainers say so themselves in `CLAUDE.md` [read]. (4) Some RPC payloads are kept raw: 96 `rpc_stream_failures` on `viper_wall`, all preserved, none lost [ran]. (5) Kill credit and account joins for native Event GUIDs are not automatic [read: `GAMEPLAY_API.md`]. (6) The README warns that `read_path` memory scales with the largest chunk; there is no fixed total bound [read] |
| **Speed, native** | 10 to 35 ms per clip including Parquet writing, 19 to 33 MB peak RSS [ran]. The docs quote about 1 to 2 s for an export of an 85 to 89 MB 13.05 replay [read; not reproducible here] |

## 3. Mapping vrfkit output to MatchTimeline

Schema: `contract/match-timeline.schema.json` v0.1.0. "Direct" = copy, "derived" = computed from vrfkit rows with the rule
given, "unavailable" = not in the file. The last column says what I could verify.

| MatchTimeline field | vrfkit source | Kind | Verified |
|---|---|---|---|
| `schema_version`, `synthetic` | importer constants (`0.1.0`, `false`) | direct | n/a |
| `source.kind` | `"vrf"` | direct | n/a |
| `source.parser` | `"vrfkit"` | direct | n/a |
| `source.parser_version` | vrfkit commit, e.g. `0.7.0+868dcda` (`--version` prints only `0.7.0`, which is the same for the tag and main) | derived | [ran] |
| `source.game_version` | `header.replay_version.branch` = `++Ares-Core+release-13.01`, take the part after `release-`. (`replay_version` 5.3.2 is the Unreal replay format, not the game) | derived | [ran] |
| `source.imported_at` | importer clock | direct | n/a |
| `match.id` | `BombGameState.MatchID` field; fallback `info.friendly_name` | direct | [ran: present in 7 of 7] |
| `match.map.name`, `match.map.id` | `level_names_and_times[0].name` looked up in a bundled copy of valorant-api.com `/v1/maps` by `mapUrl` | derived (needs a static map table) | [ran: 2 maps] |
| `match.started_at` | `info.timestamp` (`FDateTime` ticks, 100 ns since 0001-01-01). **No time zone on the wire**, so UTC is an assumption (icarus makes the same assumption [read]); this is the recording time, not necessarily the first round | derived | [ran] |
| `match.mode` | Only the game-mode class (Bomb or Swiftplay) is known. The queue (Competitive, Premier, Custom) is not in the file | unavailable for the queue, coarse mode derivable | [read] |
| `teams[].id` | `Red` and `Blue`, the game's own team names (seen in `RoundResults.WinningTeam`) | direct | [ran] |
| `teams[].name` | not in the file. Use `Red` and `Blue`; Premier or custom team names do not exist here | unavailable (list in `unavailable`) | [read] |
| `players[].id` | `subject`, the Riot account UUID. Privacy note: this is a stable account id. Fine while local; hash or alias it before any export or share | direct | [ran] |
| `players[].team_id` | **Not documented in vrfkit.** `DATA.md` says nothing maps a player to a team. icarus derives it from the combat report and leaves null when none names it; vrfparse has a `Roster` for it. Candidates in the data: PlayerState team property, `RoundParticipantsInfos`, `TeamComponents`, combat reports | derived, unproven | [not tested: the clips have one player] |
| `players[].name` | **not in the file** (see section 2). `name` is a required string in the schema | unavailable. **Schema issue** | [ran] |
| `players[].agent.id` / `.name` | header `playerLoadouts[].characterId` (valorant-api.com agent uuid) then the name from valorant-api.com | direct + lookup | [ran: 7 of 7] |
| `rounds[].number` | `events.roundStarted` word0, or `RoundResults[n].RoundNumber`; both are 0-based, MatchTimeline starts at 1, so add 1 | direct (+1) | [ran] |
| `rounds[].attacking_team_id` | `RoundResults` winner and role: `attacker = winner if role is "attacker" else the other team`. A round with no result entry (recording stops mid-round) has none; derive from the half it is in (halves swap at `switchTeams`, overtime alternates) | derived | [ran for the result fields; the half rule is [read]] |
| `rounds[].winner_team_id` | `RoundResults[n].WinningTeam`; null if no entry. Drop `surrendered` padding rounds, they were never played | direct | [ran] |
| `rounds[].end_reason` | `RoundResults.RoundResult`: `elimination` -> `elimination`, `detonate` -> `spike_detonated`, `defuse` -> `spike_defused`, `time_expired` -> `time_expired`, `surrendered` -> `surrender`. Use `spikeExploded` as the authority for detonation (the docs say `RoundResults` under-counts it). The C++ parser also has `Cheat`, which the schema has no value for | derived | [ran: `time_expired`, `surrendered`; others [read]] |
| `rounds[].duration_ms` | post-round phase (5) time minus barrier-drop (4) time. Null for a round the recording cuts off | derived | [ran: phases present; no full round to check the end against] |
| `rounds[].score_after` | running count of `winner_team_id` over played rounds (or `BaseTeamState.Wins`) | derived | [read] |
| `rounds[].sample_rate_hz` | the rate the importer writes, after thinning the 128 Hz source (the synthetic sample uses 2 Hz). Decide in C9-12 | importer choice | [ran: source rate] |
| `rounds[].tracks[]` | `movement.parquet`, rows grouped by `character_net_guid`; `t_ms = time_ms - barrier_drop_ms`, keep `t_ms >= 0`; `x = pos_x`, `y = pos_y`; join pawn to player through `manifest.players.character_net_guids`; end the track at death | derived | [ran for the time base and bounds; the death cut-off and pawn join on 10 players are [not tested]] |
| `events[].ability_cast` | `AbilityCastsThisRound` rows, de-duplicated. `t_ms = round(CastTime * 1000)` (already relative to the barrier drop), `player_id = Player`, `position = CastLocation` x,y, `position_kind = "caster"` | direct | [ran] |
| `...ability.slot` | 3 `Grenade`, 4 `Ability1`, 5 `Ability2`, 9 `Ultimate`; 0 (passive) -> `null` or skip | direct | [read + ran] |
| `...ability.name` | valorant-api.com agent abilities by slot | derived (needs a static table) | [read: icarus verified 26 agents] |
| `events[].kill` | `events.characterDeath` (time, killer NetGUID, victim NetGUID), joined to players through `character_net_guids`; `t_ms = time1 - barrier_drop`; killer `null` for falls and spike deaths. `position` and `victim_position` from the movement sample at that time (not in the event) | derived | [not tested: 0 kills in my files] |
| `events[].plant` | `spikePlanted` event; planter from `BombPlantedRPC.BombPlanter`; site from `PlantedAtSite`/`PlantSite`, else from the plant position; position from the plant RPC or the bomb actor | derived | [not tested: 0 plants] |
| `events[].defuse` | `spikeDefused` event; defuser from `BombDefusedRPC.DefusingCharacter`; position from the defuser's movement sample | derived | [not tested] |
| `unavailable[]` | importer writes one entry per null above (`/players/*/name`, `/teams/*/name`, `/match/mode` queue, ...) | direct | n/a |

### Gaps, and whether the schema must change (recommendations only; I did not touch the schema)

1. **`players[].name` is a required string, the file has no name.** A placeholder such as "Player 3" breaks the "never a
   guess" rule in the contract. Recommend: allow `name: null` (and list it in `unavailable`), let the UI show the agent
   name, and let the user type aliases locally. This is a schema change.
2. **No economy in MatchTimeline.** The file carries credits, loadout value, weapons and armour. If motifs or the
   coach view need eco versus full-buy context, add an optional `rounds[].economy` (credits and loadout value per player
   at the barrier drop) as an additive minor bump. If not, leave it out.
3. **No `z`.** `pos_z` is available. Floors matter on maps with vertical layers (Split, Bind, Haven, Lotus, Abyss). Add an
   optional `z` array to tracks later if the board needs it. Optional, not needed for v0.1.
4. **No `end_reason` value for a cheat or other forced end.** Null plus an `unavailable` entry is enough.
5. **`attacking_team_id` and `winner_team_id` for a partial recording.** The schema wants an attacking team on every
   round; the file does not give it for a round without a result. Either derive it (see table) or make it nullable.
6. **Player-to-team is unknown.** This is a data question, not a schema question, and it is the biggest open item. It
   blocks a usable `players[].team_id`.
7. **Non-player pawns and (0,0,0) rows.** `viper_wall` has a pawn that sits at the origin for the whole clip [ran]; other
   pawns (drones, cameras, decoys) also emit movement [read]. The importer must keep only pawns that
   `manifest.players` names. Not a schema change.
8. **Two-pawn players.** Astra's astral form and camera or drone agents control a second pawn, and casts can carry that
   pawn's position (see the one outlier above). The `position_kind: "caster"` wording is still right, but "where the
   caster stood" is not always the body. No schema change; note it in the UI copy.
9. **Subject ids are account ids.** Not a schema gap, a privacy rule for C9-12: keep them in memory and local storage only.

## 4. WebAssembly

**Build: compiles. Run: works after one change. Browser: not run.** [ran unless noted]

| Step | Result |
|---|---|
| `rustup target add wasm32-unknown-unknown` | installed |
| `cargo build --release -p vrfkit --no-default-features --lib --target wasm32-unknown-unknown --locked` in the vrfkit checkout | **succeeded first time, 9 s.** No file IO is needed because `ReplayReader::read(&[u8], callback)` borrows bytes. Arrow, parquet and zstd-sys leave the graph with `--no-default-features`. The Oodle decompressor `oozextract` is pure Rust and compiled |
| Wrapper `tools/vrf-wasm-poc/` (bytes in, JSON out, `wasm-bindgen` 0.2.130), built from a git pin of the same commit | succeeded, 38 s cold |
| First run in Node 26.12.1 with `wasm-bindgen --target nodejs` | **trapped: `RuntimeError: unreachable`.** The panic is `unwrap_failed` inside `std::thread::scoped::Scope::spawn` called from `vrfkit::pass::for_each_chunk`. That function starts one helper thread to decompress the next ReplayData chunk ahead of the decoder (a speed-up the code comment puts at about 20 % of `validate`). The wasm32-unknown-unknown target has no threads, so `spawn` fails at run time, not at compile time |
| Fix | A 25-line `#[cfg(target_arch = "wasm32")]` variant of that one function that decompresses each chunk inline. Applied to my clone only; not committed. The code is in `tools/vrf-wasm-poc/README.md`. Should go upstream as a pull request |
| Run after the fix | **all 7 replays parse, verdict `Passed`**. Movement row counts equal the native export on every file (4,991; 3,001; 8,907; 10,436; 10,776; 8,712; 27,429). Barrier-drop counts, cast counts (3, 5 and 9 on the three 13.01 clips) and native event counts match the native tables |
| Wasm size | 749,476 bytes after `wasm-bindgen` (`opt-level = "s"`, fat LTO, `panic = "abort"`, no `wasm-opt`); 239,203 gzip -9; 190,138 brotli |
| Parse time, Node 26 (V8), best of 5 | 7.5 to 29.8 ms for files of 0.41 to 0.86 MB; first call 7.9 to 39 ms. Native export of the same files took 10 to 35 ms including Parquet writing |
| Full-size match | **Not measured: I have no full match.** From the docs, an 85 to 89 MB native export takes about 1 to 2 s and the streaming path peaks near 65 MB [read]. A rough guess for wasm is 2 to 6 s [estimate, not measured]. The wasm path holds the whole file plus one decompressed chunk, which is fine under wasm32's 4 GB limit |
| In a browser | **Not run.** I generated `--target web` glue but only executed Node's V8, which is the same wasm engine but not the same memory, worker or `fetch`/`File` surface. Do this first in C9-12 |

Blockers and watch-list:

- **Threads.** One use on the `read(&bytes)` path: `pass::for_each_chunk` [ran: found by the trap, gone after the fix]. `grep` also finds threads in `reader_input.rs` (the `read_path` file input, not used here) and in `driver/` (the Parquet export, off with `--no-default-features`) [ran: grep].
- **Time.** `std::time::Instant` panics on this target. The reader path does not call it (the run passed); `oracle.rs` (`validate`) and `driver/` (export) do [ran: grep].
  Any future upstream change that adds timing to `read` would break wasm silently [read: std behaviour].
- **File IO.** Not a blocker for `read(&bytes)`. `read_path` needs a filesystem and is not usable [read].
- **Native deps.** None once Parquet is off. `oozextract` is pure Rust [ran]. Its licence status is a separate question (section 8).
- **Output volume.** 128 Hz times 10 players is about 1.9 M movement rows per match [read: 37.8 M steps over 20 replays].
  Thin inside the callback as the wrapper does; do not keep every row.
- **Main thread.** Parse in a Web Worker so the UI stays responsive on an 85 MB file [design advice].

## 5. Recommendation

**(a) In-browser WebAssembly**, parsing in a Web Worker, converting straight to MatchTimeline in Rust, no Parquet and no
Python in the path.

Why:

- The file is the user's own recording and the PRD keeps data on their machine. With wasm it never leaves, so there is no
  upload, no retention policy and no cost.
- A real replay is about 85 MB [read]. A service means every user uploads that. I believe Vercel's serverless functions
  accept request bodies of only a few MB [not verified], so (b) would need its own server (Fly.io, Cloud Run or similar),
  which breaks "static hosting on Vercel".
- It works: the same parser gave correct results in wasm [ran].
- The server option still depends on the same parser and so on the same build-rotation risk.

Main risk: **a replay from a game build newer than vrfkit supports is refused.** Obfuscation keys are recovered per build
from the shipped client by hand and one maintainer does it. Mitigations: show a clear "build X is not supported yet"
message (the header branch is readable without decoding, `inspect` does it); pin vrfkit by commit and track upstream;
tell users which builds work. Second risk: the semantic layer (rounds, kills, teams) rests on documentation and one
other project's claims, because my real files were single-player clips.

If the owner's replays come from a build newer than 13.10, nothing works under either option until upstream adds it.

## 6. The C# and C++ parsers, briefly

| | vrfkit (Rust) | ValorantReplayParser (C#) | vrfparse (C++) |
|---|---|---|---|
| Source | yakisoba0728/vrfkit | michel-giehl/ValorantReplayParser | Ka1serM/vrfparse |
| Licence | Apache-2.0 | MIT | MIT |
| Commit read | 868dcda, 2026-11-24 | fbf24b6, 2026-11-11 (has a 13.10 transform) | 813f7b2, 2026-11-19, 11 commits in all |
| Builds | 11.06 to 13.10 [read] | 11.06 to 13.10 plus China 13.05, 13.09 [read; its README list stops at 13.09 but the code and changelog add 13.10] | 11.06 to 13.10 plus China 13.05 [read] |
| Level | rows (fields, movement, actors, events), opt-in Rust `gameplay` helpers | native events and decoded descriptors; its README marks Game State and World State as not done | has `Roster` (players, teams), `Timeline` (rounds, kills, spikes, poses, health, shields) |
| Ability casts | `AbilityCastsThisRound` rows [ran] | "Abilities" marked in progress; no `AbilityCasts` in `src` [ran: grep] | none found [ran: grep] |
| Browser | compiles and runs with one patch [ran] | .NET to wasm is possible but heavy [not tried]; Oodle comes from OozSharp, whose Kraken file has a GPLv3 header under an MIT package [read: ValoReview `THIRD_PARTY.md`] | needs oneTBB and an `ooz` submodule; hard to put in wasm [read]; not built here |
| Used by | icarus (Apache-2.0, a Rust layer on vrfkit crates with players, teams, rounds, kills, casts) [read] | vrfkit derives from it; ValoReview vendors it; WebReplayer uses a patched fork of its Playground repo | none seen |

vrfkit is the right pick: only it has been shown to run in wasm, it has the ability data the product needs, it has an
active maintainer, and its crates are already consumed by a second viewer (icarus). The C++ `Roster` and `Timeline` are
worth reading while writing C9-12, because they are the only place I saw player-to-team solved in a parser. I did not
build or run the C# or C++ parsers.

## 7. Sample data

**Real `.vrf` files exist, in the C# parser's test folder.** `michel-giehl/ValorantReplayParser`,
`tests/Test.Integration/Replays/`, commit `fbf24b6`, seven files, 0.41 to 0.86 MB each:

| File | Build | Map | Length | Notes |
|---|---|---|---|---|
| `c96127a8-...12_08.vrf` | 12.08 | Ascent | 82 s | no casts |
| `9f8b32c5-...12_10.vrf` | 12.10 | Ascent | 70 s | no casts; same SHA-256 vrfkit's CI pins (`a4ce1b72...`) |
| `5c673443-...12_11.vrf` | 12.11 | Ascent | 24 s | no casts |
| `12974d2b-...13_00.vrf` | 13.00 | Fracture | 39 s | no casts |
| `harbor.vrf` | 13.01 | Ascent | 84 s | Harbor, 3 casts |
| `omen.vrf` | 13.01 | Ascent | 68 s | Omen, 5 casts |
| `viper_wall.vrf` | 13.01 | Ascent | 148 s | Astra (despite the name), 9 casts |

What they are not: **one human player each** (`manifest.players` has 1 entry), a handful of short rounds of a custom game (99,999 credits) followed by surrender padding, **no kills, no plants, no defuses** (only `roundStarted` and `characterUltimateUsed` events), 4 builds
12.08 to 13.01. They prove the container, the transform for those builds, movement, the barrier-drop time and casts. They
prove nothing about 10-player matches, teams, kills, spike events, 13.02 and later builds, or file size.

Licence: the repository is MIT [read]. No separate licence or notice covers the replay files, and they are recordings that
contain a real account UUID. I used them only locally, from a temp directory outside the repo, committed none of them
and no output derived from them, and printed no player ids. Whether the MIT licence extends to the recordings is not
stated [not known].

vrfkit's CI downloads three of these (12.10, 12.11, 13.00) from a pinned commit and checks SHA-256 [read]; it ships no
replay itself [ran: `git ls-files` finds none].

**No real match from the owner was parsed.** Everything in sections 2 and 3 marked [read] or [not tested] stands on code,
docs and other projects' claims until a real file is run.

## 8. Riot terms: what is known

I do not give a legal opinion. Facts only.

**What the READMEs say.** Each one only disclaims affiliation:

- vrfkit README: "Not affiliated with, endorsed by, or approved by Riot Games." and "This is an independent,
  community-developed tool. It is not affiliated with, endorsed by, sponsored by, or approved by Riot Games."
  https://github.com/yakisoba0728/vrfkit
- ValorantWebReplayer README: "Not affiliated with, endorsed by, or sponsored by Riot Games." It adds that it reads no
  Riot Client lockfile, hits no `pvp.net` endpoint and needs no API key. https://github.com/talhakoek/ValorantWebReplayer
- ValoReview README: "Not affiliated with Riot Games. Local `.vrf` captures only; no account, no API key, nothing
  uploaded." https://github.com/dhinakar-v/ValoReview
- icarus `native/replay/NOTICE.md` and the C# parser README carry the same disclaimer.
- None of them says whether Riot allows parsing `.vrf`, and none cites a Riot statement. I searched for terms, policy and
  permission wording and found none.

**What Riot's Terms of Service say** (https://www.riotgames.com/en/terms-of-service, "Last Modified: December 1, 2024" on
the page I fetched on 2026-11-27):

- Section 3.1: "...you may not sell, copy, exchange, loan, reverse engineer, decompile, derive source code from,
  translate, lease, grant a security interest in, transfer, publish, assign or otherwise distribute any of the Riot
  Services or any of Riot Games' intellectual property, including any of our computer code or Virtual Content."
- Section 3.2 lists "game recordings and broadcasts" among the content Riot owns ("Game Content") and says "You can't
  create any work of authorship based on the Game Content or Riot Services except as expressly permitted by us", pointing
  to the fan policy.
- The conduct rules forbid "unauthorized third party programs ... that interact with the Riot Services in any way",
  including programs that "collect info about the Riot Services by reading areas of memory". A parser reading a saved file
  is not obviously that, but the page does not say.
- Riot's fan policy "Legal Jibber Jabber" (https://www.riotgames.com/en/legal, "Last Updated: August 2018") allows free
  community projects that follow its rules, and says Riot can shut any project down at any time.

**Known:** the parsers were written by reverse engineering the format, and the game build's own payload obfuscation had to
be recovered by hand to read it (vrfkit README, section "Supported builds and the cost of a new build"; ValoReview
`vrf-decoding-findings.md`). `.vrf` replay is an official in-game feature, and the files are written to the user's own
machine [stated in the task brief; I did not check Riot's replay support page].

**Unknown:** whether Riot permits third-party tools to read `.vrf`, whether shipping a decoder (as opposed to a user running
one) is treated differently, whether the hackathon's rules say anything, and whether the Oodle decompressor lineage has a
licence problem. The C# route's OozSharp has a GPLv3 header under an MIT package [read]. `oozextract`, which vrfkit uses,
declares MIT in its `Cargo.toml` and says nothing else in its README; GitHub detects no licence file in it or in `zao/ooz`
[ran: API returned "Not Found"]. That is worth a look before the wasm file is redistributed.

The team should ask the hackathon organisers, and put the answer in `docs/DATA_LICENSING.md` or DECISIONS.

## 9. What C9-12 needs, and what I need from the owner

From the owner:

1. **One real replay of a full 10-player match** (kept outside the repo; use `scripts/local/check_vrf_parse.py`), and
   **its game build**. If it is newer than 13.10 the plan changes. It also unlocks kills, plants, teams and file size.
2. Which map and queue it is from, so we know which of the unverified fields (sites, Haven's C site, overtime) it exercises.
3. The organisers' answer on the legal question above.

For C9-12:

1. Test the wasm in a real browser and a Web Worker first, with an 85 MB file if one exists.
2. Send the thread fix upstream. Until it is merged, carry it as a patch in a fork you control and pin by commit.
3. Write the converter as a Rust crate on `ReplayReader` rows (not Parquet), emitting MatchTimeline. Start from the table
   in section 3. Keep icarus's `native/replay` (Apache-2.0) and vrfparse's `Timeline` open as references, and do not copy
   from them without checking their licences.
4. Decide the three schema items (name, economy, nullable attacker) before writing the importer.
5. Bundle two small static tables from valorant-api.com: maps by `mapUrl` (uuid, name, multipliers) and agents by uuid
   (name, abilities by slot). Reading valorant-api.com at run time would send a request per import.
6. Reproduce the join checks in section 2 on the owner's file (cast position vs caster, phase 4 as barrier drop).

## 10. What I ran, and how to repeat it

Everything below used a temp directory outside the repo. Parquet was read only for analysis, with DuckDB through `uv run
--with duckdb`; no Parquet and no replay is in the repo.

```sh
# parsers (clones of the 6 repos were made; only vrfkit and the C# test folder were used for running)
git clone https://github.com/yakisoba0728/vrfkit
git clone https://github.com/michel-giehl/ValorantReplayParser     # real test replays live here
# build and export
cargo build --release -p vrfkit --locked
vrfkit export REPLAY.vrf --out DIR
# local helper from this change
python3 scripts/local/check_vrf_parse.py --vrf-dir DIR_OF_VRF --vrfkit PATH/TO/vrfkit
# wasm
cd tools/vrf-wasm-poc            # see its README for the one-function patch
```

Versions: rustc and cargo 1.100.0, wasm-bindgen CLI and crate 0.2.130, Node v26.12.1, uv with Python 3.14, macOS arm64.

Not verified in this spike: a full match, kills, plants, defuses, player-to-team, 13.02 and later builds, a browser run,
the 1.8 to 2 s native and 2 to 6 s wasm full-file times, Riot's replay support page, the C# and C++ parsers' output, the
claim of 1,018 validated private replays.
