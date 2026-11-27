// Smoke test for the wasm build: node smoke.cjs <wasm-bindgen --target nodejs output dir> <dir of .vrf files>
// Prints aggregate numbers only (no player ids, no names). Local use; the .vrf directory must be outside the repo.
const fs = require("fs");
const path = require("path");

const [pkgDir, vrfDir] = process.argv.slice(2);
if (!pkgDir || !vrfDir) {
  console.error("usage: node smoke.cjs <pkg-dir> <vrf-dir>");
  process.exit(2);
}
const repoRoot = path.resolve(__dirname, "..", "..");
if (path.resolve(vrfDir).startsWith(repoRoot + path.sep)) {
  console.error("refused: the .vrf directory is inside the repository");
  process.exit(2);
}
const { parse_vrf } = require(path.resolve(pkgDir, "vrf_wasm_poc.js"));

let failed = 0;
for (const name of fs.readdirSync(vrfDir).filter((f) => f.endsWith(".vrf")).sort()) {
  const bytes = new Uint8Array(fs.readFileSync(path.join(vrfDir, name)));
  const times = [];
  let json;
  try {
    for (let i = 0; i < 5; i++) {
      const t0 = process.hrtime.bigint();
      json = parse_vrf(bytes, 125); // thin each track to one sample per 125 ms (8 Hz)
      times.push(Number(process.hrtime.bigint() - t0) / 1e6);
    }
  } catch (err) {
    failed++;
    console.log(`FAIL  ${name}  ${err && err.message ? err.message : err}`);
    continue;
  }
  const r = JSON.parse(json);
  console.log(
    `PASS  ${name}  build=${r.branch.split("release-").pop()} bytes=${bytes.length} ` +
      `first_ms=${times[0].toFixed(1)} best_ms=${Math.min(...times).toFixed(1)} ` +
      `movement_rows=${r.counts.movement_rows} casts=${r.ability_casts.length} ` +
      `barrier_drops=${r.phases.filter((p) => p.phase === 4).length} verdict=${r.block_verdict}`
  );
}
process.exit(failed ? 1 : 0);
