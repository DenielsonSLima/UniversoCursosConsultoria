import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createPartnerEmailCorrectionDatabase as createDb, ids } from './fixtures/partner-email-correction-harness.mjs';

test('student email-change snapshot exposes only the current student and never writes Auth', async () => {
  const db = await createDb();
  try {
    await db.exec(`CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$
      SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid;
    $$;
    SELECT set_config('request.jwt.claim.sub','${ids.auth}',false);
    UPDATE auth.users SET email_confirmed_at=now() WHERE id='${ids.auth}';
    UPDATE public.parceiros SET tipo='Aluno',status='ativo',email='NEXT@example.com' WHERE id='${ids.student}';`);
    await db.exec(await readFile(new URL('../migrations/20261221195000_student_verified_email_change_snapshot.sql', import.meta.url), 'utf8'));
    const snapshot = async (pid = ids.student) => (await db.query('SELECT public.portal_email_aluno_troca_snapshot($1) result', [pid])).rows[0].result;
    assert.deepEqual(await snapshot(), { status: 'ready', authUserId: ids.auth, current: 'aluno@example.com', target: 'next@example.com' });
    assert.deepEqual(await snapshot(ids.other), { status: 'unavailable' });
    await db.exec(`SELECT set_config('request.jwt.claim.sub','${ids.actor}',false)`);
    assert.deepEqual(await snapshot(), { status: 'unavailable' });
    await db.exec(`SELECT set_config('request.jwt.claim.sub','${ids.auth}',false);
      INSERT INTO auth.users(id,email) VALUES('${ids.other}','another@example.com');
      INSERT INTO auth.identities(user_id,provider_id,provider,identity_data) VALUES
        ('${ids.other}','synthetic-other','google','{"email":"next@example.com"}');`);
    assert.deepEqual(await snapshot(), { status: 'occupied' });
    await db.exec(`DELETE FROM auth.identities WHERE user_id='${ids.other}';
      INSERT INTO public.responsaveis_legais(id,auth_user_id,email,cpf_normalizado)
      VALUES('${ids.other}','${ids.auth}','aluno@example.com','52998224725');`);
    assert.deepEqual(await snapshot(), { status: 'needs_review' });
    const rows = (await db.query('SELECT email FROM auth.users WHERE id=$1',[ids.auth])).rows;
    assert.deepEqual(rows, [{ email: 'aluno@example.com' }]);
    assert.deepEqual((await db.query("SELECT has_function_privilege('anon','public.portal_email_aluno_troca_snapshot(uuid)','EXECUTE') AS allowed")).rows,[{allowed:false}]);
  } finally {
    await db.close();
  }
});
