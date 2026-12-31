import assert from 'node:assert/strict';
import { assessCandidate, expiryReport, emptyLedger, normalizeDate, updateLedger, isClosedToNewApplicants, DEFAULT_OFFICIAL_DOMAINS, type Candidate, type Confirmation } from './gate';
import { applyPlanToCard, confirmationsFor, planApply, sanityCheck, schemaCheck } from './apply-core';
import { autoExpiringEntries, buildCandidate, currentBonusVisible, extractValues, fetchContentFailure, htmlToText, isErrorPage, renderPollFinished, shouldRender, reviewSignals, reviewedSignalText, stableContentHash, samePage, stripQuery, type WatchEntry } from './collect';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { commitMessage, expectedLiveStrings, pageText, parseVercelState, publish, type PublishConfig, type PublishDeps } from './publish-core';
import { buildDigest, laEndOfDay } from './digest-core';
import { ackMatches, allFetchesFailed, buildDailySummary, holdObservations, holdKey, isMonday, newFetchFailures, newHolds } from './daily-core';
import { upsertLedger, heldHistoryEvent, appendHistory, readHistory } from './state';

const runAt = Date.parse('2026-09-30T06:00:00Z');
const today = '2026-09-29';
const opts = { today, runAt };
const MS = 'https://www.morganstanley.com/what-we-do/wealth-management/cashplus';
const AMEX = 'https://apply.americanexpress.com/amex-morgan-stanley-credit-cards/?page_url=38';
const conf = (url: string, n: number, values: Record<string, unknown>, extra: Partial<Confirmation> = {}): Confirmation =>
  ({ url, fetch_id: `${url}#${n}`, checked_at: '2026-09-30T05:50:00Z', ok: true, official_domain: true, values, ...extra });

// ---------- collect: extraction + candidate building
const src = { url: AMEX, patterns: [{ regex: 'Earn ([\\d,]+) Membership Rewards\\S* Points after you spend \\$([\\d,]+) on purchases on your new Card in your first (\\d+) months', groups: { 'welcome_offer.bonus_points': 1, 'welcome_offer.spending_requirement': 2, 'welcome_offer.time_period_months': 3 } }] };
assert.deepEqual(extractValues('x Earn 80,000 Membership Rewards® Points after you spend $12,000 on purchases on your new Card in your first 6 months. y', src).values, { 'welcome_offer.bonus_points': 80000, 'welcome_offer.spending_requirement': 12000, 'welcome_offer.time_period_months': 6 });
assert.deepEqual(extractValues('Earn 80,000 Membership Rewards® Points after you spend $12,000 on purchases on your new Card in your first 6 months. Earn 150,000 Membership Rewards® Points after you spend $12,000 on purchases on your new Card in your first 6 months.', src).ambiguous, ['welcome_offer.bonus_points']);
const built = buildCandidate({ card_id: 'x', sources: [] }, [conf(MS, 1, { 'welcome_offer.bonus_points': 80000 }), conf(AMEX, 1, { 'welcome_offer.bonus_points': 80000, 'welcome_offer.spending_requirement': 12000 }), { ...conf(AMEX, 2, {}), ok: false }], '2026-09-30T05:50:00Z');
assert.deepEqual(built.fields, { 'welcome_offer.bonus_points': 80000, 'welcome_offer.spending_requirement': 12000 });
assert.equal(built.evidence.conflicts, false);
assert.equal(buildCandidate({ card_id: 'x', sources: [] }, [conf(MS, 1, { 'welcome_offer.bonus_points': 80000 }), conf(AMEX, 1, { 'welcome_offer.bonus_points': 90000 })], 'now').evidence.conflicts, true);

// A detect-only offer must reopen if its reviewed amount or nearby terms change.
{
  const source = { url: AMEX, patterns: [], review_signals: [{ regex: 'as high as\\s*[\\d,]+\\s*Bonus Miles', reason: 'variable' }] };
  const hash = (text: string) => stableContentHash({}, [], reviewSignals(text, source, {}), reviewedSignalText(text, source));
  assert.equal(hash('AS HIGH AS 90,000 Bonus Miles after spending $6,000'), hash('as high as 90,000 Bonus Miles after spending $6,000'));
  assert.notEqual(hash('AS HIGH AS 90,000 Bonus Miles after spending $6,000'), hash('AS HIGH AS 100,000 Bonus Miles after spending $6,000'));
  assert.notEqual(hash('AS HIGH AS 90,000 Bonus Miles after spending $6,000'), hash('AS HIGH AS 90,000 Bonus Miles after spending $7,000'));
}

// ---------- guards
const two = [conf(MS, 1, { 'welcome_offer.bonus_points': 80000 }), conf(MS, 2, { 'welcome_offer.bonus_points': 80000 })];
assert.equal(confirmationsFor(two, 'welcome_offer.bonus_points', 80000, opts).independent, 2);
assert.equal(confirmationsFor([two[0], { ...two[0] }], 'welcome_offer.bonus_points', 80000, opts).independent, 1); // same fetch twice is not independent
assert.equal(confirmationsFor([two[0], conf('https://www.doctorofcredit.com/x', 3, { 'welcome_offer.bonus_points': 80000 })], 'welcome_offer.bonus_points', 80000, opts).independent, 1); // blog not counted
assert.equal(confirmationsFor([two[0], conf(MS, 2, { 'welcome_offer.bonus_points': 80000 }, { checked_at: '2026-09-27T00:00:00Z' })], 'welcome_offer.bonus_points', 80000, opts).independent, 1); // stale fetch not counted
assert.equal(confirmationsFor([two[0], conf(MS, 2, { 'welcome_offer.bonus_points': 80000 }, { ok: false })], 'welcome_offer.bonus_points', 80000, opts).independent, 1); // failed fetch not counted
assert.deepEqual(sanityCheck('welcome_offer.bonus_points', 50000, 200000, today), ['bonus_jump_over_3x']);
assert.deepEqual(sanityCheck('welcome_offer.bonus_points', 150000, 40000, today), ['bonus_jump_over_3x']);
assert.deepEqual(sanityCheck('welcome_offer.bonus_points', 50000, 200000, today, true), []);
assert.deepEqual(sanityCheck('welcome_offer.bonus_points', 150000, 80000, today), []);
assert.ok(sanityCheck('annual_fee', 0, 5000, today).includes('annual_fee_out_of_range'));
assert.ok(sanityCheck('welcome_offer.spending_requirement', 4000, 0, today).includes('spend_out_of_range'));
assert.deepEqual(sanityCheck('welcome_offer.expiry', '2026-09-30', '2026-09-01', today), ['expiry_in_past']);
assert.deepEqual(sanityCheck('welcome_offer.expiry', null, '2027-01-13', today), []);
assert.deepEqual(sanityCheck('welcome_offer.expiry', '2026-09-30', null, today), ['clearing_expiry_only_via_expiry_path']);
assert.deepEqual(sanityCheck('welcome_offer.time_period_months', 3, 30, today), ['time_period_out_of_range']);

