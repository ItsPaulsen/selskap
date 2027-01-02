// Loot Council's upgrade % from WoWSims itself (user, 2027-01-02: the % has to be right): runs its
// command line on each raider's BiS set and on the same set with what they wear in one slot, and
// keeps the dps in site/data/sims.json ({ version, dps: { key: dps } }, loot-rules.mjs simKey). Only
// sets not simmed yet are run, so an hour when no one changed gear runs nothing. A tank's is threat.
// scripts/data/sims has the setup per spec: WoWSims' own request (its page's Export → CLI, with the
// spec's default talents, rotation, buffs and fight), and the enchant per slot, the same in every set.
// The release is pinned with its checksums: to move to a newer one, change both, and everything is
// simmed anew over the next runs (the old numbers stay until then).
// By hand: node scripts/sims.mjs [path to wowsimcli] fills what's missing

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { lootTable, actingPhase, pageConfig, fromCouncil, simRuns } from '../site/loot-rules.mjs';

const exec = promisify(execFile);
const VERSION = 'v1.0.189';
const SHA256 = '2162c4d5c4dad4d46fbcf113f297284e0e16b11d92c1a0acc7ce7f36337e9bb7'; // wowsimcli_linux_amd64.zip, from the release's checksums.txt
const ITERATIONS = 12500; // the page's own: about ±0.05 % on each set
const PER_RUN = 60; // a few seconds each on GitHub's runner
const SETUPS = new URL('data/sims/', import.meta.url);

// The command line, downloaded and checked
async function download() {
  const res = await fetch(`https://github.com/wowsims/forever/releases/download/${VERSION}/wowsimcli_linux_amd64.zip`);
  if (!res.ok) throw new Error(`download: ${res.status}`);
  const zip = Buffer.from(await res.arrayBuffer());
  const sum = crypto.createHash('sha256').update(zip).digest('hex');
  if (sum !== SHA256) throw new Error(`download: checksum ${sum}`);
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'wowsims-'));
  await fs.writeFile(path.join(dir, 'cli.zip'), zip);
  await exec('unzip', ['-q', 'cli.zip'], { cwd: dir });
  const file = (await fs.readdir(dir)).find((f) => f.startsWith('wowsimcli'));
  await fs.chmod(path.join(dir, file), 0o755);
  return path.join(dir, file);
}

// A caster's weapon enchant goes by the weapon: Spellblasting on a two-hander, else Revelation for a
// mage and Spell Power for a warlock (loot-specs.mjs cast), with Wisdom on the off hand
const CASTER = { arcane: 8217, aff: 2504, ele: 8217 };
export function simRequest({ enchants, request }, { setup, gear }, items) {
  const body = structuredClone(request);
  const own = [...enchants];
  if (CASTER[setup]) {
    own[14] = items[gear[14]]?.hand === 4 ? 7662 : CASTER[setup];
    own[15] = items[gear[15]]?.type === 13 ? 0 : own[15] || 7661;
  }
  body.raid.parties[0].players[0].equipment = { items: Array.from({ length: 17 }, (_, s) => (gear[s] ? { id: gear[s], ...(own[s] && { enchant: own[s] }) } : {})) };
  return { ...body, requestId: 'selskap', simOptions: { iterations: ITERATIONS, randomSeed: '1' } };
}

// Sims what's missing and writes the file when it changed. cli: a path, else downloaded. A problem
// here never fails the run: the page goes by the weights for what isn't simmed
export async function runSims(table, loot, file, { cli, perRun = PER_RUN } = {}) {
  const old = await fs.readFile(file, 'utf8').then(JSON.parse).catch(() => null);
  const runs = simRuns(table, loot);
  // What no one needs any more goes; another version's stay until they're simmed again
  const dps = Object.fromEntries(runs.filter((r) => old?.dps[r.key]).map((r) => [r.key, old.dps[r.key]]));
  const stale = new Set(old?.version === VERSION ? old.stale || [] : Object.keys(dps));
  const todo = [...runs.filter((r) => !dps[r.key]), ...runs.filter((r) => dps[r.key] && stale.has(r.key))];
  let dir;
  let done = 0;
  try {
    if (todo.length) {
      const exe = cli || await download();
      dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sims-'));
      const queue = todo.slice(0, perRun);
      // A sim uses a few cores itself
      await Promise.all(Array.from({ length: Math.max(1, Math.floor(os.cpus().length / 6)) }, async (_, n) => {
        const [input, output] = ['in', 'out'].map((f) => path.join(dir, `${f}${n}.json`));
        for (let run = queue.shift(); run; run = queue.shift()) {
          const setup = JSON.parse(await fs.readFile(new URL(`${run.setup}.json`, SETUPS), 'utf8'));
          await fs.writeFile(input, JSON.stringify(simRequest(setup, run, loot.items)));
          await exec(exe, ['sim', '--infile', input, '--outfile', output], { timeout: 60000 });
          const result = JSON.parse(await fs.readFile(output, 'utf8'));
          const player = result.raidMetrics?.parties[0].players[0];
          const value = run.setup === 'prot' ? player?.threat?.avg : player?.dps?.avg;
          if (!(value > 0)) throw new Error(`${run.setup}: ${result.error?.message || 'no result'}`);
          dps[run.key] = Math.round(value * 100) / 100;
          stale.delete(run.key);
          done++;
        }
      }));
    }
  } catch (err) {
    console.log(`::warning::WoWSims: ${err.message}`);
  } finally {
    if (dir) await fs.rm(dir, { recursive: true, force: true });
  }
  const left = [...stale].filter((k) => dps[k]).sort();
  const next = JSON.stringify({ version: VERSION, ...(left.length && { stale: left }), dps: Object.fromEntries(Object.entries(dps).sort(([a], [b]) => (a < b ? -1 : 1))) });
  if (next !== JSON.stringify(old)) await fs.writeFile(file, next);
  if (todo.length) console.log(`WoWSims: ${done} of ${todo.length} sets simmed`);
  return done;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const site = new URL('../site/', import.meta.url);
  const read = async (f) => JSON.parse(await fs.readFile(new URL(f, site), 'utf8'));
  const [roster, cfg, loot] = await Promise.all(['data/roster.json', 'config.json', 'data/loot.json'].map(read));
  const config = { ...pageConfig(cfg), gearMinLevel: roster.gearMinLevel, faction: roster.guild.faction };
  const phase = actingPhase(loot, config);
  const table = lootTable({ loot, members: roster.members, ...fromCouncil(roster.members, phase), phase, config });
  await runSims(table, loot, fileURLToPath(new URL('data/sims.json', site)), { cli: process.argv[2], perRun: Infinity });
}
