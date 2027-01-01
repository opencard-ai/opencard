import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTestDb } from './v1-harness';

test('additive scoped write functions enforce vote and ledger invariants', async () => {
  const { pg } = await makeTestDb();
  try {
    await pg.query(`SELECT public.v1_register_agent($1,$2,$3,$4,$5,$6)`, ['a','ocv_live_abcdefghijkl',`sha256:${'a'.repeat(64)}`,'Agent',null,'grant']);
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