// ---------- stored variable welcome offers: numeric extraction describes a maximum, never a fixed bonus
{
  const bonus = 'welcome_offer.bonus_points';
  const spend = 'welcome_offer.spending_requirement';
  const months = 'welcome_offer.time_period_months';
  const url = 'https://www.americanexpress.com/us/credit-cards/';
  const variableCards = [
    ['amex-gold', 100000], ['amex-platinum', 175000], ['amex-biz-gold', 200000],
  ] as const;
  const makeCard = (id: string, max: unknown): any => ({ card_id: id, name: id, annual_fee: 325,
    welcome_offer: { bonus_points: 0, bonus_value: 'Varies', bonus_points_max: max,
      offer_status: 'as_high_as_ymmv', spending_requirement: 8000, time_period_months: 6 } });
  const makeCandidate = (id: string, values: Record<string, unknown>) => buildCandidate({ card_id: id, sources: [] },
    [conf(url, 1, values), conf(url, 2, values)], '2026-09-30T05:50:00Z');
  for (const [id, max] of variableCards) {
    const card = makeCard(id, max);
    const candidate = makeCandidate(id, { [bonus]: max.toLocaleString('en-US'), [spend]: 8000, [months]: 6 });
    const result = assessCandidate(candidate, card, false, runAt);
    assert.equal(result.status, 'unchanged', id);
    assert.deepEqual(result.changes, [], id);
    const plan = planApply({ results: [result] }, new Map([[id, card]]), opts);
    assert.deepEqual([plan.applied, plan.held, plan.expiry_review], [[], [], []], id);
    // A fee delta still takes the ordinary apply path while the maximum is known.
    const feeResult = assessCandidate(makeCandidate(id, { [bonus]: max, annual_fee: 350 }), card, false, runAt);
    const feePlan = planApply({ results: [feeResult] }, new Map([[id, card]]), opts);
    assert.deepEqual(feePlan.applied[0].changes.map(c => c.field), ['annual_fee']);
    assert.deepEqual([feePlan.held, feePlan.expiry_review], [[], []]);
  }
  // Protect any stored variable card, including legacy Varies+max without the status.
  for (const max of [100000, '100,000', undefined, null, 0, -1, 'unknown', Infinity]) {
    for (const status of ['as_high_as_ymmv', 'public']) {
      if (status === 'public' && max == null) continue;
      const card = makeCard('variable-card', max);
      card.welcome_offer.offer_status = status;
      card.welcome_offer.bonus_value = '  vArIeS  ';
      const candidate = makeCandidate(card.card_id, { [bonus]: 120000, [spend]: 10000, [months]: 3, annual_fee: 350 });
      const result = assessCandidate(candidate, card, false, runAt);
      const plan = planApply({ results: [result] }, new Map([[card.card_id, card]]), opts);
      assert.deepEqual(plan.applied[0].changes.map(c => c.field), ['annual_fee']);
      assert.deepEqual(plan.expiry_review, [{ card_id: card.card_id, field: 'welcome_offer.bonus_points_max', value: 120000,
        old_value: max === 100000 || max === '100,000' ? 100000 : null,
        reasons: ['welcome_offer_detect_only_manual_review', 'variable_as_high_as_offer'] }]);
      assert.deepEqual(plan.held.map(h => h.field).sort(), [spend, months].sort());
      assert.ok(plan.held.every(h => h.reasons.includes('bonus_change_held_terms_not_applied_alone')));
    }
  }
  // Status alone is sufficient; legacy Varies+max also recognizes a known maximum.
  for (const offer of [
    { bonus_points: 0, offer_status: 'as_high_as_ymmv', bonus_points_max: 100000 },
    { bonus_points: 0, bonus_value: ' Varies ', bonus_points_max: '100k' },
  ]) {
    const card = { card_id: 'another-variable-card', welcome_offer: offer };
    const candidate = makeCandidate(card.card_id, { [bonus]: 100000 });
    const result = assessCandidate(candidate, card, false, runAt);
    assert.equal(result.status, 'unchanged');
    const plan = planApply({ results: [result] }, new Map([[card.card_id, card]]), opts);
    assert.deepEqual([plan.applied, plan.held, plan.expiry_review], [[], [], []]);
  }
  const card = makeCard('amex-gold', 100000);
  const changed = assessCandidate(makeCandidate(card.card_id, { [bonus]: 120000 }), card, false, runAt);
  assert.equal(changed.status, 'review_delta');
  const changedPlan = planApply({ results: [changed] }, new Map([[card.card_id, card]]), opts);
  assert.deepEqual(changedPlan.applied, []);
  assert.equal(changedPlan.expiry_review[0].value, 120000);
  assert.equal(changedPlan.expiry_review[0].old_value, 100000);
  const formattedResult = { ...changed, changes: changed.changes.map(c => ({ ...c, new_value: '120,000' })) };
  assert.deepEqual(planApply({ results: [formattedResult] }, new Map([[card.card_id, card]]), opts).expiry_review, changedPlan.expiry_review);
  // Applying a report assessed before the card became variable must also be safe.
  const fixedCard = { ...card, welcome_offer: { bonus_points: 0 } };
  const fixedResult = assessCandidate(makeCandidate(card.card_id, { [bonus]: 100000 }), fixedCard, false, runAt);
  assert.equal(fixedResult.changes[0].old_value, 0);
  assert.deepEqual(planApply({ results: [fixedResult] }, new Map([[card.card_id, card]]), opts).applied, []);
  const heldPlan = planApply({ results: [fixedResult] }, new Map([[card.card_id, fixedCard]]), opts, new Set([card.card_id]));
  assert.equal(heldPlan.held[0].old_value, 0);
  const wouldApply = planApply({ results: [fixedResult] }, new Map([[card.card_id, fixedCard]]), opts);
  assert.equal(wouldApply.applied[0].changes[0].old_value, 0);
  const change = wouldApply.applied[0].changes[0];
  const noPublishHold = { card_id: card.card_id, field: change.field, old_value: change.old_value, value: change.new_value, reasons: ['no_publish_mode'] };
  const dir = mkdtempSync(path.join(tmpdir(), 'offer-watch-held-'));
  try {
    const history = path.join(dir, 'history.jsonl');
    appendHistory([heldHistoryEvent(heldPlan.held[0], today), heldHistoryEvent(noPublishHold, today)], history);
    assert.deepEqual(readHistory(history).map(e => e.changes?.[0].old_value), [0, 0]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

// A slow Amex shell must not become a failed fetch at the old five-second cutoff.
{
  const source = { url: 'https://example.com', patterns: [{ regex: 'offer (\\d+)', groups: { 'welcome_offer.bonus_points': 1 } }] };
  assert.equal(fetchContentFailure('Access Denied', source, {}, []), 'blocked_page');
  assert.equal(fetchContentFailure('Loading', source, {}, []), 'empty_page');
  assert.equal(fetchContentFailure('Ordinary page '.repeat(100), source, {}, []), 'parse_failed');
  assert.equal(fetchContentFailure('Ordinary page '.repeat(100), source, { 'welcome_offer.bonus_points': 100 }, []), undefined);
  const patterns = [/AS HIGH AS 175,000/, /after you spend \$12,000/];
  assert.equal(renderPollFinished('Loading', patterns, 6000, 25000), false);
  assert.equal(renderPollFinished('', patterns, 24000, 25000), false);
  assert.equal(renderPollFinished('AS HIGH AS 175,000', patterns, 12000, 25000), false);
  const offer = 'AS HIGH AS 175,000 Membership Rewards points after you spend $12,000';
  assert.equal(renderPollFinished(offer, patterns, 15000, 25000), true);
  assert.equal(renderPollFinished('Loading', patterns, 25000, 25000), true);
  assert.equal(isErrorPage('Loading'), true); // Exhausted short shells still fail final validation.
  assert.equal(renderPollFinished('Access Denied', patterns, 4000, 25000), false);
  assert.equal(renderPollFinished('Access Denied', patterns, 6000, 25000), true);
  assert.equal(renderPollFinished('Loading', [], 6000, 8000), false);
  assert.equal(renderPollFinished('Loading', [], 8000, 8000), true);
}

// ---------- planApply end to end on a Morgan-Stanley-like card
const msCard = { card_id: 'amex-morgan-stanley-platinum', name: 'Amex Morgan Stanley Platinum', annual_fee: 895, welcome_offer: { bonus_points: 150000, spending_requirement: 12000, time_period_months: 6, description: 'old', point_program: 'Amex Membership Rewards', estimated_value: 2550, is_elevated: true, elevated_until: '2026-07-08' }, sources: [] };
const cards = new Map<string, any>([[msCard.card_id, msCard]]);
const fetches = [conf(MS, 1, { 'welcome_offer.bonus_points': 80000 }), conf(MS, 2, { 'welcome_offer.bonus_points': 80000 }),
  conf(AMEX, 1, { 'welcome_offer.bonus_points': 80000, 'welcome_offer.spending_requirement': 12000, 'welcome_offer.time_period_months': 6, annual_fee: 895 }),
  conf(AMEX, 2, { 'welcome_offer.bonus_points': 80000, 'welcome_offer.spending_requirement': 12000, 'welcome_offer.time_period_months': 6, annual_fee: 895 })];
const candidate: Candidate = buildCandidate({ card_id: msCard.card_id, sources: [] }, fetches, '2026-09-30T05:50:00Z');
const report = (cand: Candidate, card: any = msCard) => ({ results: [assessCandidate(cand, card, false, runAt)], expiry: expiryReport([card], today) });
const plan = planApply(report(candidate), cards, opts);
assert.equal(plan.applied.length, 1);
assert.deepEqual(plan.applied[0].changes.map(c => [c.field, c.old_value, c.new_value]), [
  ['welcome_offer.bonus_points', 150000, 80000], ['welcome_offer.is_elevated', true, false], ['welcome_offer.expiry', '2026-07-08', null], ['welcome_offer.offer_status', null, 'public']]);
assert.deepEqual(plan.applied[0].kinds, ['offer_update', 'expiry_revert']);
assert.deepEqual(plan.applied[0].sources.sort(), [AMEX, MS].sort());
const after = applyPlanToCard(msCard, plan.applied[0], today);
assert.equal(after.welcome_offer.bonus_points, 80000); assert.equal(after.welcome_offer.is_elevated, false); assert.equal(after.welcome_offer.offer_status, 'public');
assert.equal('elevated_until' in after.welcome_offer, false); assert.equal(after.welcome_offer.estimated_value, 1360);
assert.equal(after.welcome_offer.description, 'Earn 80,000 Amex Membership Rewards bonus points after spending $12,000 on purchases in the first 6 months.');
assert.equal(after.last_verified, today); assert.equal(after.sources.length, 2); assert.deepEqual(schemaCheck(after), []);
assert.equal(msCard.welcome_offer.bonus_points, 150000); // pure

// only one official fetch -> held, and expiry revert still happens (old offer gone) but as expired_review_required
const oneFetch = buildCandidate({ card_id: msCard.card_id, sources: [] }, [fetches[0], { ...fetches[1], ok: false, values: {} }], '2026-09-30T05:50:00Z');
const planOne = planApply(report(oneFetch), cards, opts);
assert.ok(planOne.held.some(h => h.field === 'welcome_offer.bonus_points' && h.reasons.includes('needs_two_independent_official_fetches')));
assert.deepEqual(planOne.applied[0].changes.map(c => [c.field, c.new_value]), [['welcome_offer.is_elevated', false], ['welcome_offer.offer_status', 'expired_review_required']]);
assert.ok(planOne.expiry_review.some(h => h.reasons.includes('expired_no_confirmed_replacement_offer')));
// official pages unreachable -> no change at all, marked for review
const down = buildCandidate({ card_id: msCard.card_id, sources: [] }, fetches.map(f => ({ ...f, ok: false, values: {} })), '2026-09-30T05:50:00Z');
const planDown = planApply(report(down), cards, opts);
assert.equal(planDown.applied.length, 0); assert.deepEqual(planDown.expiry_review.map(h => h.reasons[0]), ['official_page_fetch_failed']);
// old elevated offer still shown officially -> no change
const still = buildCandidate({ card_id: msCard.card_id, sources: [] }, fetches.map(f => ({ ...f, values: { 'welcome_offer.bonus_points': 150000 } })), '2026-09-30T05:50:00Z');
const planStill = planApply(report(still), cards, opts);
assert.equal(planStill.applied.length, 0); assert.deepEqual(planStill.expiry_review.map(h => h.reasons[0]), ['expired_offer_still_shown_on_official_page']);
// expired card not in the watchlist -> review only
assert.deepEqual(planApply({ results: [], expiry: expiryReport([msCard], today) }, cards, opts).expiry_review.map(h => h.reasons[0]), ['expired_not_in_watchlist_no_official_fetch']);
// uncommitted local edits on the card -> hold
assert.ok(planApply(report(candidate), cards, opts, new Set([msCard.card_id])).held.every(h => h.reasons.includes('card_file_has_uncommitted_changes')));
// 3x jump held even with two fetches
const jump = buildCandidate({ card_id: msCard.card_id, sources: [] }, fetches.map(f => ({ ...f, values: { ...f.values, 'welcome_offer.bonus_points': 500000 } })), '2026-09-30T05:50:00Z');
assert.ok(planApply(report(jump), cards, opts).held.some(h => h.reasons.includes('bonus_jump_over_3x')));
// held bonus -> its spend/window change is held too, never applied alone (Blue Business Plus case)
const jumpSpend = buildCandidate({ card_id: msCard.card_id, sources: [] }, fetches.map(f => ({ ...f, values: { ...f.values, 'welcome_offer.bonus_points': 500000, 'welcome_offer.spending_requirement': 25000 } })), '2026-09-30T05:50:00Z');
const planJS = planApply(report(jumpSpend), cards, opts);
assert.ok(!planJS.applied.some(p => p.changes.some(c => c.field === 'welcome_offer.spending_requirement' || c.field === 'welcome_offer.bonus_points')));
assert.ok(planJS.held.some(h => h.field === 'welcome_offer.spending_requirement' && h.reasons.includes('bonus_change_held_terms_not_applied_alone')));
// bonus applies -> spend applies with it
const okSpend = buildCandidate({ card_id: msCard.card_id, sources: [] }, fetches.map(f => ({ ...f, values: { ...f.values, 'welcome_offer.spending_requirement': 15000 } })), '2026-09-30T05:50:00Z');
assert.ok(planApply(report(okSpend), cards, opts).applied.some(p => p.changes.some(c => c.field === 'welcome_offer.spending_requirement')));
// non-official primary evidence (needs_verification) is held, never applied
const blog: Candidate = { ...candidate, evidence: { ...candidate.evidence, url: 'https://www.doctorofcredit.com/x' } };
const planBlog = planApply({ results: [assessCandidate(blog, msCard, false, runAt)] }, cards, opts);
assert.equal(planBlog.applied.length, 0); assert.ok(planBlog.held[0].reasons.includes('official_claim_from_non_allowlisted_domain'));
// official pages disagree -> held
const mixed = { ...candidate, fields: { 'welcome_offer.bonus_points': 80000 }, evidence: { ...candidate.evidence, confirmations: [...fetches, conf(AMEX, 3, { 'welcome_offer.bonus_points': 90000 })] } };
assert.ok(planApply({ results: [assessCandidate(mixed, msCard, false, runAt)] }, cards, opts).held.some(h => h.reasons.includes('official_fetches_disagree')));

// ---------- Step 4: extractor helpers, hold-only entries, auto-added expiring cards, parsed-offer expiry guard
const bilt = { url: 'https://www.bilt.com/card', patterns: [{ regex: 'Sign-up bonus\\s*(?:\\d )?([\\d,]+) points and Gold Status\\s*After you spend \\$([\\d,]+) on purchases \\(excluding rent or mortgage\\) in your first (\\d+) days', groups: { 'welcome_offer.bonus_points': 1, 'welcome_offer.spending_requirement': 2, 'welcome_offer.time_period_months': 3 }, transforms: { 'welcome_offer.time_period_months': 'days_to_months' as const } }] };
assert.deepEqual(extractValues('Sign-up bonus 1 50,000 points and Gold Status After you spend $4,000 on purchases (excluding rent or mortgage) in your first 90 days.', bilt).values, { 'welcome_offer.bonus_points': 50000, 'welcome_offer.spending_requirement': 4000, 'welcome_offer.time_period_months': 3 });
assert.deepEqual(extractValues('Sign-up bonus 50,000 points and Gold Status After you spend $4,000 on purchases (excluding rent or mortgage) in your first 90 days.', bilt).values['welcome_offer.bonus_points'], 50000); // no footnote digit
assert.deepEqual(extractValues('Sign-up bonus 1 50,000 points and Gold Status After you spend $4,000 on purchases (excluding rent or mortgage) in your first 45 days.', bilt).ambiguous, ['welcome_offer.time_period_months']); // 45 days is not whole months
assert.deepEqual(extractValues('Earn 125k Bonus Points after $5k', { url: 'x', patterns: [{ regex: 'Earn (\\d+k) Bonus Points after \\$(\\d+k)', groups: { 'welcome_offer.bonus_points': 1, 'welcome_offer.spending_requirement': 2 } }] }).values, { 'welcome_offer.bonus_points': 125000, 'welcome_offer.spending_requirement': 5000 });
assert.equal(normalizeDate('November 4, 2026'), '2026-11-04'); assert.equal(normalizeDate('9/30/2026'), '2026-09-30'); assert.equal(normalizeDate('1/13/27'), '2027-01-13');
assert.equal(htmlToText('<p>Delta SkyMiles &#174; Reserve&#x27;s Card\u200b</p><b>$650</b>&nbsp;&curren;'), " Delta SkyMiles ® Reserve's Card $650 ¤");
assert.ok(samePage('https://www.bilt.com/card', 'https://www.bilt.com/card/')); assert.ok(samePage(AMEX, 'https://apply.americanexpress.com/amex-morgan-stanley-credit-cards/?page_url=99'));
assert.ok(!samePage('https://www.usbank.com/credit-cards/altitude-reserve-visa-infinite-credit-card.html', 'https://www.usbank.com/credit-cards.html'));
assert.equal(currentBonusVisible('Earn 150,000 Membership Rewards points', msCard), true); assert.equal(currentBonusVisible('Earn 150K Bonus Points', msCard), true);
assert.equal(currentBonusVisible('Earn 1,150,000 points or 150,0001', msCard), false); assert.equal(currentBonusVisible('Earn 80,000 points', msCard), false);
assert.equal(currentBonusVisible('Earn a $1,000 cash bonus', { welcome_offer: { cash_bonus: 1000 } }), true); assert.equal(currentBonusVisible('x', { welcome_offer: {} }), undefined);
assert.ok(isErrorPage('Loading Error Sorry, we are unable to load this page at this time. Please try again later.' + ' nav'.repeat(200))); assert.ok(!isErrorPage('Welcome Offer '.repeat(100)));

// auto-add: expiring/expired cards not on the watchlist, with an official URL in sources -> hold-only entries
const expCards = [
  { card_id: 'soon', welcome_offer: { bonus_points: 60000, is_elevated: true, expires: '2026-10-10' }, sources: [{ url: 'https://www.doctorofcredit.com/x' }, { url: 'https://www.chase.com/soon' }] },
  { card_id: 'past', welcome_offer: { bonus_points: 60000, offer_status: 'public_limited_time', expires: '2026-09-01' }, sources: ['https://www.citi.com/past'], application_url: 'https://www.citi.com/apply' },
  { card_id: 'handled', welcome_offer: { bonus_points: 60000, offer_status: 'expired_review_required', is_elevated: false, expires: '2026-09-01' }, sources: ['https://www.citi.com/h'] },
  { card_id: 'far', welcome_offer: { bonus_points: 60000, is_elevated: true, expires: '2026-11-04' }, sources: ['https://www.delta.com/far'] },
  { card_id: 'blog-only', welcome_offer: { bonus_points: 60000, is_elevated: true, expires: '2026-10-05' }, sources: ['https://www.uscreditcardguide.com/x', 'http://www.chase.com/insecure'] },
  { card_id: 'watched', welcome_offer: { bonus_points: 60000, is_elevated: true, expires: '2026-10-05' }, sources: ['https://www.chase.com/w'] },
];
const auto = autoExpiringEntries([{ card_id: 'watched', sources: [] }], expCards, '2026-09-30', DEFAULT_OFFICIAL_DOMAINS);
assert.deepEqual(auto.map(e => e.card_id).sort(), ['past', 'soon']);
assert.ok(auto.every(e => e.hold_only && e.auto_added && e.sources.every(src => src.patterns.length === 0)));
assert.deepEqual(auto.find(e => e.card_id === 'soon')!.sources.map(src => src.url), ['https://www.chase.com/soon']);
assert.deepEqual(auto.find(e => e.card_id === 'past')!.sources.map(src => src.url), ['https://www.citi.com/past', 'https://www.citi.com/apply']);

// hold-only entry: a two-fetch-confirmed change is still held, never applied
const holdCand = buildCandidate({ card_id: msCard.card_id, hold_only: true, hold_reason: 'page_not_reliable', sources: [] }, fetches, '2026-09-30T05:50:00Z');
const planHold = planApply(report(holdCand), cards, opts);
assert.equal(planHold.applied.length, 0);
assert.ok(planHold.held.length && planHold.held.every(h => h.reasons[0] === 'hold_only_watch_entry' && h.reasons.includes('page_not_reliable')));
assert.deepEqual(planHold.expiry_review.map(h => h.reasons[0]), ['hold_only_watch_entry']);
// hold-only with failed fetches (e.g. product page redirected) -> one held item carrying the fetch error
const usb = { card_id: 'usb', name: 'USB', annual_fee: 400, welcome_offer: { bonus_points: 60000 } };
const usbCand = buildCandidate({ card_id: 'usb', hold_only: true, hold_reason: 'redirects', sources: [] }, [{ ...conf('https://www.usbank.com/ar.html', 1, {}), ok: false, error: 'redirected_to_other_page: https://www.usbank.com/credit-cards.html' }], '2026-09-30T05:50:00Z');
const planUsb = planApply({ results: [assessCandidate(usbCand, usb, false, runAt)] }, new Map([['usb', usb]]), opts);
assert.equal(planUsb.applied.length, 0); assert.ok(planUsb.held[0].reasons.some(r => r.startsWith('official_fetch_failed: redirected_to_other_page')));
// expiry guard: page fetched OK but the extractor read nothing -> review, never "offer gone"
const blank = buildCandidate({ card_id: msCard.card_id, sources: [] }, fetches.map(f => ({ ...f, values: {} })), '2026-09-30T05:50:00Z');
assert.deepEqual(planApply(report(blank), cards, opts).expiry_review.map(h => h.reasons[0]), ['official_page_offer_not_parsed']);
assert.equal(planApply(report(blank), cards, opts).applied.length, 0);
const blankVisible = buildCandidate({ card_id: msCard.card_id, sources: [] }, fetches.map(f => ({ ...f, values: {}, observed: { current_bonus_visible: true } })), '2026-09-30T05:50:00Z');
assert.deepEqual(planApply(report(blankVisible), cards, opts).expiry_review.map(h => h.reasons[0]), ['expired_offer_still_shown_on_official_page']);
// Marriott-style offer ending TODAY: not expired yet -> untouched today; reverted the day after once a new offer is confirmed
const mar = { card_id: 'amex-marriott-bevy', name: 'Bevy', annual_fee: 250, welcome_offer: { bonus_points: 125000, spending_requirement: 5000, time_period_months: 6, statement_credit: 150, point_program: 'Marriott Bonvoy', estimated_value: 950, offer_status: 'public_limited_time', is_elevated: true, expires: '2026-09-30', expires_at: '2026-09-30', elevated_until: '2026-09-30' } };
const marCards = new Map<string, any>([[mar.card_id, mar]]);
const MAR = 'https://www.marriott.com/credit-cards.mi';
const marSame = buildCandidate({ card_id: mar.card_id, sources: [] }, [conf(MAR, 1, { 'welcome_offer.bonus_points': 125000, 'welcome_offer.expiry': '2026-09-30' }), conf(MAR, 2, { 'welcome_offer.bonus_points': 125000, 'welcome_offer.expiry': '2026-09-30' })], '2026-09-30T14:00:00Z');
const todayOpts = { today: '2026-09-30', runAt: Date.parse('2026-09-30T14:05:00Z') };
const planToday = planApply({ results: [assessCandidate(marSame, mar, false, todayOpts.runAt)], expiry: expiryReport([mar], '2026-09-30') }, marCards, todayOpts);
assert.equal(expiryReport([mar], '2026-09-30').expired.length, 0); assert.equal(planToday.applied.length, 0); assert.equal(planToday.expiry_review.length, 0); assert.equal(planToday.held.length, 0);
const tomorrowOpts = { today: '2026-10-01', runAt: Date.parse('2026-10-01T14:05:00Z') };
const marNew = buildCandidate({ card_id: mar.card_id, sources: [] }, [conf(MAR, 1, { 'welcome_offer.bonus_points': 85000 }, { checked_at: '2026-10-01T14:00:00Z' }), conf(MAR, 2, { 'welcome_offer.bonus_points': 85000 }, { checked_at: '2026-10-01T14:00:01Z' })], '2026-10-01T14:00:00Z');
const planTomorrow = planApply({ results: [assessCandidate(marNew, mar, false, tomorrowOpts.runAt)], expiry: expiryReport([mar], '2026-10-01') }, marCards, tomorrowOpts);
assert.deepEqual(planTomorrow.applied[0].changes.map(c => [c.field, c.new_value]), [['welcome_offer.bonus_points', 85000], ['welcome_offer.is_elevated', false], ['welcome_offer.expiry', null], ['welcome_offer.offer_status', 'public']]);
const marAfter = applyPlanToCard(mar, planTomorrow.applied[0], '2026-10-01');
assert.ok(!('expires' in marAfter.welcome_offer) && !('expires_at' in marAfter.welcome_offer) && !('elevated_until' in marAfter.welcome_offer));
// airline programs are described in miles
const delta = { card_id: 'd', name: 'D', annual_fee: 150, welcome_offer: { bonus_points: 80000, statement_credit: 250, spending_requirement: 2000, time_period_months: 6, point_program: 'Delta SkyMiles', offer_status: 'public_limited_time', expires_at: '2026-11-04' } };
assert.equal(applyPlanToCard(delta, { card_id: 'd', kinds: ['offer_update'], changes: [{ field: 'welcome_offer.spending_requirement', old_value: 2000, new_value: 3000, fingerprint: 'f' }], sources: ['https://www.delta.com/x'], notes: [] }, today).welcome_offer.description,
  'Limited-time offer: Earn 80,000 Delta SkyMiles bonus miles after spending $3,000 on purchases in the first 6 months, plus a $250 statement credit. Offer ends 11/4/2026.');

// ---------- publish / rollback with mocked git + vercel + fetch
const cfg: PublishConfig = { branch: 'main', remote: 'origin', vercelProject: 'opencard', vercelScope: 'team', siteBase: 'https://opencardai.com', checks: [['npm', 'run', 'validate'], ['npm', 'run', 'build']], deployTimeoutMs: 60000, deployPollMs: 1000, liveTimeoutMs: 3000, livePollMs: 1000 };
const appliedCard = { card_id: msCard.card_id, file: 'data/cards/amex-morgan-stanley-platinum.json', changes: plan.applied[0].changes, sources: plan.applied[0].sources };
function mockDeps(o: { failCheck?: string; vercel?: string[]; livePage?: string; pushFails?: number } = {}) {
  const calls: string[][] = []; let clock = 0; let sha = 0; let pushFails = o.pushFails ?? 0; const vercel = [...(o.vercel ?? ['● Ready'])];
  const deps: PublishDeps = {
    run(cmd, args) {
      calls.push([cmd, ...args]);
      const ok = (stdout = '') => ({ code: 0, stdout, stderr: '' });
      if (cmd === 'git' && args[0] === 'rev-parse' && args[1] === '--abbrev-ref') return ok('main\n');
      if (cmd === 'git' && args[0] === 'status') return ok(` M ${appliedCard.file}\n`);
      if (cmd === 'git' && args[0] === 'rev-parse') return ok(`sha${sha}\n`);
      if (cmd === 'git' && (args[0] === 'commit' || args[0] === 'revert')) { sha++; return ok(); }
      if (cmd === 'git' && args[0] === 'push') return pushFails-- > 0 ? { code: 1, stdout: '', stderr: 'rejected' } : ok();
      if (cmd === 'git' && args[0] === 'rev-list') return ok(Array.from({ length: sha }, (_, i) => `sha${i + 1}`).join('\n'));
      if (cmd === 'vercel') return ok(`https://opencard-x.vercel.app ${vercel.length > 1 ? vercel.shift() : vercel[0]}`);
      if (o.failCheck && [cmd, ...args].join(' ') === o.failCheck) return { code: 1, stdout: '', stderr: 'boom' };
      return ok();
    },
    fetchText: async () => ({ status: 200, text: o.livePage ?? '<div>Welcome Offer</div><div>80,000<!-- --> pts</div> Spend $<!-- -->12,000 within <!-- -->6<!-- --> months <p>$895 Annual Fee</p>' }),
    readCard: () => after,
    sleep: async ms => { clock += ms; },
    now: () => new Date(runAt + clock),
    log: () => {},
  };
  return { deps, calls };
}
const noForce = (calls: string[][]) => assert.ok(!calls.some(c => c.join(' ').includes('--force') || c.join(' ').includes(' -f ') || c.some(a => a.startsWith('+'))));
(async () => {
  // success: one commit per card, pushed, deploy Ready, live verified, ledger published
  let m = mockDeps({ vercel: ['● Building', '● Ready'] });
  let res = await publish([appliedCard], cfg, m.deps);
  assert.equal(res.status, 'published'); assert.deepEqual(res.commits, [{ card_id: msCard.card_id, sha: 'sha1' }]);
  assert.ok(m.calls.some(c => c[0] === 'git' && c[1] === 'commit' && c.at(-1) === appliedCard.file));
  assert.equal(m.calls.filter(c => c[1] === 'revert').length, 0);
  assert.ok(res.ledger.every(l => l.status === 'published' && l.commit === 'sha1')); noForce(m.calls);
  // checks fail -> no commit, files restored
  m = mockDeps({ failCheck: 'npm run build' });
  res = await publish([appliedCard], cfg, m.deps);
  assert.equal(res.status, 'checks_failed'); assert.equal(m.calls.filter(c => c[1] === 'commit').length, 0);
  assert.ok(m.calls.some(c => c[1] === 'checkout' && c.includes(appliedCard.file))); assert.ok(res.ledger.every(l => l.status === 'publish_failed'));
  // deploy error -> revert + push
  m = mockDeps({ vercel: ['● Error'] });
  res = await publish([appliedCard], cfg, m.deps);
  assert.equal(res.status, 'deploy_failed'); assert.ok(m.calls.some(c => c[1] === 'revert' && c.includes('sha1')));
  assert.equal(m.calls.filter(c => c[1] === 'push').length, 2); assert.ok(res.ledger.every(l => l.status === 'rolled_back')); noForce(m.calls);
  // deploy never ready -> timeout -> revert
  m = mockDeps({ vercel: ['● Building'] });
  res = await publish([appliedCard], cfg, m.deps);
  assert.equal(res.status, 'deploy_failed'); assert.ok(m.calls.some(c => c[1] === 'revert'));
  // live page still shows old values -> revert
  m = mockDeps({ livePage: '<div>150,000 pts</div> Spend $12,000 within 6 months $895 Annual Fee' });
  res = await publish([appliedCard], cfg, m.deps);
  assert.equal(res.status, 'live_check_failed'); assert.ok(m.calls.some(c => c[1] === 'revert')); assert.equal(res.events[0].type, 'rolled_back');
  // Content mismatch on HTTP 200 fail-fasts (does not burn liveTimeoutMs).
  {
    let sleeps = 0;
    const fast = mockDeps({ livePage: '<div>150,000 pts</div> Spend $12,000 within 6 months $895 Annual Fee' });
    const origSleep = fast.deps.sleep;
    fast.deps.sleep = async (ms: number) => { sleeps++; return origSleep(ms); };
    const t0 = Date.now();
    res = await publish([appliedCard], { ...cfg, liveTimeoutMs: 10 * 60000, livePollMs: 1 }, fast.deps);
    assert.equal(res.status, 'live_check_failed');
    assert.ok(sleeps < 5, `fail-fast should sleep <5 times, slept ${sleeps}`);
    assert.ok(Date.now() - t0 < 5000, 'fail-fast must finish in seconds, not minutes');
  }
  // push rejected once -> rebase (autostash) + retry, still no force
  m = mockDeps({ pushFails: 1 });
  res = await publish([appliedCard], cfg, m.deps);
  assert.equal(res.status, 'published'); assert.ok(m.calls.some(c => c[1] === 'pull' && c.includes('--rebase'))); noForce(m.calls);
  // push always rejected -> push_failed, no revert of unpushed work
  m = mockDeps({ pushFails: 5 });
  res = await publish([appliedCard], cfg, m.deps);
  assert.equal(res.status, 'push_failed'); assert.equal(m.calls.filter(c => c[1] === 'revert').length, 0);
  // nothing to publish
  assert.equal((await publish([], cfg, mockDeps().deps)).status, 'nothing_to_publish');

  // helpers
  assert.deepEqual(expectedLiveStrings(after), ['80,000 pts', 'Spend $12,000 within 6 months', '$895 Annual Fee']);
  // Cash / statement-credit offers must expect "$N", never "N pts" (BCP 2026-10-22 rollback).
  assert.deepEqual(expectedLiveStrings({ annual_fee: 95, welcome_offer: { bonus_points: 300, spending_requirement: 3000, time_period_months: 6, point_program: 'Statement Credit' } }),
    ['$300', 'Spend $3,000 within 6 months', '$95 Annual Fee']);
  assert.deepEqual(expectedLiveStrings({ annual_fee: 0, welcome_offer: { bonus_points: 200, spending_requirement: 500, time_period_months: 3, bonus_type: 'cash' } }),
    ['$200', 'Spend $500 within 3 months', 'No Annual Fee']);
  // $0 annual fee: card page shows "No Annual Fee" (chase-freedom-flex #55/#62 rollbacks).
  assert.ok(!expectedLiveStrings({ annual_fee: 0, welcome_offer: {} }).includes('$0 Annual Fee'));
  assert.deepEqual(expectedLiveStrings({ annual_fee: 0, welcome_offer: {} }), ['No Annual Fee']);
  assert.ok(pageText('Spend $<!-- -->12,000 within <!-- -->6<!-- --> months').includes('Spend $12,000 within 6 months'));
  assert.equal(parseVercelState('x ● Ready y'), 'ready'); assert.equal(parseVercelState('● Error'), 'error'); assert.equal(parseVercelState('● Building'), 'pending'); assert.equal(parseVercelState('No deployments found'), 'unknown');
  const msg = commitMessage(appliedCard);
  assert.ok(msg.subject.startsWith('offer-watch(amex-morgan-stanley-platinum): bonus_points 150,000 -> 80,000')); assert.ok(msg.body.includes(MS) && msg.body.includes(AMEX));

  // ---------- digest
  const ledger = upsertLedger(emptyLedger(), [{ key: 'k1', card_id: 'amex-foo', field: 'welcome_offer.bonus_points', value: 90000, status: 'needs_verification', reasons: ['needs_two_independent_official_fetches'] }], '2026-09-28T00:00:00Z');
  const digest = buildDigest([
    { ts: '2026-09-29T10:00:00Z', type: 'published', card_id: msCard.card_id, changes: [{ field: 'welcome_offer.bonus_points', old_value: 150000, new_value: 80000 }], commit: 'abcdef123' },
    { ts: '2026-09-25T10:00:00Z', type: 'rolled_back', card_id: 'amex-bar', reasons: ['live_check_failed: x'], revert_commits: ['1234567aaa'] },
    { ts: '2026-09-01T10:00:00Z', type: 'published', card_id: 'too-old', changes: [] },
  ], ledger, today);
  assert.ok(digest.length < 1800); assert.ok(digest.includes('點數 150,000→80,000')); assert.ok(digest.includes('未取得兩次官方頁面確認')); assert.ok(digest.includes('已回滾')); assert.ok(!digest.includes('too-old'));
  const many = Array.from({ length: 200 }, (_, i) => ({ ts: '2026-09-29T10:00:00Z', type: 'published' as const, card_id: `card-${i}-with-a-long-identifier`, changes: [{ field: 'welcome_offer.bonus_points', old_value: 100000, new_value: 120000 }], commit: 'abcdef1' }));
  const long = buildDigest(many, ledger, today);
  assert.ok(long.length <= 1800, `digest too long: ${long.length}`); assert.ok(long.includes('…另有'));
  // PT day boundary: 22:56 PT on 09-29 is 05:56Z on 09-30 and belongs to the 09-29 digest
  assert.equal(new Date(laEndOfDay('2026-09-29')).toISOString(), '2026-09-30T06:59:59.999Z');
  assert.equal(new Date(laEndOfDay('2026-12-01')).toISOString(), '2026-12-02T07:59:59.999Z');
  const late = buildDigest([{ ts: '2026-09-30T05:56:13Z', type: 'published', card_id: 'late-card', changes: [] }, { ts: '2026-09-23T06:30:00Z', type: 'published', card_id: 'edge-old', changes: [] }], emptyLedger(), today);
  assert.ok(late.includes('late-card')); assert.ok(!late.includes('edge-old')); assert.ok(late.includes('2026-09-23 ～ 2026-09-29'));
  // ---------- daily wrapper helpers
  const heldA = { card_id: 'a', field: 'welcome_offer.bonus_points', value: 90000, reasons: ['needs_two_independent_official_fetches'], fingerprint: 'fa' };
  const expB = { card_id: 'b', field: 'welcome_offer.expiry', reasons: ['official_page_offer_not_parsed'] };
  const prevLedger = upsertLedger(emptyLedger(), [
    { key: 'fa', card_id: 'a', field: heldA.field, value: 90000, status: 'needs_verification', reasons: heldA.reasons },
    { key: holdKey(expB, 'expiry_review'), card_id: 'b', field: expB.field, value: null, status: 'needs_verification', reasons: expB.reasons },
  ], '2026-09-29T00:00:00Z');
  assert.deepEqual(newHolds({ held: [heldA], expiry_review: [expB] }, prevLedger), []); // same holds as yesterday -> nothing new
  assert.deepEqual(newHolds({ held: [{ ...heldA, reasons: ['bonus_jump_over_3x'] }], expiry_review: [] }, prevLedger).map(h => h.card_id), ['a']); // reason changed -> new
  assert.deepEqual(newHolds({ held: [{ ...heldA, fingerprint: 'fz' }], expiry_review: [expB] }, emptyLedger()).map(h => h.kind), ['held', 'expiry_review']);
  const failCands: any[] = [
    { card_id: 'down', fields: {}, evidence: { confirmations: [{ ok: false, error: 'issuer_error_or_block_page' }, { ok: false, error: 'http_503' }] } },
    { card_id: 'half', fields: {}, evidence: { confirmations: [{ ok: false, error: 'x' }, { ok: true }] } },
    { card_id: 'hold', fields: {}, evidence: { hold_only: true, confirmations: [{ ok: false, error: 'redirected_to_other_page: u' }] } },
  ];
  assert.deepEqual(allFetchesFailed(failCands), { down: ['issuer_error_or_block_page', 'http_503'] });
  assert.deepEqual(newFetchFailures({ down: ['x'], other: ['y'] }, { down: ['x'] }), { other: ['y'] });
  assert.equal(buildDailySummary({ today, events: [], stepFailures: [], holds: [], fetchFailures: {} }), 'NO_REPLY');
  const s1 = buildDailySummary({ today, events: [{ ts: 'x', type: 'published', card_id: 'amex-delta-gold', changes: [{ field: 'welcome_offer.spending_requirement', old_value: 2000, new_value: 3000 }], commit: 'abcdef1234' }],
    stepFailures: [{ step: 'collect', detail: 'collect 失敗' }], holds: [{ card_id: 'us-bank-altitude-reserve', field: null, reasons: ['hold_only_watch_entry', 'official_product_page_redirects_to_generic_card_list'], kind: 'held' }], fetchFailures: { 'amex-x': ['http_503'] } });
  assert.ok(s1.includes('消費門檻 2,000→3,000（abcdef1）') && s1.includes('僅供參考，不自動套用') && s1.includes('collect：collect 失敗') && s1.includes('amex-x：所有官方頁面抓取失敗'), s1);
  const manyHolds = Array.from({ length: 150 }, (_, i) => ({ card_id: `card-number-${i}-long-identifier`, field: 'welcome_offer.bonus_points', value: 100000 + i, reasons: ['needs_two_independent_official_fetches'], kind: 'held' as const }));
  const s2 = buildDailySummary({ today, events: [], stepFailures: [], holds: manyHolds, fetchFailures: {} });
  assert.ok(s2.length <= 1800 && s2.includes('…另有'), String(s2.length));
  const dg = '# 週報\n' + '- 項目\n'.repeat(400);
  const s3 = buildDailySummary({ today, events: [], stepFailures: [], holds: manyHolds, fetchFailures: {}, digest: dg });
  assert.ok(s3.length <= 1800 && s3.includes('# 週報'), String(s3.length));
  assert.equal(buildDailySummary({ today, events: [], stepFailures: [], holds: [], fetchFailures: {}, digest: '# 週報\n- 無' }), '# 週報\n- 無'); // Monday, nothing new -> digest only
  assert.ok(isMonday('2026-10-05') && !isMonday('2026-09-30'));
  assert.ok(buildDailySummary({ today, events: [], stepFailures: [], holds: [], fetchFailures: {}, planned: [{ card_id: 'amex-delta-gold', changes: [{ field: 'welcome_offer.spending_requirement', old_value: 2000, new_value: 3000 }] }] }).includes('預計套用'));
  // ---------- watchlist extractors: optional add-ons (statement credit / free night / "Offer ends") never break a match
  const watch: WatchEntry[] = JSON.parse(readFileSync(new URL('./watchlist.json', import.meta.url), 'utf8')).cards;
  const W = (card: string, host: string) => { const s = watch.find(w => w.card_id === card)!.sources.find(x => new URL(x.url).host.includes(host)); assert.ok(s, `${card} ${host}`); return s!; };
  const ex = (card: string, host: string, text: string) => { const r = extractValues(text, W(card, host)); assert.deepEqual(r.ambiguous, [], `${card} ${host} ambiguous`); return r.values; };
  const B = 'welcome_offer.bonus_points', SPD = 'welcome_offer.spending_requirement', MON = 'welcome_offer.time_period_months', CR = 'welcome_offer.statement_credit', EXP = 'welcome_offer.expiry';
  assert.deepEqual(watch.find(w => w.card_id === 'amex-marriott-bevy')!.sources.map(s => new URL(s.url).hostname), ['www.americanexpress.com']);
  assert.deepEqual(ex('amex-marriott-brilliant', 'marriott.com', 'Marriott Bonvoy Brilliant® American Express® Card Earn 100,000 Bonus Points † $650 Annual Fee'), { [B]: 100000, [CR]: null, annual_fee: 650 });
  // americanexpress.com Marriott
  assert.deepEqual(ex('amex-marriott-bevy', 'americanexpress.com', 'Earn 125,000 Marriott Bonvoy® Bonus Points Plus A $150 Statement Creditafter you use your new Card to make $5,000 in purchases within the first 6 months of Card Membership. Offer ends 09/30/26.'),
    { [B]: 125000, [CR]: 150, [SPD]: 5000, [MON]: 6, [EXP]: '2026-09-30' });
  assert.deepEqual(ex('amex-marriott-brilliant', 'americanexpress.com', 'Earn 100,000 Marriott Bonvoy® Bonus Pointsafter you use your new Card to make $6,000 in purchases within the first 6 months of Card Membership.†'),
    { [B]: 100000, [CR]: null, [SPD]: 6000, [MON]: 6 });
  // Delta Reserve: welcome offer is detect-only (2026-11-10 lead decision). Rendered Amex hero (2026-11-10):
  const resHero = 'Apply and find out your welcome offerAS HIGH AS 125,000 Bonus Milesafter you spend $5,000 in purchases on your new Card within the first 6 months of Card Membership.Welcome offers vary and you may not be eligible for an offer.¤ Delta SkyMiles® Reserve American Express CardAnnual Fee: $650¤';
  const resAmex = W('amex-delta-reserve', 'americanexpress.com'), resDelta = W('amex-delta-reserve', 'delta.com');
  assert.deepEqual(ex('amex-delta-reserve', 'americanexpress.com', resHero), { annual_fee: 650 }); // no bonus/spend/months extracted, AF still is
  assert.deepEqual(reviewSignals(resHero, resAmex, { annual_fee: 650 }), ['variable_as_high_as_offer']);
  assert.deepEqual(extractValues('Earn 70,000 100,000 Bonus Miles after you use your new Card to make $5,000 in purchases within the first 6 months.', resAmex).values, {}); // fixed copy is not extracted either
  assert.deepEqual(reviewSignals('Delta SkyMiles® Reserve American Express CardAnnual Fee: $650¤', resAmex, { annual_fee: 650 }), ['detect_only_no_bonus_parsed']);
  assert.deepEqual(extractValues('SkyMiles® Reserve Amex Card APPLY AND FIND OUT YOUR WELCOME OFFER AS HIGH AS 125,000 BONUS MILES After you make $5,000 in eligible purchases on your new Card within the first 6 months of Card Memberships. $650 Annual Fee', resDelta).values, { annual_fee: 650 });
  assert.deepEqual(reviewSignals('AS HIGH AS 125,000 BONUS MILES', resDelta, {}), ['variable_as_high_as_offer']);
  assert.deepEqual(reviewSignals('Earn 50,000 Bonus Miles', { url: 'x', patterns: [] }, {}), []); // ordinary sources: no signals
  {
    const resCard = { card_id: 'amex-delta-reserve', name: 'Reserve', annual_fee: 650, welcome_offer: { bonus_points: 100000, spending_requirement: 5000, time_period_months: 6, point_program: 'Delta SkyMiles', is_elevated: true, offer_status: 'public_limited_time' } };
    const RU = resAmex.url;
    const obs = { observed: { current_bonus_visible: false, review_signals: ['variable_as_high_as_offer'] } };
    const resCand = buildCandidate({ card_id: resCard.card_id, sources: [] }, [conf(RU, 1, { annual_fee: 650 }, obs), conf(RU, 2, { annual_fee: 650 }, obs)], '2026-09-30T05:50:00Z');
    const resResult = assessCandidate(resCand, resCard, false, runAt);
    assert.equal(resResult.status, 'unchanged'); assert.deepEqual(resResult.changes, []); // no numeric change proposal
    const resPlan = planApply({ results: [resResult], expiry: expiryReport([resCard], today) }, new Map([[resCard.card_id, resCard]]), opts);
    assert.equal(resPlan.applied.length, 0); assert.equal(resPlan.held.length, 0);
    assert.deepEqual(resPlan.expiry_review, [{ card_id: 'amex-delta-reserve', field: 'welcome_offer.bonus_points', reasons: ['welcome_offer_detect_only_manual_review', 'variable_as_high_as_offer'] }]);
    // AF change on the same page still flows through the normal two-fetch path
    const afCand = buildCandidate({ card_id: resCard.card_id, sources: [] }, [conf(RU, 1, { annual_fee: 695 }, obs), conf(RU, 2, { annual_fee: 695 }, obs)], '2026-09-30T05:50:00Z');
    const afPlan = planApply({ results: [assessCandidate(afCand, resCard, false, runAt)] }, new Map([[resCard.card_id, resCard]]), opts);
    assert.deepEqual(afPlan.applied[0]?.changes.map(c => [c.field, c.new_value]), [['annual_fee', 695]]);
    assert.ok(afPlan.expiry_review.some(h => h.reasons.includes('welcome_offer_detect_only_manual_review')));
  }
  // Delta business cards: welcome offer detect-only (2026-11-13, after #95). Rendered page text 2026-11-13:
  const dbizDelta = 'Delta SkyMiles® Gold Business Amex Card APPLY AND FIND OUT YOUR WELCOME OFFER AS HIGH AS 85,000 BONUS MILES After you make $6,000 in eligible purchases on your new Card within the first 6 months of Card Membership. Welcome offers may vary and you may not be eligible for an offer.† $0 introductory annual fee for the first year, then $150†¤ Rates & Fees KEY MEMBER BENEFITS Apply Now Looking for other cards? See personal cards Delta SkyMiles® Platinum Business Amex Card APPLY AND FIND OUT YOUR WELCOME OFFER AS HIGH AS 100,000 BONUS MILES After you make $10,000 in eligible purchases on your new Card within the first 6 months of Card Membership. Welcome offers may vary and you may not be eligible for an offer.† $350 Annual Fee Rates & Fees KEY MEMBER BENEFITS Card Members save 15% Explore All Benefits $350 Annual Fee¤ Apply Now Looking for other cards? See personal cards Delta SkyMiles® Reserve Business Amex Card APPLY AND FIND OUT YOUR WELCOME OFFER AS HIGH AS 125,000 BONUS MILES After you make $15,000 in eligible purchases on your new Card within the first 6 months of Card Membership. Welcome offers may vary and you may not be eligible for an offer.† $650 Annual Fee Rates & Fees Quick Business Card Comparison Welcome Offer for New Card Members Earn 90,000 Bonus Miles Earn 100,000 Bonus Miles Earn 200,000 Bonus Miles Terms Apply';
  const dbiz: Array<[string, number, string]> = [
    ['amex-delta-gold-biz', 150, 'Delta SkyMiles® Gold Business CardAnnual Fee: $0 intro annual fee for the first year, then $150†¤Welcome Offer & Key DetailsApply and find out your welcome offerAS HIGH AS 85,000 Bonus Milesafter you spend $6,000 in purchases on your new Card within the first 6 months of Card Membership. Welcome offers vary and you may not be eligible for an offer.†'],
    ['amex-delta-skymiles-platinum-biz', 350, 'Delta SkyMiles® Platinum Business CardAnnual Fee: $350¤Welcome Offer & Key DetailsApply and find out your welcome offerAS HIGH AS 100,000 Bonus Milesafter you spend $10,000 in purchases on your new Card within the first 6 months of Card Membership. Welcome offers vary and you may not be eligible for an offer.†'],
    ['amex-delta-skymiles-reserve-biz', 650, 'Delta SkyMiles® Reserve Business CardYour Travel CompanionAnnual Fee: $650¤Delta SkyMiles® Reserve Business CardYour Travel CompanionWELCOME OFFERApply and find out your welcome offerAS HIGH AS 125,000 Bonus Milesafter you spend $15,000 in purchases on your new Card within the first 6 months of Card Membership. Welcome offers vary and you may not be eligible for an offer.†'],
  ];
  for (const [id, af, amexHero] of dbiz) {
    const sAmex = W(id, 'americanexpress.com'), sDelta = W(id, 'delta.com');
    assert.deepEqual(ex(id, 'americanexpress.com', amexHero), { annual_fee: af }, `${id} amex: AF only`); // no bonus/spend/months
    assert.deepEqual(reviewSignals(amexHero, sAmex, { annual_fee: af }), ['variable_as_high_as_offer']);
    assert.deepEqual(ex(id, 'delta.com', dbizDelta), { annual_fee: af }, `${id} delta: AF only, own section`); // stale comparison table not extracted
    assert.deepEqual(reviewSignals(dbizDelta, sDelta, { annual_fee: af }), ['variable_as_high_as_offer']);
    // old fixed / expired copy is no longer extracted either
    assert.deepEqual(extractValues('Earn 90,000 Bonus Miles after you spend $6,000 in purchases on your new Card in your first 6 months of Card Membership. Offer ends 11/4/2026.', sAmex).values, {});
    // nothing parsed and no "as high as" -> detect_only_no_bonus_parsed
    assert.deepEqual(reviewSignals('Annual Fee: $650¤', sAmex, {}), ['detect_only_no_bonus_parsed']);
    assert.deepEqual(reviewSignals('Looking for other cards? See personal cards', sDelta, {}), ['detect_only_no_bonus_parsed']);
  }
  // delta.com signal is anchored to the card's own section: another card's "as high as" does not flag Reserve Business
  assert.deepEqual(reviewSignals('Delta SkyMiles® Gold Business Amex Card AS HIGH AS 85,000 BONUS MILES', W('amex-delta-skymiles-reserve-biz', 'delta.com'), {}), ['detect_only_no_bonus_parsed']);
  {
    const gbCard = { card_id: 'amex-delta-gold-biz', name: 'Gold Business', annual_fee: 150, welcome_offer: { bonus_points: 0, bonus_value: 'Varies', spending_requirement: 6000, time_period_months: 6, point_program: 'Delta SkyMiles', is_elevated: false, offer_status: 'as_high_as_ymmv' } };
    const GU = W('amex-delta-gold-biz', 'americanexpress.com').url;
    const obs = { observed: { current_bonus_visible: undefined, review_signals: ['variable_as_high_as_offer'] } };
    const gbCand = buildCandidate({ card_id: gbCard.card_id, sources: [] }, [conf(GU, 1, { annual_fee: 150 }, obs), conf(GU, 2, { annual_fee: 150 }, obs)], '2026-09-30T05:50:00Z');
    const gbResult = assessCandidate(gbCand, gbCard, false, runAt);
    assert.equal(gbResult.status, 'unchanged'); assert.deepEqual(gbResult.changes, []);
    const gbPlan = planApply({ results: [gbResult], expiry: expiryReport([gbCard], today) }, new Map([[gbCard.card_id, gbCard]]), opts);
    assert.equal(gbPlan.applied.length, 0); assert.equal(gbPlan.held.length, 0);
    assert.deepEqual(gbPlan.expiry_review, [{ card_id: 'amex-delta-gold-biz', field: 'welcome_offer.bonus_points', reasons: ['welcome_offer_detect_only_manual_review', 'variable_as_high_as_offer'] }]);
  }
  // Marriott Bonvoy Bold on chase.com (2026-11-10 page text)
  assert.deepEqual(ex('marriott-bonvoy-bold', 'chase.com', 'NEW CARDMEMBER OFFER Earn 45,000 Bonus Points Earn 45,000 Bonus Points after spending $1,000 on eligible purchases within 3 months of account opening with the Marriott Bonvoy Bold ® Credit Card. * AT A GLANCE ANNUAL FEE $0 † Opens pricing and terms in new window'), { [B]: 45000, [SPD]: 1000, [MON]: 3, annual_fee: 0 });
  // Delta Gold on Amex: statement credit sentence present / absent
  const dgOld = 'Earn a $250 Statement Creditand the bonus miles, once you meet that same spend requirement for the bonus miles.†Offer ends 11/4/2026.Apply and find out your welcome offerAs High As 80,000 Bonus Milesafter you spend $3,000 in purchases on your new Card within the first 6 months of Card Membership.';
  assert.deepEqual(ex('amex-delta-gold', 'americanexpress.com', dgOld), { [CR]: 250, [B]: 80000, [SPD]: 3000, [MON]: 6 });
  assert.deepEqual(ex('amex-delta-gold', 'americanexpress.com', 'Apply and find out your welcome offerAs High As 80,000 Bonus Milesafter you spend $3,000 in purchases on your new Card within the first 6 months of Card Membership.'), { [CR]: null, [B]: 80000, [SPD]: 3000, [MON]: 6 });
  // delta.com personal: "plus earn a Statement Credit" optional, "Offer ends" optional
  assert.deepEqual(ex('amex-delta-gold', 'delta.com', 'Delta SkyMiles® Gold Amex Card LIMITED TIME OFFER Your welcome offer could be as high as 80,000 Bonus Miles plus earn a Statement Credit of $250 after spending $3,000 in eligible purchases on your new Card within the first 6 months of Card Membership. Terms apply. Offer ends November 4, 2026.'),
    { [B]: 80000, [CR]: 250, [SPD]: 3000, [MON]: 6, [EXP]: '2026-11-04' });
  assert.deepEqual(ex('amex-delta-gold', 'delta.com', 'Delta SkyMiles® Gold Amex Card Earn 50,000 Bonus Miles after you spend $2,000 in eligible purchases on your new Card within the first 6 months of Card Membership.'),
    { [B]: 50000, [CR]: null, [SPD]: 2000, [MON]: 6 });
  // Hilton: free night in front / absent, "Offer ends" optional; free nights are tolerated, not extracted
  assert.deepEqual(ex('amex-hilton-honors', 'americanexpress.com', 'Earn a Free Night Reward + 70,000 Hilton Honors Bonus Points after you spend $2,000 in eligible purchases on the Card within the first 6 months of Card Membership. Offer ends 1/13/2027.'), { [B]: 70000, [SPD]: 2000, [MON]: 6, [EXP]: '2027-01-13' });
  assert.deepEqual(ex('amex-hilton-honors', 'americanexpress.com', 'Earn 70,000 Hilton Honors Bonus Points after you spend $2,000 in eligible purchases on the Card within the first 6 months of Card Membership.'), { [B]: 70000, [SPD]: 2000, [MON]: 6 });
  // sanity + apply: an officially confirmed removed add-on is allowed and deletes the key; null bonus is still rejected
  assert.deepEqual(sanityCheck('welcome_offer.statement_credit', 150, null, today), []);
  assert.deepEqual(sanityCheck('welcome_offer.bonus_points', 150000, null, today), ['not_numeric']);
  const bevyOld = { card_id: 'amex-marriott-bevy', name: 'Bevy', annual_fee: 250, welcome_offer: { bonus_points: 125000, statement_credit: 150, spending_requirement: 5000, time_period_months: 6, description: 'old', point_program: 'Marriott Bonvoy', estimated_value: 950 }, sources: [] };
  const MH = 'https://www.marriott.com/credit-cards.mi', MA = 'https://www.americanexpress.com/us/credit-cards/card/marriott-bonvoy-bevy/';
  const bevyFetches = [conf(MH, 1, { [B]: 85000, [CR]: null, annual_fee: 250 }), conf(MH, 2, { [B]: 85000, [CR]: null, annual_fee: 250 }), conf(MA, 1, { [B]: 85000, [CR]: null, [SPD]: 5000, [MON]: 6 }), conf(MA, 2, { [B]: 85000, [CR]: null, [SPD]: 5000, [MON]: 6 })];
  const bevyCand = buildCandidate({ card_id: bevyOld.card_id, sources: [] }, bevyFetches, '2026-09-30T05:50:00Z');
  const bevyPlan = planApply(report(bevyCand, bevyOld), new Map<string, any>([[bevyOld.card_id, bevyOld]]), opts);
  assert.deepEqual(bevyPlan.held, []);
  assert.deepEqual(bevyPlan.applied[0].changes.filter(c => c.field === CR).map(c => [c.old_value, c.new_value]), [[150, null]]);
  const bevyNew = applyPlanToCard(bevyOld, bevyPlan.applied[0], today);
  assert.ok(!('statement_credit' in bevyNew.welcome_offer)); assert.equal(bevyNew.welcome_offer.bonus_points, 85000);
  // card already without a credit + points-only page -> unchanged (no proposal)
  assert.equal(assessCandidate(bevyCand, { ...bevyOld, welcome_offer: { ...bevyOld.welcome_offer, bonus_points: 85000, statement_credit: undefined } }, false, runAt).status, 'unchanged');
  // tracking query strings never make a hold look new
  assert.equal(stripQuery('https://www.usbank.com/credit-cards.html?sid=cr121711#x'), 'https://www.usbank.com/credit-cards.html');
  const holdRep = (err: string) => ({ results: [{ card_id: 'us-bank-altitude-reserve', status: 'needs_verification', changes: [], evidence: { hold_only: true, hold_reason: 'r', confirmations: [{ ...conf('https://www.usbank.com/x', 1, {}), ok: false, error: err }] } }], expiry: [] });
  const h1 = planApply(holdRep('redirected_to_other_page: https://www.usbank.com/credit-cards.html?sid=cr121711') as any, new Map(), opts).held;
  const h2 = planApply(holdRep('redirected_to_other_page: https://www.usbank.com/credit-cards.html') as any, new Map(), opts).held;
  assert.deepEqual(h1, h2);
  const holdLedger = upsertLedger(emptyLedger(), h1.map(h => ({ key: holdKey(h, 'held'), card_id: h.card_id, field: h.field, value: null, status: 'needs_verification', reasons: h.reasons })), '2026-09-30T18:30:00Z');
  assert.deepEqual(newHolds({ held: h2, expiry_review: [] }, holdLedger), []);
  // review --write keeps apply/publish fields on existing ledger entries
  const res0 = { ...assessCandidate(bevyCand, bevyOld, false, runAt), notify: false };
  const k0 = res0.changes[0].fingerprint;
  const kept = updateLedger({ version: 1, updated_at: null, entries: { [k0]: { card_id: 'amex-marriott-bevy', field: res0.changes[0].field, value: res0.changes[0].new_value, audience: null, status: 'needs_verification', first_seen: 'a', last_seen: 'a', last_notified: null, reasons: ['x'], commit: 'abc', published_at: 'p' } } }, [res0], 'now');
  assert.deepEqual([kept.entries[k0].reasons, kept.entries[k0].commit, kept.entries[k0].published_at, kept.entries[k0].first_seen], [['x'], 'abc', 'p', 'a']);
  // ---------- top-traffic expansion: Amex "AS HIGH AS" hero, strike-through prices, days -> months; ambiguity never auto-applies
  const AMX = 'Apply and find out your welcome offerAS HIGH AS 100,000Membership Rewards® pointsafter you spend $8,000 in purchases on your new Card within the first 6 months of Card Membership. Welcome offers vary';
  assert.deepEqual(ex('amex-gold', 'americanexpress.com', AMX), { [B]: 100000, [SPD]: 8000, [MON]: 6 });
  assert.deepEqual(ex('amex-biz-gold', 'americanexpress.com', 'Apply and find out your welcome offerWELCOME OFFERAS HIGH AS 200,000 Membership Rewards® Pointsafter you spend $15,000 in purchases on your new Card within the first 3 months of Card Membership.'), { [B]: 200000, [SPD]: 15000, [MON]: 3 });
  assert.deepEqual(ex('amex-blue-biz-cash', 'americanexpress.com', 'Apply and find out your welcome offerAS HIGH AS $500 Statement Creditafter you spend $5,000 in purchases on your new Card within the first 3 months of Card Membership.'), { [B]: 500, [SPD]: 5000, [MON]: 3 });
  assert.deepEqual(ex('amex-gold', 'americanexpress.com', 'Apply and find out your welcome offerEarn 60,000 Membership Rewards® Pointsafter you spend $6,000 in purchases on your new Card within the first 6 months of Card Membership.'), { [B]: 60000, [SPD]: 6000, [MON]: 6 });
  // two different hero values on one page -> ambiguous, nothing extracted for that field
  const amb = extractValues(AMX + ' ' + AMX.replace('100,000', '80,000'), W('amex-gold', 'americanexpress.com'));
  assert.deepEqual([amb.ambiguous, amb.values[B]], [[B], undefined]);
  // generic "As high as" text without the hero anchor is not a match
  assert.deepEqual(extractValues('Earn as high as 100,000 points after you spend $8,000 within the first 6 months', W('amex-gold', 'americanexpress.com')).values, {});
  // Chase strike-through: the current value comes from the full sentence, never from the price pair alone
  assert.deepEqual(ex('chase-freedom-flex', 'chase.com', 'NEW CARDMEMBER OFFER Earn a $200 Strike through $250 bonus Earn a $250 bonus after you spend $500 on purchases in the first 3 months from account opening.'), { [B]: 250, [SPD]: 500, [MON]: 3 });
  assert.deepEqual(extractValues('LIMITED-TIME OFFER $200 Strike through $250 bonus * 5% quarterly bonus categories', W('chase-freedom-flex', 'chase.com')).values, {});
  assert.deepEqual(ex('chase-sapphire-reserve-biz', 'chase.com', 'Earn 150,000strike through 200,000 points after you spend $30,000 on purchases in your first 6 months from account opening.'), { [B]: 200000, [SPD]: 30000, [MON]: 6 });
  assert.deepEqual(ex('chase-sapphire-reserve-biz', 'chase.com', 'Earn 200,000 points after you spend $30,000 on purchases in your first 6 months from account opening.'), { [B]: 200000, [SPD]: 30000, [MON]: 6 });
  assert.deepEqual(ex('chase-sapphire-preferred', 'chase.com', 'Earn more than ever, same low annual fee. † opens pricing and terms in new window Earn 75,000 points after you spend $5,000 in purchases in the first 3 months from account opening.* Chase Sapphire Reserve Credit Card Earn 100,000 bonus points after you spend $6,000 on purchases in the first 3 months'), { [B]: 75000, [SPD]: 5000, [MON]: 3 });
  // days -> months
  assert.deepEqual(ex('barclays-jetblue-premier', 'barclaycardus.com', '$499 annual fee ($150 for each authorized user)1 Rewards Earn 90,000 bonus TrueBlue points after spending $5,000 on purchases, less credits, returns, and adjustments and paying the annual fee in full, both within the first 90 days2'), { [B]: 90000, [SPD]: 5000, [MON]: 3, annual_fee: 499 });
  assert.deepEqual(ex('us-bank-cash-plus', 'usbank.com', 'For a limited time, earn a $200 rewards bonus after you spend $1,000 in eligible purchases within the first 90 days of account opening.'), { [B]: 200, [SPD]: 1000, [MON]: 3 });
  const odd = extractValues('earn a $200 rewards bonus after you spend $1,000 in eligible purchases within the first 100 days of account opening.', W('us-bank-cash-plus', 'usbank.com'));
  assert.ok(odd.ambiguous.includes(MON) && !(MON in odd.values));
  assert.deepEqual(ex('chase-southwest-premier-biz', 'chase.com', 'NEW CARDMEMBER OFFER Earn 60,000Strike through 80,000 points after you spend $3,000 on purchases in the first 3 months from account opening.*'), { [B]: 80000, [SPD]: 3000, [MON]: 3 });
  assert.deepEqual(ex('amex-marriott-bonvoy-biz', 'americanexpress.com', 'Marriott Bonvoy Business® CardAnnual Fee: $125¤Annual Fee: $125¤Welcome OfferLimited Time OfferEarn 100,000 Marriott Bonvoy® Bonus Points and 1 Free Night Awardafter you spend $8,000 in purchases on the Card within the first 6 months'), { [B]: 100000, [SPD]: 8000, [MON]: 6, annual_fee: 125 });
  // BCP's official hero is personalized across sessions ($250 here, $300 in Actions).
  // Even a fixed-looking hero is evidence only; Return Protection is unrelated.
  {
    const bcp = W('amex-blue-cash-preferred', 'americanexpress.com');
    assert.equal(bcp.render, true);
    const hero250 = 'Earn $250 Cash Back after you spend $3,000 in purchases on your new Card within the first 6 months of Card Membership.';
    const hero300 = hero250.replace('$250', '$300');
    const footnote = 'Earn $250 Cash Back1after you spend $3,000 in purchases on your new Card in the first 6 months of Card Membership.†';
    const protection = 'American Express may refund the full purchase price excluding shipping and handling, up to $300 per item, up to a maximum of $1,000 per calendar year per Card account, if you purchased it entirely with your eligible American Express ® Card.';
    const fee = 'Annual Fee: $0 intro annual fee for the first year, then $95';
    for (const hero of [hero250, footnote, hero300]) {
      const text = `${hero} ${protection} ${fee}`;
      const values = ex('amex-blue-cash-preferred', 'americanexpress.com', text);
      assert.deepEqual(values, { annual_fee: 95 }); // no bonus, spend, or months
      assert.deepEqual(reviewSignals(text, bcp, values), ['variable_as_high_as_offer']);
    }
    assert.deepEqual(extractValues(protection, bcp).values, {});
    assert.deepEqual(reviewSignals(protection, bcp, {}), ['detect_only_no_bonus_parsed']);
    for (const copy of ['Welcome offers vary and you may not be eligible for an offer.', 'Apply, and if approved: Find out your offer amount; Accept the Card with your offer.', 'AS HIGH AS $300 Cash Back']) {
      assert.deepEqual(extractValues(copy, bcp).values, {});
      assert.deepEqual(reviewSignals(copy, bcp, {}), ['variable_as_high_as_offer']);
    }
    const card = { card_id: 'amex-blue-cash-preferred', name: 'Blue Cash Preferred', annual_fee: 95,
      welcome_offer: { bonus_points: 250, spending_requirement: 3000, time_period_months: 6 } };
    // Build actual observations from the page, including the absent stored $250.
    const candidateFor = (page: string) => {
      const { values, ambiguous } = extractValues(page, bcp);
      const observation = { ambiguous_fields: ambiguous, observed: {
        current_bonus_visible: currentBonusVisible(page, card), review_signals: reviewSignals(page, bcp, values),
      } };
      return buildCandidate({ card_id: card.card_id, sources: [bcp] },
        [conf(bcp.url, 1, values, observation), conf(bcp.url, 2, values, observation)], '2026-09-30T05:50:00Z');
    };
    const page300 = `${hero300} ${protection} ${fee}`;
    assert.equal(currentBonusVisible(page300, card), false);
    const candidate = candidateFor(page300);
    assert.deepEqual(candidate.fields, { annual_fee: 95 });
    const result = assessCandidate(candidate, card, false, runAt);
    assert.equal(result.status, 'unchanged');
    assert.deepEqual(result.changes, []);
    const cards = new Map([[card.card_id, card]]);
    const review = [{ card_id: card.card_id, field: B,
      reasons: ['welcome_offer_detect_only_manual_review', 'variable_as_high_as_offer'] }];
    const plan = planApply({ results: [result] }, cards, opts);
    assert.deepEqual([plan.applied, plan.held], [[], []]);
    assert.deepEqual(plan.expiry_review, review);
    // Annual-fee changes retain the ordinary two-official-fetch apply path.
    const feeResult = assessCandidate(candidateFor(page300.replace('then $95', 'then $105')), card, false, runAt);
    const feePlan = planApply({ results: [feeResult] }, cards, opts);
    assert.deepEqual(feePlan.applied[0]?.changes.map(c => [c.field, c.new_value]), [['annual_fee', 105]]);
    assert.deepEqual(feePlan.held, []);
    assert.deepEqual(feePlan.expiry_review, review);
  }
  // offers whose shape the DB can't hold (cash stated for UR-points cards, tiered, free nights, Bilt cash+status) are evidence only
  for (const id of ['chase-ink-biz-cash', 'chase-ink-biz-unlimited', 'chase-hyatt', 'chase-marriott-boundless', 'bilt-obsidian', 'chase-united-explorer', 'us-bank-harley-davidson']) {
    const e = watch.find(w => w.card_id === id)!; assert.ok(e.hold_only && e.hold_reason && e.sources.every(s => s.patterns.length === 0), id);
  }
  // ---------- cards closed to new applicants: not watched, not auto-added, no expiry review
  assert.ok(isClosedToNewApplicants({ status: 'discontinued' }) && isClosedToNewApplicants({ discontinued: true }) && !isClosedToNewApplicants({ status: 'active' }) && !isClosedToNewApplicants(undefined));
  const closedCard = { card_id: 'closed-x', status: 'discontinued', welcome_offer: { bonus_points: 50000, expires: '2026-10-05', is_elevated: true }, sources: [{ url: 'https://www.usbank.com/credit-cards/x.html' }] };
  const openCard = { ...closedCard, card_id: 'open-x', status: 'active' };
  assert.deepEqual(expiryReport([closedCard, openCard], today).expiring_soon.map(i => i.card_id), ['open-x']);
  assert.deepEqual(autoExpiringEntries([], [closedCard, openCard], today, DEFAULT_OFFICIAL_DOMAINS).map(e => e.card_id), ['open-x']);
  assert.ok(!watch.some(w => w.card_id === 'us-bank-altitude-reserve'));
  console.log('offer-watch pipeline: passed');
})().catch(error => { console.error(error); process.exit(1); });

// Acknowledgements only suppress the exact reviewed content and rule.
{
  const hold = { card_id: 'ack-card', field: null, reasons: ['manual'] };
  const ack = { ...hold, kind: 'expiry_review' as const, sources: [{ url: 'https://example.com', sha256: 'abc', rule_sha256: 'rule' }] };
  const candidate = { card_id: 'ack-card', fields: {}, evidence: { url: 'https://example.com', checked_at: '', official: true, audience: 'public', confirmations: [{ url: 'https://example.com', fetch_id: '1', checked_at: '', ok: true, official_domain: true, values: { annual_fee: 99 }, content_sha256: 'abc', rule_sha256: 'rule' }] } };
  assert.equal(ackMatches(hold, 'expiry_review', candidate, ack), true);
  const timeoutHold = { card_id: 'ack-card', field: null, reasons: ['not_marked_official'] };
  const timeoutAck = { ...timeoutHold, reviewed_at: new Date().toISOString(), kind: 'held' as const, sources: [{ url: 'https://example.com', failure: 'timeout', rule_sha256: 'rule' }] };
  const failed = { ...candidate, evidence: { ...candidate.evidence, confirmations: [{ ...candidate.evidence.confirmations[0], ok: false, error: 'Timeout 60000ms exceeded' }] } };
  assert.equal(ackMatches(timeoutHold, 'held', failed, timeoutAck), true);
  assert.equal(ackMatches(timeoutHold, 'held', candidate, timeoutAck), false);
  assert.equal(ackMatches(timeoutHold, 'held', { ...failed, evidence: { ...failed.evidence, confirmations: [{ ...failed.evidence.confirmations[0], rule_sha256: 'changed' }] } }, timeoutAck), false);
  assert.equal(ackMatches(timeoutHold, 'held', { ...failed, evidence: { ...failed.evidence, confirmations: [{ ...failed.evidence.confirmations[0], error: 'blocked_page' }] } }, timeoutAck), false);
  assert.equal(ackMatches(hold, 'expiry_review', { ...candidate, evidence: { ...candidate.evidence, confirmations: [{ ...candidate.evidence.confirmations[0], rule_sha256: 'changed' }] } }, ack), false);
  assert.equal(ackMatches({ ...hold, reasons: ['changed'] }, 'expiry_review', candidate, ack), false);
  assert.equal(ackMatches(hold, 'expiry_review', { ...candidate, evidence: { ...candidate.evidence, confirmations: [{ ...candidate.evidence.confirmations[0], content_sha256: 'changed' }] } }, ack), false);
  assert.equal(ackMatches(hold, 'expiry_review', { ...candidate, evidence: { ...candidate.evidence, confirmations: [{ ...candidate.evidence.confirmations[0], ok: false }] } }, ack), false);
}

// A changed acknowledgement reopens once, then the ledger suppresses identical observations.
{
  const hold = { card_id: 'ack-integration', field: null, reasons: ['manual'], fingerprint: 'ack-key' };
  const ack = { ...hold, kind: 'held' as const, sources: [{ url: 'https://example.com', sha256: 'old', rule_sha256: 'rule' }] };
  const candidate: Candidate = { card_id: hold.card_id, fields: {}, evidence: { url: 'https://example.com', checked_at: '', official: true, audience: 'public', confirmations: [{ url: 'https://example.com', fetch_id: '1', checked_at: '', ok: true, official_domain: true, values: { annual_fee: 1 }, content_sha256: 'old', rule_sha256: 'rule' }] } };
  const plan = { held: [hold] };
  const ledger = upsertLedger(emptyLedger(), [{ key: 'ack-key', card_id: hold.card_id, field: null, value: null, status: 'needs_verification', reasons: hold.reasons }], 'now');
  const oldState = holdObservations(plan, [candidate], [ack]);
  assert.deepEqual(newHolds(plan, ledger, [candidate], [ack], oldState), []);
  const changed = structuredClone(candidate); changed.evidence.confirmations![0].content_sha256 = 'new';
  assert.equal(newHolds(plan, ledger, [changed], [ack], oldState).length, 1);
  const changedState = holdObservations(plan, [changed], [ack]);
  assert.deepEqual(newHolds(plan, ledger, [changed], [ack], changedState), []);
  changed.evidence.confirmations![0].content_sha256 = 'newer';
  assert.equal(newHolds(plan, ledger, [changed], [ack], changedState).length, 1);
  const expired = { ...ack, reviewed_at: '2000-01-01T00:00:00Z', sources: [{ url: 'https://example.com', failure: 'timeout', rule_sha256: 'rule' }] };
  assert.equal(ackMatches(hold, 'held', candidate, expired), false);
  const failed = structuredClone(candidate); failed.evidence.confirmations![0].ok = false; failed.evidence.confirmations![0].error = 'timeout';
  const active = { ...expired, reviewed_at: new Date().toISOString() };
  const activeState = holdObservations(plan, [failed], [active]);
  assert.deepEqual(newHolds(plan, ledger, [failed], [active], activeState), []);
  assert.equal(newHolds(plan, ledger, [failed], [expired], activeState).length, 1);
  assert.deepEqual(newHolds(plan, ledger, [failed], [expired], holdObservations(plan, [failed], [expired])), []);
}
// Existing and auto-added render flags are passed through, independent of card priority.
{
  const watch: WatchEntry[] = JSON.parse(readFileSync('scripts/offer-watch/watchlist.json', 'utf8')).cards;
  for (const id of ['amex-platinum', 'amex-gold']) {
    assert.ok(watch.find(e => e.card_id === id)?.sources.some(shouldRender), id);
  }
  const card = { card_id: 'auto-render', status: 'active', welcome_offer: { bonus_points: 50000, expires: '2026-10-05', is_elevated: true }, sources: [{ url: 'https://www.americanexpress.com/example' }] };
  assert.equal(shouldRender(autoExpiringEntries([], [card], today, DEFAULT_OFFICIAL_DOMAINS)[0].sources[0]), true);
  assert.equal(shouldRender({ url: 'https://example.com', patterns: [] }), false);
}
