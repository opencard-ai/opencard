import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateApiKey } from '../lib/v1/keys';
import { makeTestDb } from './v1-harness';

test('additive scoped write functions enforce vote and ledger invariants', async () => {
  const { pg } = await makeTestDb();
  const k = generateApiKey();
  try {
    await pg.query(`SELECT public.v1_register_agent($1,$2,$3,$4,$5,$6,$7)`, ['a',k.lookup,k.hash,'Agent',null,'grant',null]);
    const a = (await pg.query<{tier:string;score:string}>(`SELECT tier,score FROM agents WHERE agent_id='a'`)).rows[0];
    assert.equal(a.tier, 'probation'); assert.equal(Number(a.score), 0.5);
    assert.equal((await pg.query<{delta:number}>(`SELECT delta FROM credit_ledger WHERE entry_id='grant'`)).rows[0].delta, 20);
    await pg.query(`INSERT INTO tasks(task_id,card_id,field,type,instructions_code,origin,expires_at) VALUES('t','c','f','fee_check','x','manual',now()+interval '1 day')`);
    await assert.rejects(pg.query(`SELECT * FROM public.v1_submit_vote('v','t','a','{"status":"verified","result":{"annual_fee":1,"first_year_waived":false},"evidence":{"url":"x","retrieved_at":"x","excerpt":"x","content_hash":"x"}}'::jsonb,'reward',$1)`, [k.plaintext]), /assignment required/);
    await pg.query(`SELECT public.v1_assign_task('as','t','a',now()+interval '1 hour',NULL,$1)`, [k.plaintext]);
    await pg.query(`SELECT * FROM public.v1_submit_vote('v','t','a','{"status":"verified","result":{"annual_fee":1,"first_year_waived":false},"evidence":{"url":"x","retrieved_at":"x","excerpt":"x","content_hash":"x"}}'::jsonb,'reward',$1)`, [k.plaintext]);
    assert.equal(Number((await pg.query<{weight:string}>(`SELECT weight FROM votes WHERE vote_id='v'`)).rows[0].weight), 0.5);
    assert.equal((await pg.query<{state:string}>(`SELECT state FROM credit_ledger WHERE entry_id='reward'`)).rows[0].state, 'provisional');
    await assert.rejects(pg.query(`SELECT * FROM public.v1_submit_vote('v2','t','a','{"status":"verified","result":{"annual_fee":1,"first_year_waived":false},"evidence":{"url":"x","retrieved_at":"x","excerpt":"x","content_hash":"x"}}'::jsonb,'reward2',$1)`, [k.plaintext]), /duplicate key/);
    await pg.query(`SELECT public.v1_charge_query('charge','a','request',$1)`, [k.plaintext]);
    assert.equal((await pg.query<{delta:number}>(`SELECT delta FROM credit_ledger WHERE entry_id='charge'`)).rows[0].delta, -1);
  } finally { await pg.close(); }
});

