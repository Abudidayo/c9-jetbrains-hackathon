//! C9-9 spike: the smallest useful wrapper around vrfkit's core-only reader.
//!
//! `parse_vrf(bytes)` takes the `.vrf` file as a byte slice and returns one JSON string. It is a
//! feasibility probe, not the C9-12 converter: it shows that the bytes can be parsed in a browser
//! and that the three things MatchTimeline needs first (movement tracks, barrier-drop time, ability
//! casts) can be read from the reader's rows without Parquet.
//!
//! Nothing here writes to disk. The input never leaves the caller's memory.

use std::collections::{BTreeMap, BTreeSet};
use std::convert::Infallible;

use serde_json::{Value, json};
use vrfkit::{ReplayEvent, ReplayReader};
use wasm_bindgen::prelude::*;

/// Positions are parked at about x = -50000 while a character is hidden, and a fall passes through
/// a very low z (vrfkit docs/DATA.md, "Minimap projection"). Neither is a live position.
fn is_live(x: f32, z: f32) -> bool {
    x > -40000.0 && z > -3000.0
}

/// One decoded `AbilityCastsThisRound[i]` element, assembled from its member rows.
#[derive(Default, Clone)]
struct Cast {
    player: Option<String>,
    slot: Option<i64>,
    round: Option<i64>,
    round_phase: Option<i64>,
    cast_time_s: Option<f64>,
    cast_location: Option<String>,
}

/// Parse a `.vrf` file. `track_step_ms` thins each movement track (0 keeps every sample).
#[wasm_bindgen]
pub fn parse_vrf(bytes: &[u8], track_step_ms: u32) -> Result<String, JsError> {
    // Movement per character, in file order. Kept as columns to stay small.
    let mut tracks: BTreeMap<u32, (Vec<u32>, Vec<f32>, Vec<f32>)> = BTreeMap::new();
    let mut raw_movement_rows = 0_u64;
    let mut phases: Vec<(u32, i64)> = Vec::new();
    let mut casts: BTreeMap<(u32, u32, usize), Cast> = BTreeMap::new();
    let mut native_events: Vec<Value> = Vec::new();
    let mut last_emitted: BTreeMap<u32, u32> = BTreeMap::new();

    let summary = ReplayReader::new()
        .read(bytes, |event| {
            match event {
                ReplayEvent::Records(batch) => {
                    for m in batch.movement {
                        raw_movement_rows += 1;
                        if !is_live(m.pos_x, m.pos_z) {
                            continue;
                        }
                        let last = last_emitted.get(&m.character_net_guid).copied();
                        if track_step_ms > 0
                            && last.is_some_and(|t| m.time_ms.saturating_sub(t) < track_step_ms)
                        {
                            continue;
                        }
                        last_emitted.insert(m.character_net_guid, m.time_ms);
                        let t = tracks.entry(m.character_net_guid).or_default();
                        t.0.push(m.time_ms);
                        t.1.push(m.pos_x);
                        t.2.push(m.pos_y);
                    }
                    for f in batch.fields {
                        let Some(name) = f.field_name.as_deref() else { continue };
                        if name == "MulticastSetPhase.NewPhase" {
                            if let Some(v) = f.value_i64 {
                                phases.push((f.time_ms, v));
                            }
                        } else if let Some(rest) = name.strip_prefix("AbilityCastsThisRound[") {
                            // "AbilityCastsThisRound[3].CastTime_4_<guid>"
                            let Some((idx, member)) = rest.split_once("].") else { continue };
                            let Ok(idx) = idx.parse::<usize>() else { continue };
                            let c = casts.entry((f.actor_net_guid, f.packet_id, idx)).or_default();
                            if member.starts_with("Player_") {
                                c.player = f.value_str.clone();
                            } else if member.starts_with("Slot_") {
                                c.slot = f.value_i64;
                            } else if member.starts_with("RoundPhase_") {
                                c.round_phase = f.value_i64;
                            } else if member.starts_with("Round_") {
                                c.round = f.value_i64;
                            } else if member.starts_with("CastTime_") {
                                c.cast_time_s = f.value_f64;
                            } else if member.starts_with("CastLocation_") {
                                c.cast_location = f.value_str.clone();
                            }
                        }
                    }
                }
                ReplayEvent::ContainerEvent(e) => {
                    native_events.push(json!({ "group": e.group, "time_ms": e.time1 }));
                }
                _ => {}
            }
            Ok::<(), Infallible>(())
        })
        .map_err(|e| JsError::new(&format!("{e}")))?;

    // A cast array is re-sent as the round goes on, so the same cast appears in many snapshots.
    // Identity is (player, round, slot, cast time); that is how docs/DATA.md says to dedupe.
    let mut seen = BTreeSet::new();
    let mut unique_casts = Vec::new();
    for c in casts.values() {
        let (Some(p), Some(s), Some(r), Some(t)) =
            (c.player.as_ref(), c.slot, c.round, c.cast_time_s)
        else {
            continue;
        };
        if seen.insert((p.clone(), r, s, t.to_bits())) {
            unique_casts.push(json!({
                "player": p, "round": r, "slot": s, "round_phase": c.round_phase,
                "cast_time_s": t, "cast_location": c.cast_location,
            }));
        }
    }

    let header = &summary.metadata.header;
    let out = json!({
        "poc": "C9-9 vrf-wasm-poc",
        "branch": header.replay_version.branch,
        "replay_version": format!(
            "{}.{}.{}", header.replay_version.major, header.replay_version.minor, header.replay_version.patch
        ),
        "duration_ms": summary.metadata.info.length_in_ms,
        "levels": header.level_names_and_times,
        "counts": {
            "packets": summary.packets,
            "field_rows": summary.field_rows,
            "movement_rows": summary.movement_rows,
            "movement_rows_seen": raw_movement_rows,
            "actor_rows": summary.actor_rows,
            "event_chunks": summary.event_chunks,
            "decode_errors": summary.decode_error_count,
        },
        "block_verdict": format!("{:?}", summary.block_verdict()),
        "phases": phases.iter().map(|(t, p)| json!({ "time_ms": t, "phase": p })).collect::<Vec<_>>(),
        "native_events": native_events,
        "ability_casts": unique_casts,
        "tracks": tracks.iter().map(|(guid, (t, x, y))| json!({
            "character_net_guid": guid, "t_ms": t, "x": x, "y": y,
        })).collect::<Vec<_>>(),
    });
    Ok(out.to_string())
}
