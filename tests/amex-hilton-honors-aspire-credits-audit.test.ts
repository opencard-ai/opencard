import test from 'node:test';
import assert from 'node:assert/strict';
import card from '../data/cards/amex-hilton-honors-aspire.json';
import { computePeriodKey, isCreditActive } from '../lib/credit-periods';
import { creditBalance } from '../lib/credit-balance';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as crypto from 'node:crypto';
import * as esbuild from 'esbuild';
import puppeteer from 'puppeteer';
import * as hilton from '../lib/hilton-anniversary';
import * as periods from '../lib/reminder-logic';
import * as cardAliases from '../lib/card-aliases';
import * as cronAuth from '../lib/cron-auth';

test('credit identities, terms and existing tracked usage remain stable', () => {
  assert.deepEqual(card.recurring_credits.map(c => c.credit_key), ["hilton-resort-credit", "flight-credit", "clear-plus-credit", "hilton-annual-free-night-reward"]);
  const expected = [{"credit_key": "clear-plus-credit", "name": "CLEAR Plus Credit", "amount": 219, "frequency": "annual", "category": "travel", "description": "Up to $219 in statement credits per calendar year for an auto-renewing CLEAR+ membership, excluding applicable taxes and fees.", "reset_type": "calendar_year", "source": "https://www.americanexpress.com/us/credit-cards/card/hilton-honors-aspire/", "last_verified": "2026-12-31"}];
  for (const snapshot of expected) {
    const credit = card.recurring_credits.find(c => c.credit_key === snapshot.credit_key)!;
    assert.ok(credit);
    assert.deepEqual(credit, snapshot);
    const date = new Date('2026-12-31T12:00:00Z');
    const period = computePeriodKey(credit.frequency, date)!;
    assert.ok(period);
    const uses = new Map([[`instance:${credit.credit_key}:${period}`, { used_amount: credit.amount }]]);
    assert.equal(creditBalance('instance', [credit], uses, f => computePeriodKey(f, date), date).remainingCents, 0);
    assert.equal(isCreditActive({ expires_at: '2026-12-31' }, date), true);
    assert.equal(isCreditActive({ expires_at: '2026-12-31' }, new Date('2027-01-01T00:00:00Z')), false);
    const next = new Date('2027-01-01T00:00:00Z');
    assert.notEqual(computePeriodKey(credit.frequency, next), period);
    assert.equal(creditBalance('instance', [credit], uses, f => computePeriodKey(f, next), next).remainingCents, credit.amount * 100);
  }
});

test('removed Aspire usage does not affect balances', async () => {
  const { normalizeCreditUses } = await import('../lib/credit-use-migration');
  const date = new Date('2026-12-31T12:00:00Z');
  const instance = 'aspire-instance';
  const staleKey = `${instance}:global-entry-tsa-precheck:CMY-2024`;
  const uses = normalizeCreditUses(new Map([[staleKey, { used_amount: 120, used_at: date.toISOString() }]]), [{ instance_id: instance, card_id: card.card_id }]);
  assert.ok(uses.has(staleKey));
  const period = (frequency: string) => computePeriodKey(frequency, date);
  assert.deepEqual(creditBalance(instance, card.recurring_credits, uses, period, date), creditBalance(instance, card.recurring_credits, new Map(), period, date));
});

