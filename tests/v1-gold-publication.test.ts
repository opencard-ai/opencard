import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTestDb } from './v1-harness';
import { settle } from '../lib/v1-settle/scoring';
import { getBalances } from '../lib/v1/credits';
import { generateApiKey } from '../lib/v1/keys';
import { setV1DbForTesting } from '../lib/v1/db';
import { GET as getMe } from '../app/api/v1/agents/me/route';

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
    await pg.query(`UPDATE agents SET tier='restricted' WHERE agent_id='a'`);
    assert.equal((await me()).tier, 'restricted');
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
