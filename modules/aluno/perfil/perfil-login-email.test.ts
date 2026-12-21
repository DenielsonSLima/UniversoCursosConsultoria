import test from 'node:test';
import assert from 'node:assert/strict';
import { requestVerifiedStudentEmailChange, type StudentLoginEmailSnapshot } from './perfil-login-email.ts';

const expected = { status: 'ready', authUserId: 'fake-uid', current: 'old@example.invalid', target: 'new@example.invalid' } as const;
test('ready change delegates exactly the confirmed-in-UI target to the native flow', async () => {
  const calls: string[][] = [];
  await requestVerifiedStudentEmailChange({ read: async () => expected, update: async (email, uid) => { calls.push([email, uid]); } }, expected);
  assert.deepEqual(calls, [['new@example.invalid', 'fake-uid']]);
});
test('identity changes, stale target/current, and ineligible or occupied email never dispatch', async () => {
  const cases: StudentLoginEmailSnapshot[] = [
    { ...expected, authUserId: 'different' }, { ...expected, target: 'changed@example.invalid' },
    { ...expected, current: 'changed@example.invalid' }, { status: 'needs_review' }, { status: 'occupied' },
    { status: 'same' }, { status: 'unavailable' },
  ];
  for (const value of cases) {
    let called = false;
    await assert.rejects(requestVerifiedStudentEmailChange({ read: async () => value, update: async () => { called = true; } }, expected));
    assert.equal(called, false);
  }
});
