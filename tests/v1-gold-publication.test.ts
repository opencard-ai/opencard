import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTestDb } from './v1-harness';
import { settle } from '../lib/v1-settle/scoring';
import { getBalances } from '../lib/v1/credits';
import { generateApiKey } from '../lib/v1/keys';
import { setV1DbForTesting } from '../lib/v1/db';
import { GET as getMe } from '../app/api/v1/agents/me/route';
import { pickTasks } from '../lib/v1/tasks';

test('gold accounting publishes on a global epoch, including sparse agents', async () => {
  const { db, pg } = await makeTestDb();
  try {
    const key = generateApiKey();
    for (const id of ['a','b','c']) await pg.query(`INSERT INTO agents(agent_id,api_key_prefix,api_key_hash,agent_name,score) VALUES($1,$2,$3,$1,0.5)`, [id, id === 'a' ? key.lookup : id, id === 'a' ? key.hash : id]);
    setV1DbForTesting(db);
    process.env.V1_API_ENABLED = 'true';
    const me = async () => {
      const response = await getMe(new Request('http://localhost/api/v1/agents/me', { headers: { authorization: `Bearer ${key.plaintext}` } }));
      assert.equal(response.status, 200);
      return { body: await response.json(), balance: response.headers.get('x-credits-balance'), tier: response.headers.get('x-reputation-tier') };
    };
    const snapshot = async () => (await pg.query(`SELECT public_score,public_tier,public_gold_accuracy,public_tasks_completed FROM agents WHERE agent_id='a'`)).rows[0];
    const initial = await snapshot();
    for (let n = 1; n <= 3; n++) {
      await pg.query(`INSERT INTO tasks(task_id,card_id,field,type,instructions_code,origin,is_gold,state,expires_at) VALUES($1,'c','f','fee_check','x','manual',true,'quorum',now()+interval '1 day')`, [`t${n}`]);
      await pg.query(`INSERT INTO task_gold_answers(task_id,gold_answer) VALUES($1,'{"annual_fee":1}')`, [`t${n}`]);
      for (const id of ['a','b','c']) {
        const vote = `${id}${n}`;
        await pg.query(`INSERT INTO votes(vote_id,task_id,agent_id,result,weight,outcome) VALUES($1,$2,$3,'{"result":{"annual_fee":1}}',0.5,'pending')`, [vote, `t${n}`, id]);
        await pg.query(`INSERT INTO credit_ledger(entry_id,agent_id,delta,reason,ref_id,state) VALUES($1,$2,1,'task_reward',$3,'provisional')`, [`l${vote}`,id,vote]);
      }
      const before = await me();
      await settle(db);
      assert.deepEqual(await me(), before);
      const balance = await getBalances(db, 'a');
      if (n <= 3) {
        assert.deepEqual(await snapshot(), initial);
        assert.deepEqual(balance, { balance: 0, pending: n });
        const internal = (await pg.query<{gold_accuracy:string}>(`SELECT gold_accuracy FROM agents WHERE agent_id='a'`)).rows[0];
        assert.equal(Number(internal.gold_accuracy), 1);

      }
    }
    assert.deepEqual((await pg.query(`SELECT tier,public_tier FROM agents WHERE agent_id='a'`)).rows[0], { tier: 'standard', public_tier: 'probation' });
    await pg.query(`INSERT INTO sources_whitelist(pattern,issuer,kind,dispatchable,fields) VALUES('https://example.com/*','example','official',true,'["f"]')`);
    for (const [id, type] of [['link','link_check'],['fee','fee_check']]) {
      await pg.query(`INSERT INTO tasks(task_id,card_id,field,type,instructions_code,origin,allowed_sources,expires_at) VALUES($1,'c','f',$2,'x','manual','["https://example.com/test"]',now()+interval '1 day')`, [id,type]);
    }
    let probationPreference: unknown;
    const picked = await db.transaction(tx => pickTasks({
      query: (sql, params) => {
        if (sql.includes('ORDER BY CASE WHEN $5')) probationPreference = params?.[3];
        return tx.query(sql, params);
      },
    }, 'a', 1, () => 1, null, key.plaintext));
    assert.equal(probationPreference, true);
    assert.equal(picked[0]?.type, 'link_check');
    await pg.query(`UPDATE agents SET tier='restricted' WHERE agent_id='a'`);
    assert.equal((await me()).tier, 'restricted');
    assert.equal((await pg.query<{tier:string}>(`SELECT tier FROM v1_lock_agent('a')`)).rows[0].tier, 'restricted');
    for (const sql of [
      `SELECT v1_charge_query('charge','a','request',$1)`,
      `SELECT v1_assign_task('as2','fee','a',now()+interval '1 hour',NULL,$1)`,
      `SELECT * FROM v1_submit_vote('v','link','a','{}'::jsonb,'reward',$1)`,
    ]) await assert.rejects(pg.query(sql, [key.plaintext]), /invalid agent/);
    await pg.query(`UPDATE v1_publication_epoch SET published_week = published_week - interval '1 week'`);
    await settle(db);
    const state = (await pg.query<{tier:string;public_tier:string}>(`SELECT tier,public_tier FROM agents WHERE agent_id='a'`)).rows[0];
    assert.equal(state.public_tier, state.tier);
    assert.deepEqual(await getBalances(db, 'a'), { balance: 3, pending: 0 });
  } finally { setV1DbForTesting(null); delete process.env.V1_API_ENABLED; await pg.close(); }
});

test('consensus-only rewards become spendable at the next global epoch', async () => {
  const { db, pg } = await makeTestDb();
  try {
    for (const id of ['sparse','b','c']) await pg.query(`INSERT INTO agents(agent_id,api_key_prefix,api_key_hash,agent_name,score) VALUES($1,$1,$1,$1,0.5)`, [id]);
    await pg.query(`INSERT INTO tasks(task_id,card_id,field,type,instructions_code,origin,state,expires_at) VALUES('regular','c','annual_fee','fee_check','x','manual','quorum',now()+interval '1 day')`);
    for (const id of ['sparse','b','c']) {
      await pg.query(`INSERT INTO votes(vote_id,task_id,agent_id,result,weight,outcome) VALUES($1,'regular',$1,'{"result":{"annual_fee":1,"first_year_waived":false}}',0.5,'pending')`, [id]);
      await pg.query(`INSERT INTO credit_ledger(entry_id,agent_id,delta,reason,ref_id,state) VALUES($1,$2,1,'task_reward',$2,'provisional')`, [`l${id}`,id]);
    }
    await settle(db);
    assert.deepEqual(await getBalances(db, 'sparse'), { balance: 0, pending: 1 });
    await pg.query(`UPDATE v1_publication_epoch SET published_week=published_week-interval '1 week'`);
    await settle(db);
    assert.deepEqual(await getBalances(db, 'sparse'), { balance: 1, pending: 0 });
  } finally { await pg.close(); }
});
