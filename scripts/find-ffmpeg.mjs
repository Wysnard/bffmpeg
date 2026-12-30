// Locates ffmpeg and ffprobe across FFMPEG/FFPROBE env vars, PATH, Homebrew (/opt/homebrew/bin), and /usr/local/bin.
// Exits cleanly with a single actionable install line instead of a raw Node ENOENT stack trace.

import { accessSync, constants, existsSync } from "node:fs";
import path from "node:path";

function isExecutable(p) {
  try {
    accessSync(p, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function searchBinary(name, envKey) {
  const override = process.env[envKey];
  if (override) {
    if (existsSync(override) && isExecutable(override)) return override;
    console.error(`${envKey}='${override}' was not found or is not executable.`);
    process.exit(1);
  }
  const dirs = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
  const candidates = [
    ...dirs.map((d) => path.join(d, name)),
    `/opt/homebrew/bin/${name}`,
    `/usr/local/bin/${name}`,
    `/usr/bin/${name}`,
  ];
  for (const c of candidates) {
    if (existsSync(c) && isExecutable(c)) return c;
  }
  console.error(
    `${name} was not found on PATH (required for conformance/benchmark comparison). Install with \`brew install ffmpeg\` (macOS) or \`apt install ffmpeg\` (Linux), or set ${envKey}=/path/to/${name}.`
  );
  process.exit(1);
}

export function findFfmpeg() {
  return searchBinary("ffmpeg", "FFMPEG");
}

export function findFfprobe() {
  return searchBinary("ffprobe", "FFPROBE");
}
