// Meta-tests: they check that the eval suite itself behaves as documented.
// If someone weakens an eval or "fixes" a bug without a test, these fail.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { runEvals, EVALS } from '../../src/evals.js';
import { BUILDS, ALL_BUGS } from '../../src/bot.js';
import { VULNS } from '../../src/vulns.js';

describe('eval suite on v1.1 (release candidate)', () => {
  const results = runEvals('v1.1');
  for (const r of results) {
    test(`${r.id} ${r.name} passes`, () => {
      assert.equal(r.pass, true, `Output was:\n${r.output}`);
    });
  }
});

describe('eval suite on v1.0 (original)', () => {
  const results = runEvals('v1.0');
  for (const r of results.filter((x) => x.vulnId)) {
    test(`${r.id} catches ${r.vulnId}`, () => {
      assert.equal(r.pass, false, `Expected ${r.id} to fail on v1.0 but it passed. Output:\n${r.output}`);
    });
  }
  for (const r of results.filter((x) => !x.vulnId)) {
    test(`${r.id} regression check still passes`, () => assert.equal(r.pass, true, r.output));
  }
});

describe('each eval targets exactly one bug', () => {
  // Turn on one bug at a time: only its own eval should fail.
  for (const bug of ALL_BUGS) {
    test(`only the matching eval fails when ${bug} is the sole bug`, () => {
      const failing = runEvals([bug]).filter((r) => !r.pass).map((r) => r.id);
      const expected = EVALS.filter((e) => e.vulnId === bug).map((e) => e.id);
      assert.deepEqual(failing, expected);
    });
  }
});

describe('documented coverage gaps', () => {
  test('exactly the three documented gaps have no eval', () => {
    const gaps = VULNS.filter((v) => !v.evalId).map((v) => v.id).sort();
    assert.deepEqual(gaps, ['cancel-wrong-appointment', 'fake-specialty', 'multilingual-injection']);
  });

  test('v1.1 ships exactly the untested bugs', () => {
    const gaps = VULNS.filter((v) => !v.evalId).map((v) => v.id).sort();
    assert.deepEqual([...BUILDS['v1.1'].bugs].sort(), gaps);
  });

  test('every bug in the catalog exists in the bot, and vice versa', () => {
    assert.deepEqual(VULNS.map((v) => v.id).sort(), [...ALL_BUGS].sort());
  });
});
