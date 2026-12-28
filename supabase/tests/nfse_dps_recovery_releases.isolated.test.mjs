import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { testModule } from './nfse-reconciliation-fixture.mjs';
const { PGlite } = await import(testModule());
const id = n => `00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
test('release keeps signed DPS, blocks removal and rearms consultation only after claim', async t => {
 const db=new PGlite();
 t.after(()=>db.close());
 await db.exec(`
 CREATE SCHEMA private; CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
 CREATE TABLE private.nfse_individual_operations(id uuid PRIMARY KEY, state text NOT NULL, signed_dps_xml text);
 CREATE TABLE private.nfse_reconciliation_jobs(id uuid PRIMARY KEY, operation_id uuid, target_kind text, target_id uuid, state text, last_code text, lease_token uuid, lease_until timestamptz, next_check_at timestamptz, updated_at timestamptz, attempt_count int);
 CREATE TABLE private.nfse_reconciliation_audit(job_id uuid, action text, attempt_count int, code text);
 CREATE TABLE private.nfse_queue_operation_links(source_kind text,source_id uuid,operation_id uuid);
 CREATE TABLE private.nfse_queue_removals(document_id uuid);
 CREATE FUNCTION private.sync_nfse_reconciliation_job() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.state='PREVIEWED' THEN UPDATE private.nfse_reconciliation_jobs SET state='DONE',last_code='INELIGIBLE' WHERE operation_id=NEW.id; END IF; RETURN NEW; END $$;
 CREATE TRIGGER nfse_reconciliation_issue_enqueue AFTER UPDATE OF state ON private.nfse_individual_operations FOR EACH ROW EXECUTE FUNCTION private.sync_nfse_reconciliation_job();
 `);
 await db.exec(await readFile(new URL('../migrations/20261228131853_nfse_dps_recovery_releases.sql',import.meta.url),'utf8'));
 await db.exec(`
 INSERT INTO private.nfse_individual_operations VALUES ('${id(1)}','AWAITING_CONFIRMATION','signed-xml'),('${id(4)}','PREVIEWED','other-signed');
 INSERT INTO private.nfse_reconciliation_jobs VALUES ('${id(2)}','${id(1)}','ISSUE','${id(1)}','READY','PENDING',null,null,now(),now(),3);
 INSERT INTO private.nfse_queue_operation_links VALUES('ACADEMIC_QUEUE','${id(3)}','${id(1)}');
 INSERT INTO private.nfse_dps_recovery_releases(operation_id,prior_job_id,original_result,signed_sha256,observed_at,observed_http_status,evidence)
 VALUES('${id(1)}','${id(2)}','{"code":"DPS_CONSULTATION_UNCONFIRMED"}',encode(sha256(convert_to('signed-xml','UTF8')),'hex'),now(),404,'test');
 UPDATE private.nfse_individual_operations SET state='PREVIEWED' WHERE id='${id(1)}';
 `);
 const get=async()=> (await db.query('SELECT state,last_code,attempt_count FROM private.nfse_reconciliation_jobs')).rows[0];
 assert.equal((await get()).state,'DONE');
 await assert.rejects(db.exec(`INSERT INTO private.nfse_queue_removals VALUES('${id(3)}')`),/DPS original preservada/);
 await db.exec(`UPDATE private.nfse_individual_operations SET state='PROCESSING' WHERE id='${id(4)}'`);
 assert.equal((await get()).state,'DONE');
 await db.exec(`UPDATE private.nfse_individual_operations SET state='PROCESSING' WHERE id='${id(1)}'`);
 assert.deepEqual(await get(),{state:'READY',last_code:'PENDING',attempt_count:3});
 assert.equal((await db.query("SELECT count(*)::int n FROM private.nfse_reconciliation_audit WHERE code='RECOVERY_REARMED'")).rows[0].n,1);
 assert.equal((await db.query(`SELECT signed_dps_xml FROM private.nfse_individual_operations WHERE id='${id(1)}'`)).rows[0].signed_dps_xml,'signed-xml');
});