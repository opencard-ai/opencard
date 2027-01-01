import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTestDb } from './v1-harness';
import { settle } from '../lib/v1-settle/scoring';
import { getBalances } from '../lib/v1/credits';
import { generateApiKey } from '../lib/v1/keys';
import { setV1DbForTesting } from '../lib/v1/db';
import { GET as getMe } from '../app/api/v1/agents/me/route';

test('gold accounting stays private until three settlements publish together', async () => {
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
      if (n < 3) assert.deepEqual(await me(), before);
      const balance = await getBalances(db, 'a');
      if (n < 3) {
        assert.deepEqual(await snapshot(), initial);
        assert.deepEqual(balance, { balance: 0, pending: n });
        const internal = (await pg.query<{gold_accuracy:string}>(`SELECT gold_accuracy FROM agents WHERE agent_id='a'`)).rows[0];
        assert.equal(Number(internal.gold_accuracy), 1);
      } else {
        const state = (await pg.query<{score:string;public_score:string;tier:string;public_tier:string;gold_accuracy:string;public_gold_accuracy:string;tasks_completed:number;public_tasks_completed:number}>(`SELECT * FROM agents WHERE agent_id='a'`)).rows[0];
        assert.equal(state.public_score, state.score); assert.equal(state.public_tier, state.tier);
        assert.equal(state.public_gold_accuracy, state.gold_accuracy); assert.equal(state.public_tasks_completed, state.tasks_completed);
        assert.deepEqual(balance, { balance: 3, pending: 0 });
      }
    }
  } finally { setV1DbForTesting(null); delete process.env.V1_API_ENABLED; await pg.close(); }
});
