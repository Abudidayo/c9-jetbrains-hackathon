# vrf-wasm-poc

C9-9 spike. A throw-away wrapper that runs [vrfkit](https://github.com/yakisoba0728/vrfkit) (Apache-2.0) as
WebAssembly: `.vrf` bytes in, one JSON string out. It answers "can the file be parsed in the user's browser, with no
server?" and nothing else. The finding is in `docs/research/vrf-import-spike-2026-11.md`. This is not the converter
(C9-12) and its JSON is not MatchTimeline.

Nothing from vrfkit is copied here. `Cargo.toml` pins vrfkit by commit as a git dependency, with default features off
(that drops the Parquet writers: arrow, parquet, zstd-sys).

## What it returns

`parse_vrf(bytes: Uint8Array, track_step_ms: number) -> string` (JSON):

- build branch, replay version, duration, level name;
- reader counters and the block verdict (`Passed` / ...);
- the game-phase transitions (`MulticastSetPhase.NewPhase`; phase 4 is the barrier drop);
- the server's own Event chunks (round starts, deaths, spike events, ultimates) as `{group, time_ms}`;
- ability casts (`AbilityCastsThisRound`), de-duplicated;
- one thinned movement track per character body, positions in game units.

## One change to vrfkit is needed (the build alone is not enough)

The core-only crate compiles for `wasm32-unknown-unknown` unchanged, but it fails at run time: `pass::for_each_chunk`
in `crates/vrfkit/src/pass.rs` starts one helper thread (`thread::scope(..).spawn`) that decompresses the next
ReplayData chunk ahead. The browser target has no threads, so `spawn` fails and the wrapper traps with `unreachable`.
The thread is only a speed-up. Under `#[cfg(target_arch = "wasm32")]`, replace it with this sequential version (our code,
about 25 lines; keep the original under `#[cfg(not(target_arch = "wasm32"))]`):

```rust
#[cfg(target_arch = "wasm32")]
pub(crate) fn for_each_chunk(
    data: &[u8],
    replay: &Replay<'_>,
    mut on_chunk: impl FnMut(Chunk<'_>) -> Result<(), CliError>,
) -> Result<u64, CliError> {
    let (compressed, encrypted) = (replay.compressed, replay.encrypted);
    let mut unknown = 0;
    for chunk in replay.chunks(data) {
        let (kind, payload) = chunk?;
        on_chunk(match kind {
            ChunkType::ReplayData => {
                let (plain, unread) =
                    decompress_replay_data_with_trailing(payload, compressed, encrypted)?;
                Chunk::ReplayData(plain, unread)
            }
            ChunkType::Checkpoint => Chunk::Checkpoint(payload),
            ChunkType::Event => Chunk::Event(payload),
            ChunkType::Header => continue,
            ChunkType::Unknown(_) => {
                unknown += 1;
                continue;
            }
        })?;
    }
    Ok(unknown)
}
```

The durable fix is to send that to upstream as a pull request, so the dependency can go back to a plain git pin.

## Build and run

Needs Rust 1.86+ (tested with rustc 1.100.0), the `wasm32-unknown-unknown` target, `wasm-bindgen-cli` 0.2.130 (it must
match the `wasm-bindgen` crate version exactly) and Node. Keep every clone and build output outside this repository.

```sh
WORK=$(mktemp -d)                       # anywhere outside the repo
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.130 --root "$WORK/tools" --locked

git clone https://github.com/yakisoba0728/vrfkit "$WORK/vrfkit"
git -C "$WORK/vrfkit" checkout 868dcda75f0fe0213edfff2d356d4a22e99ad98e
# ...apply the pass.rs change above in "$WORK/vrfkit"

cd tools/vrf-wasm-poc
CARGO_TARGET_DIR="$WORK/target" cargo build --release --target wasm32-unknown-unknown \
  --config "patch.\"https://github.com/yakisoba0728/vrfkit\".vrfkit.path=\"$WORK/vrfkit/crates/vrfkit\""
git checkout Cargo.lock                 # the patched build rewrites the lockfile; keep the committed one

"$WORK/tools/bin/wasm-bindgen" --target nodejs --out-dir "$WORK/pkg-node" \
  "$WORK/target/wasm32-unknown-unknown/release/vrf_wasm_poc.wasm"
node smoke.cjs "$WORK/pkg-node" /path/to/dir-of-vrf-files-outside-the-repo
```

For a browser, generate with `--target web` instead and call `init()` then `parse_vrf` from a Web Worker. That path was
generated but not run in a browser during the spike (only Node's V8 was used).

Without the patch the same build succeeds and then traps on the first file. Do not use `--locked` together with the
`--config patch` flag.
