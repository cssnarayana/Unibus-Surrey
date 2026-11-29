import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const probe = process.argv.includes('--probe');
const selfPath = fileURLToPath(import.meta.url);
const {
  londonServiceSecondsToEpochMs,
} = await import('../lib/time/london.ts');

function londonClock(date) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${map.year}${map.month}${map.day}|${map.hour}:${map.minute}:${map.second}`;
}

if (probe) {
  process.stdout.write(JSON.stringify({
    londonClock: londonClock(new Date('2026-09-01T11:30:00Z')),
    ordinaryBst: new Date(londonServiceSecondsToEpochMs('20260901', 12 * 3600 + 30 * 60)).toISOString(),
    springBeforeGap: new Date(londonServiceSecondsToEpochMs('20260329', 30 * 60)).toISOString(),
    springMissingHour: new Date(londonServiceSecondsToEpochMs('20260329', 90 * 60)).toISOString(),
    springAfterGap: new Date(londonServiceSecondsToEpochMs('20260329', 150 * 60)).toISOString(),
    autumnBeforeRepeat: new Date(londonServiceSecondsToEpochMs('20261025', 30 * 60)).toISOString(),
    autumnRepeatedHour: new Date(londonServiceSecondsToEpochMs('20261025', 90 * 60)).toISOString(),
    autumnAfterRepeat: new Date(londonServiceSecondsToEpochMs('20261025', 150 * 60)).toISOString(),
    extendedServiceDay: new Date(londonServiceSecondsToEpochMs('20261024', 25 * 3600 + 30 * 60)).toISOString(),
  }));
  process.exit(0);
}

const outputs = ['UTC', 'America/New_York'].map((tzName) => {
  const result = spawnSync(process.execPath, [selfPath, '--probe'], {
    env: { ...process.env, TZ: tzName },
    encoding: 'utf8',
    windowsHide: true,
    cwd: process.cwd(),
  });
  if (result.error) throw new Error(`Timezone probe could not start under ${tzName}: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`Timezone probe failed under ${tzName}: ${result.stderr}`);
  return [tzName, result.stdout.trim()];
});

const expected = JSON.stringify({
  londonClock: '20260901|12:30:00',
  ordinaryBst: '2026-09-01T11:30:00.000Z',
  springBeforeGap: '2026-03-29T00:30:00.000Z',
  springMissingHour: '2026-03-29T01:30:00.000Z',
  springAfterGap: '2026-03-29T01:30:00.000Z',
  autumnBeforeRepeat: '2026-10-24T23:30:00.000Z',
  autumnRepeatedHour: '2026-10-25T00:30:00.000Z',
  autumnAfterRepeat: '2026-10-25T02:30:00.000Z',
  extendedServiceDay: '2026-10-25T00:30:00.000Z',
});

if (outputs[0][1] !== outputs[1][1] || outputs[0][1] !== expected) {
  throw new Error(`Europe/London conversion changed with process timezone: ${JSON.stringify(outputs)}`);
}
console.log(`Timezone regression: PASS (DST gap, repeated hour, extended service day; ${outputs.map(([tzName]) => tzName).join(', ')})`);
