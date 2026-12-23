import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fixedSignalPlan, validateFixedPlan } from './fixed-signal-plan.ts';

const source = new Uint8Array(readFileSync(new URL('../../../Simulation/scenarios/four-way/network.signals', import.meta.url)));
const rows = new TextDecoder().decode(source).trim().split(/\r?\n/);
const ids = rows.slice(1).filter(line => line.trim().split(/\s+/).length >= 33).map(line => Number(line.split(/\s+/)[0]));
const membership = ids.map((id, index) => ({ id, group: index % 2 }));
const plan = { greens: [12, 20], yellow: 3, allRed: 2, tg: 5 };
test('website timings replace only timing/group fields and preserve physical signals and cameras', () => {
  const next = new TextDecoder().decode(fixedSignalPlan(source, membership, plan)).trim().split('\n');
  assert.equal(validateFixedPlan(plan), 42);
  assert.equal(next[0], rows[0]); assert.equal(next.length, rows.length);
  let cursor = 1;
  const changed = new Set([5,6,7,8,26,27,28,32]);
  for (const member of membership) {
    const before = rows[cursor].trim().split(/\s+/), after = next[cursor].trim().split(/\s+/);
    for (let field = 0; field < before.length; field++) if (!changed.has(field)) assert.equal(after[field], before[field]);
    assert.equal(Number(after[5]) + Number(after[32]), plan.greens[member.group]);
    assert.equal(Number(after[6]), 3); assert.equal(Number(after[26]), 2); assert.equal(Number(after[28]), member.group);
    for (let detector = 1; detector <= Number(before[17]); detector++) assert.equal(next[cursor + detector], rows[cursor + detector]);
    cursor += 1 + Number(before[17]);
  }
});
test('bad timers and incomplete or ambiguous signal membership fail before replacing a run', () => {
  for (const invalid of [{...plan,yellow:0}, {...plan,allRed:-1}, {...plan,tg:12}, {...plan,greens:[NaN,20]}, {...plan,greens:Array(64).fill(600)}]) assert.throws(() => validateFixedPlan(invalid));
  assert.throws(() => fixedSignalPlan(source, membership.slice(1), plan));
  assert.throws(() => fixedSignalPlan(source, membership.map(member => ({ ...member, group: 0 })), plan));
  assert.throws(() => fixedSignalPlan(source, membership.map((member,index) => ({...member,id:index?member.id:membership[1].id})), plan));
  assert.deepEqual(source, new Uint8Array(readFileSync(new URL('../../../Simulation/scenarios/four-way/network.signals', import.meta.url))), 'Original scenario bytes remain unchanged');
});
