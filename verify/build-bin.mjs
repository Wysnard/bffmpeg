// Helper for verify/ property checkers: compiles the current working tree's Blood source
// into a content-hashed dev binary in os.tmpdir() (~0.7s on source change, 0ms on cache hit).
// Guarantees `100x verify mutate` always executes the mutated .blood source, never a stale binary.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";

function collectBloodFiles(dir, out = []) {
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    if (ent.name.startsWith(".") || ent.name === "verify" || ent.name === "node_modules") continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) collectBloodFiles(full, out);
    else if (ent.name.endsWith(".blood") && !ent.name.endsWith("_tests.blood")) out.push(full);
  }
  return out;
}

export function ensureVerifyBinary(cwd = process.cwd()) {
  const files = collectBloodFiles(cwd).sort();
  const h = createHash("sha256");
  for (const f of files) {
    h.update(path.relative(cwd, f));
    h.update("\0");
    h.update(readFileSync(f));
    h.update("\0");
  }
  const digest = h.digest("hex").slice(0, 16);
  const cacheDir = path.join(os.tmpdir(), "bffmpeg-verify-bins");
  mkdirSync(cacheDir, { recursive: true });
  const binPath = path.join(cacheDir, `bffmpeg-dev-${digest}`);
  if (!existsSync(binPath) || statSync(binPath).size === 0) {
    execFileSync("blood", ["build", "--dev", "-o", binPath], {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 60000,
    });
  }
  return binPath;
}
