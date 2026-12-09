import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isExemptSharedOfficialUrl, parseSharedOfficialPages } from '../scripts/audit/shared-official-pages';

const url = 'https://official.example/cards';
const allowlist = [{ url: 'HTTPS://OFFICIAL.EXAMPLE/cards/?ref=review', cards: ['a', 'b'], verified: 'reviewed', evidence: 'separate terms' }];
const cards = [{ card_id: 'a', issuer: ' Issuer ' }, { card_id: 'b', issuer: 'ISSUER' }];
const official = (u: string) => new URL(u).hostname === 'official.example';
const exempt = (u = url, c: { card_id: string; issuer?: unknown }[] = cards, isOfficial = official) =>
  isExemptSharedOfficialUrl(u, c, { allowlist, isOfficial });

test('reviewed cards from the same issuer on an official page are exempt', () => assert.equal(exempt(), true));
test('different issuers are not exempt', () => assert.equal(exempt(url, [cards[0], { card_id: 'b', issuer: 'Other' }]), false));
test('non-official pages are not exempt', () => assert.equal(exempt(url, cards, () => false), false));
test('unlisted URLs are not exempt', () => assert.equal(exempt('https://official.example/other'), false));
test('unreviewed sharing cards are not exempt', () => assert.equal(exempt(url, [...cards, { card_id: 'c', issuer: 'Issuer' }]), false));
test('missing or blank issuers are not exempt', () => {
  for (const issuer of [undefined, '', '  ', null]) assert.equal(exempt(url, [cards[0], { card_id: 'b', issuer }]), false);
});
test('malformed allowlist fails explicitly', () => {
  for (const value of [null, {}, [{ ...allowlist[0], cards: 'a' }], [{ ...allowlist[0], evidence: '' }]]) {
    assert.throws(() => parseSharedOfficialPages(value), /Invalid shared official pages allowlist/);
  }
  assert.deepEqual(parseSharedOfficialPages(allowlist), allowlist);
});
