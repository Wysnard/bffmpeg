#!/usr/bin/env node
// Host wrapper to build and run the reproducible native linux/arm64 Docker benchmark.
// Writes fair native-vs-native results to .100x/bench-linux-arm64.json.

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = process.cwd();
const DOCKER = (() => {
  if (process.env.DOCKER_BIN) return process.env.DOCKER_BIN;
  const probe = spawnSync("docker", ["--version"], { stdio: "ignore" });
  if (!probe.error && probe.status === 0) return "docker";
  if (existsSync("/usr/local/bin/docker")) return "/usr/local/bin/docker";
  return "docker";
})();
const IMAGE = "bffmpeg-bench-arm64";
const RUNS = process.env.BENCH_RUNS || "7";

mkdirSync(path.join(ROOT, ".100x"), { recursive: true });

console.log(`Building ${IMAGE} (--platform linux/arm64)...`);
execFileSync(
  DOCKER,
  ["build", "--platform", "linux/arm64", "-f", "Dockerfile.bench", "-t", IMAGE, "."],
  { cwd: ROOT, stdio: "inherit" }
);

let gitCommit = "working-tree";
try { gitCommit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim(); } catch {}
// Mark results from uncommitted source (scripts and docs do not affect the binary).
try {
  const dirty = execFileSync("git", ["status", "--porcelain", "--", "*.blood", "package.lock"], { cwd: ROOT, encoding: "utf8" }).trim();
  if (dirty) gitCommit += "-dirty";
} catch {}

// Background load skews wall time, so record it with the results.
const hostLoad = os.loadavg()[0];
if (hostLoad > os.cpus().length / 2) {
  console.warn(`Warning: host load is ${hostLoad.toFixed(1)} on ${os.cpus().length} cores; wall times will be noisy.`);
}

console.log(`\nRunning fair native linux/arm64 benchmark (BENCH_RUNS=${RUNS}, commit=${gitCommit})...`);
execFileSync(
  DOCKER,
  [
    "run", "--rm", "--platform", "linux/arm64",
    "-e", `BENCH_RUNS=${RUNS}`,
    "-e", `GIT_COMMIT=${gitCommit}`,
    "-e", `HOST_LOAD=${hostLoad.toFixed(1)}`,
    ...["BENCH_ONE_CORE_RUNS", "BENCH_ONLY"].filter((k) => process.env[k]).flatMap((k) => ["-e", `${k}=${process.env[k]}`]),
    "-v", `${path.join(ROOT, ".100x")}:/out`,
    IMAGE,
  ],
  { cwd: ROOT, stdio: "inherit" }
);