test('My Cards renders Aspire without its removed stored usage', async () => {
  const bundle = await esbuild.build({
    stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client'; import Page from './app/[lang]/my-cards/page';
      class Boundary extends React.Component { state={failed:false}; static getDerivedStateFromError(){return {failed:true}} render(){return this.state.failed ? React.createElement('div',null,'RENDER ERROR') : this.props.children} }
      createRoot(document.getElementById('root')).render(React.createElement(Boundary,null,React.createElement(Page,{params:Promise.resolve({lang:'en'})})));`, resolveDir: process.cwd(), loader: 'jsx' },
    bundle: true, write: false, platform: 'browser', jsx: 'automatic', alias: { '@': process.cwd() },
    plugins: [{ name: 'next-link', setup(build) { build.onResolve({filter: /^next\/link$/}, () => ({path:'link',namespace:'stub'})); build.onLoad({filter: /.*/, namespace:'stub'}, () => ({contents:`import React from 'react'; export default function Link({href,children,...props}) { return React.createElement('a',{href,...props},children) }`,loader:'jsx',resolveDir:process.cwd()})); } }],
  });
  const browser = await puppeteer.launch({executablePath:[process.env.CHROME_PATH, puppeteer.executablePath(), '/opt/google/chrome/chrome', '/usr/bin/google-chrome'].find(p => p && fs.existsSync(p)), args:['--no-sandbox','--disable-setuid-sandbox']});
  try {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(String(error)));
    const instance = {instance_id:'aspire-instance', card_id:card.card_id, created_at:1, status:'active'};
    let usesRequested = false;
    await page.setRequestInterception(true);
    page.on('request', request => {
      const url = new URL(request.url());
      let body: unknown = {};
      if (url.pathname === '/') return void request.respond({status:200, contentType:'text/html', body:'<div id="root"></div>'});
      if (url.pathname === '/api/cards') body = [card];
      else if (url.pathname === '/api/my-cards') body = {email:'fixture@example.invalid',card_instances:[instance]};
      else if (url.pathname === '/api/my-cards/credit-uses') {
        usesRequested = true;
        body = {entries:[{card_id:'aspire-instance',credit_key:'global-entry-tsa-precheck',period_key:'CMY-2024',used_amount:120}, {card_id:'aspire-instance',credit_key:'clear-plus-credit',period_key:'2026',used_amount:219}]};
      } else if (url.pathname === '/api/my-cards/fna-uses') body = {entries:[]};
      void request.respond({status:200,contentType:'application/json',body:JSON.stringify(body)});
    });
    await page.goto('https://fixture.invalid/');
    await page.evaluate((row) => { localStorage.setItem('opencard_existing_cards',JSON.stringify([row])); localStorage.setItem('opencard_subscribed_email','fixture@example.invalid'); }, instance);
    await page.addScriptTag({content:bundle.outputFiles[0].text});
    await page.waitForFunction(() => document.body.innerText.includes('CLEAR Plus Credit'));
    await page.waitForFunction(() => Array.from(document.querySelectorAll('button')).some(b => b.getAttribute('title')?.includes('used')));
    assert.equal(usesRequested,true,'stored usage must be fetched');
    const rendered = await page.evaluate(() => document.body.innerText);
    assert.doesNotMatch(rendered,/Global Entry|TSA PreCheck/i,'removed usage must not appear in My Cards');
    assert.doesNotMatch(rendered,/RENDER ERROR/);
    assert.deepEqual(errors,[]);
  } finally { await browser.close(); }
});

test('reminder cron emails remaining Aspire credits without the removed credit', async () => {
  const instance = 'aspire-instance';
  const date = new Date('2028-01-01T12:00:00Z');
  assert.equal(periods.bucketCredit({frequency:'every_4_years',cardOpenDate:'2024-01-01T00:00:00Z'},date),'thisMonth');
  const user = {created_at:1,status:'confirmed',marketing_optin:true,email_for_send:Buffer.from('fixture@example.invalid'.split('').reverse().join('')).toString('base64'),cards:[card.card_id],card_instances:[{instance_id:instance,card_id:card.card_id}]};
  const values = new Map<string,unknown>([['opencard:user:fixture:open_dates',{[instance]:{year:2024,month:1,day:1}}], ['opencard:user:fixture:credit_uses',{[`${instance}:global-entry-tsa-precheck:CMY-2024`]:{used_amount:120}}]]);
  const emails: {html:string}[] = [];
  class Redis {
    async smembers(){return ['fixture']}
    async hgetall(){return user}
    async get(key:string){return values.get(key)}
    async set(key:string,value:unknown,options?:{nx?:boolean}){if(options?.nx && values.has(key))return null;values.set(key,value);return 'OK'}
  }
  class FixedDate extends Date {constructor(value?:string|number){super(value ?? '2028-01-01T12:00:00Z')}}
  const modules:Record<string,unknown> = {'@/lib/my-cards-unsubscribe':{unsubscribeSignature:()=> 'fixture-signature'},'next/server':{NextResponse:{json:(body:unknown)=>body}},'@upstash/redis':{Redis}, '../../../../lib/reminder-logic':periods,'@/lib/hilton-anniversary':hilton,'@/lib/card-aliases':cardAliases,'@/lib/cron-auth':cronAuth,'@/lib/email':{sendEmail:async (email:{html:string})=>{emails.push(email);return {ok:true}}},'node:crypto':crypto};
  const source = fs.readFileSync('app/api/cron/reminders/route.ts','utf8');
  const compiled = ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
  const route = await vm.runInNewContext(`(async()=>{${compiled};return exports;})()`,{exports:{},require:(name:string)=>{assert(name in modules,name);return modules[name]},process:{env:{CRON_SECRET:'test-only',NEXT_PUBLIC_BASE_URL:'https://fixture.invalid'}},Buffer,Date:FixedDate,setTimeout:(fn:()=>void)=>fn(),console:{error:()=>{},warn:()=>{}},fetch:async()=>({ok:true,json:async()=>[card]})});
  const result = await route.GET({headers:{get:()=> 'Bearer test-only'}});
  assert.equal(result.sent,1);
  assert.equal(emails.length,1);
  assert.match(emails[0].html,/CLEAR Plus Credit/);
  assert.doesNotMatch(emails[0].html,/Global Entry|TSA PreCheck/i,'removed credit must not appear in reminder email');
});