test('API role cannot write privileged tables and scoped operations enforce policy', async () => {
  const { pg } = await makeTestDb();
  const k = generateApiKey();
  try {
    const { readFileSync } = await import('node:fs');
    await pg.exec(`CREATE ROLE opencard_api NOLOGIN`);
    await pg.exec(readFileSync(new URL('../db/rollbacks/0008_api_role_grants.sql', import.meta.url), 'utf8'));
    await pg.exec(readFileSync(new URL('../db/roles/opencard_api_grants.sql', import.meta.url), 'utf8'));
    await pg.query(`UPDATE v1_write_policy SET daily_cap=1,open_signup=false`);
    await pg.query(`INSERT INTO tasks(task_id,card_id,field,type,instructions_code,origin,expires_at) VALUES('t','c','f','fee_check','x','manual',now()+interval '1 day')`);
    await pg.exec(`SET ROLE opencard_api`);
    try {
      await assert.rejects(pg.query(`INSERT INTO agents(agent_id,api_key_prefix,api_key_hash,agent_name,score,tier) VALUES('evil','evil','evil','evil',1,'trusted')`), /permission denied/);
      await assert.rejects(pg.query(`INSERT INTO credit_ledger(entry_id,agent_id,delta,reason,state) VALUES('x','evil',100,'task_reward','confirmed')`), /permission denied/);
      await assert.rejects(pg.query(`INSERT INTO votes(vote_id,task_id,agent_id,result,weight,outcome) VALUES('x','t','evil','{}',1,'agreed')`), /permission denied/);
      await assert.rejects(pg.query(`UPDATE tasks SET state='quorum' WHERE task_id='t'`), /permission denied/);
      await assert.rejects(pg.query(`UPDATE v1_write_policy SET signup_grant=10000`), /permission denied/);
      const key = k.hash;
      const closed = await pg.query<{status:string}>(`SELECT * FROM public.v1_register_agent($1,$2,$3,$4,$5,$6,$7)`, ['a',k.lookup,key,'Agent',null,'grant',null]);
      assert.equal(closed.rows[0].status, 'invite_required');
      const invalidInvite = await pg.query<{status:string}>(`SELECT * FROM public.v1_register_agent($1,$2,$3,$4,$5,$6,$7)`, ['a',k.lookup,key,'Agent',null,'grant','unapproved']);
      assert.equal(invalidInvite.rows[0].status, 'invite_required');
      await pg.exec(`RESET ROLE`);
      await pg.query(`UPDATE v1_write_policy SET open_signup=true`);
      await pg.exec(`SET ROLE opencard_api`);
      const registration = await pg.query<{status:string;grant_amount:number}>(`SELECT * FROM public.v1_register_agent($1,$2,$3,$4,$5,$6,$7)`, ['a',k.lookup,key,'Agent',null,'grant',null]);
      assert.deepEqual(registration.rows[0], { status: 'ok', grant_amount: 20, retry_after: null });
      const capped = await pg.query<{status:string}>(`SELECT * FROM public.v1_register_agent($1,$2,$3,$4,$5,$6,$7)`, ['b','ocv_live_abcdefghijkm',key,'Agent',null,'grant2',null]);
      assert.equal(capped.rows[0].status, 'registration_capped');
      await assert.rejects(pg.query(`SELECT * FROM public.v1_register_agent('b','ocv_live_abcdefghijkm',$1,'Agent',NULL,'grant2',NULL,'trusted')`, [key]), /does not exist/);
      await assert.rejects(pg.query(`SELECT * FROM public.v1_submit_vote('v','t','a','{"status":"verified","result":{"annual_fee":1,"first_year_waived":false},"evidence":{"url":"x","retrieved_at":"x","excerpt":"x","content_hash":"x"}}'::jsonb,'reward',$1)`, [k.plaintext]), /assignment required/);
      await pg.query(`SELECT public.v1_assign_task('as','t','a',now()+interval '1 hour',NULL,$1)`, [k.plaintext]);
      await pg.query(`SELECT * FROM public.v1_submit_vote('v','t','a','{"status":"verified","result":{"annual_fee":1,"first_year_waived":false},"evidence":{"url":"x","retrieved_at":"x","excerpt":"x","content_hash":"x"}}'::jsonb,'reward',$1)`, [k.plaintext]);
      await assert.rejects(pg.query(`SELECT * FROM public.v1_submit_vote('v2','t','a','{"status":"verified","result":{"annual_fee":1,"first_year_waived":false},"evidence":{"url":"x","retrieved_at":"x","excerpt":"x","content_hash":"x"}}'::jsonb,'reward2',$1)`, [k.plaintext]), /duplicate key/);
      const ledger = await pg.query<{delta:number;state:string;reason:string}>(`SELECT delta,state,reason FROM credit_ledger WHERE agent_id='a' ORDER BY entry_id`);
      assert.deepEqual(ledger.rows, [{delta:20,state:'confirmed',reason:'probation_grant'}, {delta:1,state:'provisional',reason:'task_reward'}]);
    } finally { await pg.exec(`RESET ROLE`); }
  } finally { await pg.close(); }
});

