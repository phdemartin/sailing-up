import fs from 'node:fs';
import path from 'node:path';

const LINUX_DIR = path.resolve('exports/itchio/linux-unpacked');
const WIN_DIR = path.resolve('exports/itchio/win-unpacked');

if (fs.existsSync(LINUX_DIR)) {
  const exePath = path.join(LINUX_DIR, 'tally-ho-sailing-simulator');
  const binPath = path.join(LINUX_DIR, 'tally-ho-sailing-simulator.bin');

  if (fs.existsSync(exePath) && !fs.existsSync(binPath)) {
    // Only rename if it's still the ELF binary (not already our wrapper script)
    const head = fs.readFileSync(exePath).subarray(0, 4);
    if (head[0] === 0x7f && head[1] === 0x45 && head[2] === 0x4c && head[3] === 0x46) {
      fs.renameSync(exePath, binPath);
    }
  }

  if (fs.existsSync(binPath)) {
    const wrapper = `#!/usr/bin/env bash
set -euo pipefail
DIR="$(cd "$(dirname "\${BASH_SOURCE[0]}")" && pwd)"
exec "$DIR/tally-ho-sailing-simulator.bin" --no-sandbox "$@"
`;
    fs.writeFileSync(exePath, wrapper, { mode: 0o755 });
    fs.chmodSync(exePath, 0o755);
    fs.chmodSync(binPath, 0o755);
  }

  // Also provide a friendly named launcher symlink & .itch.toml manifest
  const friendlyLauncher = path.join(LINUX_DIR, 'Sailing-Up');
  if (fs.existsSync(friendlyLauncher)) fs.unlinkSync(friendlyLauncher);
  fs.symlinkSync('tally-ho-sailing-simulator', friendlyLauncher);

  fs.writeFileSync(
    path.join(LINUX_DIR, '.itch.toml'),
    `[[actions]]\nname = "play"\npath = "tally-ho-sailing-simulator"\n`,
  );
  console.log('✓ Linux unpacked wrapper (--no-sandbox) + .itch.toml ready');
}

if (fs.existsSync(WIN_DIR)) {
  fs.writeFileSync(
    path.join(WIN_DIR, '.itch.toml'),
    `[[actions]]\nname = "play"\npath = "Sailing Up.exe"\n`,
  );
  console.log('✓ Windows unpacked .itch.toml ready');
}
