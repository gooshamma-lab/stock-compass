import assert from 'node:assert/strict';
import { test } from 'node:test';
import { num, toQuotes, wanted } from '../api/quotes.ts';

test('네이버 숫자 문자열', () => {
  assert.equal(num('71,200'), 71200);
  assert.equal(num('-1.25'), -1.25);
  assert.equal(num('-'), null);
  assert.equal(num(''), null);
});
test('시세 목록을 코드별 현재가와 등락률로', () => {
  const r = toQuotes([{ stocks: [
    { itemCode: '005930', closePrice: '71,200', fluctuationsRatio: '-1.25', localTradedAt: '2026-12-24T15:30:00+09:00' },
    { itemCode: 'bad!', closePrice: '1', fluctuationsRatio: '0' }, { itemCode: '000660', closePrice: '-', fluctuationsRatio: '0' }] }, null]);
  assert.deepEqual(r.quotes, { '005930': [71200, -0.0125] });
  assert.equal(r.traded, '2026-12-24T15:30:00+09:00');
});
test('애프터마켓이 열려 있을 때만 그 가격을 쓴다', () => {
  const s = (overMarketStatus: string, tradingSessionType = 'AFTER_MARKET') => ({ stocks: [{ itemCode: '005930', closePrice: '100', fluctuationsRatio: '1.00',
    overMarketPriceInfo: { tradingSessionType, overMarketStatus, overPrice: '103', fluctuationsRatio: '4.00' } }] });
  assert.deepEqual(toQuotes([s('OPEN')]).quotes, { '005930': [103, 0.04] });
  assert.deepEqual(toQuotes([s('CLOSE')]).quotes, { '005930': [100, 0.01] });
  assert.deepEqual(toQuotes([s('OPEN', 'PRE_MARKET')]).quotes, { '005930': [100, 0.01] });
});
test('종목 코드 요청은 형식을 확인하고 40개까지만', () => {
  assert.deepEqual(wanted('http://x/api/quotes?codes=005930,../a,005930,0126Z0'), ['005930', '0126Z0']);
  assert.equal(wanted(`http://x/?codes=${Array.from({ length: 90 }, (_, i) => String(i).padStart(6, '0'))}`).length, 40);
  assert.deepEqual(wanted('http://x/api/quotes'), []);
});