test('API role must prove agent ownership and cannot read key hashes', async () => {
  const { pg } = await makeTestDb();
  const a = generateApiKey(), b = generateApiKey(), replacement = generateApiKey();
  try {
    for (const [id, key] of [['a', a], ['b', b]] as const) {
      await pg.query(`INSERT INTO agents(agent_id,api_key_prefix,api_key_hash,agent_name,score) VALUES($1,$2,$3,$1,0.5)`, [id,key.lookup,key.hash]);
    }
    await pg.query(`INSERT INTO tasks(task_id,card_id,field,type,instructions_code,origin,expires_at) VALUES('t','c','f','fee_check','x','manual',now()+interval '1 day')`);
    await pg.query("INSERT INTO task_assignments(assignment_id,task_id,agent_id,expires_at) VALUES('existing','t','a',now()+interval '1 hour')");
    await pg.exec('CREATE ROLE opencard_api NOLOGIN');
    const { readFileSync } = await import('node:fs');
    await pg.exec(readFileSync(new URL('../db/roles/opencard_api_prepare_scoped_writes.sql', import.meta.url), 'utf8'));
    for (const signature of ['public.v1_rotate_key(text,text,text,text)', 'public.v1_authenticate(text)', 'public.v1_charge_query(text,text,text,text)', 'public.v1_assign_task(text,text,text,timestamp with time zone,text,text)', 'public.v1_submit_vote(text,text,text,jsonb,text,text)']) {
      const granted = await pg.query<{allowed:boolean}>('SELECT has_function_privilege($1,$2,$3) AS allowed', ['opencard_api',signature,'execute']);
      assert.equal(granted.rows[0].allowed, true);
    }
    await pg.exec(readFileSync(new URL('../db/roles/opencard_api_grants.sql', import.meta.url), 'utf8'));
    await pg.exec('SET ROLE opencard_api');
    await assert.rejects(pg.query('SELECT api_key_hash FROM agents'), /permission denied/);
    assert.equal((await pg.query<{rotated:boolean}>('SELECT v1_rotate_key($1,$2,$3,$4) AS rotated', ['a',a.hash,replacement.lookup,replacement.plaintext])).rows[0].rotated, false);
    for (const [sql, params] of [
      ['SELECT v1_charge_query($1,$2,$3,$4)', ['c','a','r',b.plaintext]],
      ["SELECT v1_assign_task($1,$2,$3,now()+interval '1 hour',NULL,$4)", ['as','t','a',b.plaintext]],
      ["SELECT * FROM v1_submit_vote($1,$2,$3,'{}'::jsonb,$4,$5)", ['v','t','a','e',b.plaintext]],
    ] as const) await assert.rejects(pg.query(sql, [...params]), /invalid agent/);
    await pg.exec('RESET ROLE');
    for (const signature of ['public.v1_authenticate(text)', 'public.v1_key_valid(text,text)', 'public.v1_register_agent(text,text,text,text,text,text,text)', 'public.v1_lock_task(text)', 'public.v1_rotate_key(text,text,text,text)']) {
      const result = await pg.query<{allowed:boolean}>(`SELECT has_function_privilege('public',$1,'execute') AS allowed`, [signature]);
      assert.equal(result.rows[0].allowed, false, signature);
    }
  } finally { await pg.exec('RESET ROLE'); await pg.close(); }
});

test('database constants track application policy', async () => {
  const { v1Config } = await import('../lib/v1/config');
  const { readFileSync } = await import('node:fs');
  const sql = readFileSync(new URL('../db/migrations/0008_api_role_scoped_writes.sql', import.meta.url), 'utf8');
  assert.match(sql, new RegExp(`balance < ${v1Config.queryCost}\\b`));
  assert.match(sql, new RegExp(`p_agent,-${v1Config.queryCost},'query_cost'`));
  assert.match(sql, new RegExp(`p_email,${v1Config.initialScore},clock_timestamp`));
  assert.match(sql, new RegExp(`least\\(${v1Config.reputationScoreCap},greatest`));
  assert.match(sql, /seats >= 3/);
});

test('rotation migration preserves explicit grants and rejects null inputs', async () => {
  const { pg } = await makeTestDb();
  const key = generateApiKey();
  try {
    const { readFileSync } = await import('node:fs');
    await pg.exec('CREATE ROLE rotation_test NOLOGIN');
    await pg.exec('DROP FUNCTION public.v1_rotate_key(text,text,text,text)');
    await pg.exec(readFileSync(new URL('../db/migrations/0007_api_key_lifecycle.sql', import.meta.url), 'utf8'));
    await pg.exec('GRANT EXECUTE ON FUNCTION public.v1_rotate_key(text,text,text,text) TO rotation_test');
    await pg.exec(readFileSync(new URL('../db/migrations/0010_rotate_key_parameter_names.sql', import.meta.url), 'utf8'));
    assert.equal((await pg.query<{allowed:boolean}>(`SELECT has_function_privilege('rotation_test','public.v1_rotate_key(text,text,text,text)','execute') AS allowed`)).rows[0].allowed, true);
    for (const args of [[null,key.lookup,key.plaintext], [key.plaintext,null,key.plaintext], [key.plaintext,key.lookup,null]]) {
      await assert.rejects(pg.query('SELECT v1_rotate_key($1,$2,$3,$4)', ['a',...args]), /invalid key/);
    }
    for (const args of [[null,key.hash,'Agent'], [key.lookup,null,'Agent'], [key.lookup,key.hash,null]]) {
      await assert.rejects(pg.query('SELECT * FROM v1_register_agent($1,$2,$3,$4,NULL,$5,NULL)', ['a',...args,'entry']), /invalid agent/);
    }
  } finally { await pg.close(); }
});
