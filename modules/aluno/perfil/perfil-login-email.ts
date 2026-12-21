export type StudentLoginEmailSnapshot =
  | { status: 'same' | 'occupied' | 'needs_review' | 'unavailable' }
  | { status: 'ready'; authUserId: string; current: string; target: string };

export async function requestVerifiedStudentEmailChange(
  deps: { read: () => Promise<StudentLoginEmailSnapshot>; update: (target: string, authUserId: string) => Promise<void> },
  expected: StudentLoginEmailSnapshot,
): Promise<void> {
  const fresh = await deps.read();
  if (fresh.status === 'occupied') throw Object.assign(new Error('Endereço em uso.'), { code: 'email_exists' });
  if (expected.status !== 'ready' || fresh.status !== 'ready' || !fresh.target
    || expected.authUserId !== fresh.authUserId || expected.current !== fresh.current || expected.target !== fresh.target) {
    throw new Error('O cadastro ou o login mudou.');
  }
  await deps.update(fresh.target, fresh.authUserId);
}
