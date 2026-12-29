import assert from 'node:assert/strict';
import { test } from 'node:test';
import { num, toQuotes } from '../api/quotes.ts';
import { FAN, below, big, find, gap, pct, rise, session, share, sizing, snap, touch, won } from '../src/lib.ts';
import type { Stock } from '../src/types.ts';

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

test('부호는 반올림한 값에 붙이고 빼기는 −로 쓴다', () => {
  assert.deepEqual([pct(0.0126), pct(-0.0126), pct(-0.0004), pct(0.0004)], ['+1.3%', '−1.3%', '0.0%', '0.0%']);
  assert.deepEqual([gap(-0.021), share(-0.055, 1), won(-1234.4), big(-3.2e8), big(1.26e12)], ['−2.1%p', '−5.5%', '−1,234', '−3억', '1.3조']);
});
test('예상 범위에서 확률을 읽는다', () => {
  const fan = FAN.map((p) => [Math.round((p - 0.4) * 1000)]);       // 40% 자리가 오늘 가격
  assert.equal(+rise(fan, 1).toFixed(3), 0.6);
  assert.equal(below([0, 10, 20], (i) => i / 2, 5), 0.25);
  const reach = { up: [0, 50, 100, 150, 200], down: [-200, -150, -100, -50, 0] };
  assert.deepEqual([0, 100, 200, 300].map((m) => touch(reach, m)), [1, 0.5, 0, 0]);
  assert.deepEqual([-50, -100, -300].map((m) => touch(reach, m)), [0.75, 0.5, 0]);
});
test('호가 단위와 수량', () => {
  assert.deepEqual([1999.4, 71234, 206480, 612300].map(snap), [1999, 71200, 206500, 612000]);
  assert.deepEqual(sizing(10_000_000, 0.01, 50_000, 46_500), { shares: 28, cost: 1_400_000, loss: 98_000, capped: false });
  assert.equal(sizing(10_000_000, 0.02, 50_000, 49_500).cost, 2_500_000);       // 한 종목에 25%까지만
  assert.equal(sizing(1_000_000, 0.005, 900_000, 700_000).shares, 0);
});
test('종목 찾기: 이름, 코드, 초성', () => {
  const s = (code: string, name: string, cap: number) => ({ code, name, cap }) as Stock;
  const all = [s('005935', '삼성전자우', 5), s('005930', '삼성전자', 9), s('000660', 'SK하이닉스', 7), s('009150', '삼성전기', 2)];
  const names = (q: string) => find(all, q).map((x) => x.name);
  assert.deepEqual(names('삼성'), ['삼성전자', '삼성전자우', '삼성전기']);
  assert.deepEqual(names('ㅅㅅㅈㄱ'), ['삼성전기']);
  assert.deepEqual([names('sk 하이'), names('00066'), names('없는종목'), names(' ')], [['SK하이닉스'], ['SK하이닉스'], [], []]);
});
test('장중, 애프터마켓, 마감 뒤', () => {
  const at = (t: string) => session(new Date(`2026-12-${t}+09:00`));
  assert.deepEqual([at('29T08:59'), at('29T09:00'), at('29T15:30'), at('29T15:31'), at('29T20:02'), at('29T20:03'), at('27T11:00')], [null, '장중', '장중', '애프터마켓', '애프터마켓', null, null]);
});
