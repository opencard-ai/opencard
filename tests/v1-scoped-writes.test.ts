import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTestDb } from './v1-harness';

test('additive scoped write functions enforce vote and ledger invariants', async () => {
  const { pg } = await makeTestDb();
  try {
    await pg.query(`SELECT public.v1_register_agent($1,$2,$3,$4,$5,$6,$7)`, ['a','ocv_live_abcdefghijkl',`sha256:${'a'.repeat(64)}`,'Agent',null,'grant',null]);
    const a = (await pg.query<{tier:string;score:string}>(`SELECT tier,score FROM agents WHERE agent_id='a'`)).rows[0];
    assert.equal(a.tier, 'probation'); assert.equal(Number(a.score), 0.5);
    assert.equal((await pg.query<{delta:number}>(`SELECT delta FROM credit_ledger WHERE entry_id='grant'`)).rows[0].delta, 20);
    await pg.query(`INSERT INTO tasks(task_id,card_id,field,type,instructions_code,origin,expires_at) VALUES('t','c','f','fee_check','x','manual',now()+interval '1 day')`);
    await assert.rejects(pg.query(`SELECT * FROM public.v1_submit_vote('v','t','a','{"status":"verified"}'::jsonb,'reward')`), /assignment required/);
    await pg.query(`SELECT public.v1_assign_task('as','t','a',now()+interval '1 hour',NULL)`);
    await pg.query(`SELECT * FROM public.v1_submit_vote('v','t','a','{"status":"verified"}'::jsonb,'reward')`);
    assert.equal(Number((await pg.query<{weight:string}>(`SELECT weight FROM votes WHERE vote_id='v'`)).rows[0].weight), 0.5);
    assert.equal((await pg.query<{state:string}>(`SELECT state FROM credit_ledger WHERE entry_id='reward'`)).rows[0].state, 'provisional');
    await assert.rejects(pg.query(`SELECT * FROM public.v1_submit_vote('v2','t','a','{"status":"verified"}'::jsonb,'reward2')`), /duplicate key/);
    await pg.query(`SELECT public.v1_charge_query('charge','a','request')`);
    assert.equal((await pg.query<{delta:number}>(`SELECT delta FROM credit_ledger WHERE entry_id='charge'`)).rows[0].delta, -1);
  } finally { await pg.close(); }
});

test('API role cannot write privileged tables and scoped operations enforce policy', async () => {
  const { pg } = await makeTestDb();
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
      const key = `sha256:${'a'.repeat(64)}`;
      const closed = await pg.query<{status:string}>(`SELECT * FROM public.v1_register_agent($1,$2,$3,$4,$5,$6,$7)`, ['a','ocv_live_abcdefghijkl',key,'Agent',null,'grant',null]);
      assert.equal(closed.rows[0].status, 'invite_required');
      const invalidInvite = await pg.query<{status:string}>(`SELECT * FROM public.v1_register_agent($1,$2,$3,$4,$5,$6,$7)`, ['a','ocv_live_abcdefghijkl',key,'Agent',null,'grant','unapproved']);
      assert.equal(invalidInvite.rows[0].status, 'invite_required');
      await pg.exec(`RESET ROLE`);
      await pg.query(`UPDATE v1_write_policy SET open_signup=true`);
      await pg.exec(`SET ROLE opencard_api`);
      const registration = await pg.query<{status:string;grant_amount:number}>(`SELECT * FROM public.v1_register_agent($1,$2,$3,$4,$5,$6,$7)`, ['a','ocv_live_abcdefghijkl',key,'Agent',null,'grant',null]);
      assert.deepEqual(registration.rows[0], { status: 'ok', grant_amount: 20, retry_after: null });
      const capped = await pg.query<{status:string}>(`SELECT * FROM public.v1_register_agent($1,$2,$3,$4,$5,$6,$7)`, ['b','ocv_live_abcdefghijkm',key,'Agent',null,'grant2',null]);
      assert.equal(capped.rows[0].status, 'registration_capped');
      await assert.rejects(pg.query(`SELECT * FROM public.v1_register_agent('b','ocv_live_abcdefghijkm',$1,'Agent',NULL,'grant2',NULL,'trusted')`, [key]), /does not exist/);
      await assert.rejects(pg.query(`SELECT * FROM public.v1_submit_vote('v','t','a','{"status":"verified"}'::jsonb,'reward')`), /assignment required/);
      await pg.query(`SELECT public.v1_assign_task('as','t','a',now()+interval '1 hour',NULL)`);
      await pg.query(`SELECT * FROM public.v1_submit_vote('v','t','a','{"status":"verified"}'::jsonb,'reward')`);
      await assert.rejects(pg.query(`SELECT * FROM public.v1_submit_vote('v2','t','a','{"status":"verified"}'::jsonb,'reward2')`), /duplicate key/);
      const ledger = await pg.query<{delta:number;state:string;reason:string}>(`SELECT delta,state,reason FROM credit_ledger WHERE agent_id='a' ORDER BY entry_id`);
      assert.deepEqual(ledger.rows, [{delta:20,state:'confirmed',reason:'probation_grant'}, {delta:1,state:'provisional',reason:'task_reward'}]);
    } finally { await pg.exec(`RESET ROLE`); }
  } finally { await pg.close(); }
});
