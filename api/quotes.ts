/** 장중 시세. 네이버 금융의 시가총액 목록을 읽어 종목 코드별 현재가와 등락률로 줄인다. */
const BASE = 'https://m.stock.naver.com/api';
const HEAD = { 'User-Agent': 'Mozilla/5.0 (compatible; stock-compass/0.1; personal use)' };
const PAGES = { KOSPI: 5, KOSDAQ: 6 } as const;

export const num = (x: unknown): number | null => {
  if (x == null) return null;
  const s = String(x).replace(/[,%\s]/g, '');
  const n = s === '' ? NaN : Number(s);
  return Number.isFinite(n) ? n : null;
};
async function json(path: string): Promise<any> {
  const r = await fetch(`${BASE}/${path}`, { headers: HEAD, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`${path} ${r.status}`);
  return r.json();
}
/** 애프터마켓이 열려 있으면 그 가격을, 아니면 목록의 가격을 쓴다. */
const last = (s: any) => (s.overMarketPriceInfo?.tradingSessionType === 'AFTER_MARKET' && s.overMarketPriceInfo.overMarketStatus === 'OPEN' ? s.overMarketPriceInfo : null);
export function toQuotes(pages: any[]) {
  const quotes: Record<string, [number, number]> = {};
  let traded: string | null = null;
  for (const p of pages) for (const s of p?.stocks ?? []) {
    const o = last(s), price = num(o?.overPrice ?? s.closePrice), chg = num(o?.fluctuationsRatio ?? s.fluctuationsRatio);
    if (/^\w{6}$/.test(s.itemCode ?? '') && price && chg !== null) quotes[s.itemCode] = [price, +(chg / 100).toFixed(4)];
    if (typeof s.localTradedAt === 'string' && s.localTradedAt > (traded ?? '')) traded = s.localTradedAt;
  }
  return { quotes, traded };
}

/** ?codes= 로 받은 종목 코드. 형식이 다른 값은 버리고 40개까지만 쓴다. */
export const wanted = (url: string) => [...new Set((new URL(url).searchParams.get('codes') ?? '').split(','))].filter((c) => /^[0-9A-Z]{6}$/.test(c)).slice(0, 40);

export async function GET(req: Request): Promise<Response> {
  const codes = wanted(req.url);
  if (codes.length) {
    const got = await Promise.allSettled(codes.map((c) => json(`stock/${c}/basic`)));
    return reply({ ...toQuotes([{ stocks: got.flatMap((p) => (p.status === 'fulfilled' ? [p.value] : [])) }]), index: {} });
  }
  const lists = Object.entries(PAGES).flatMap(([m, n]) => Array.from({ length: n }, (_, i) => `stocks/marketValue/${m}?page=${i + 1}&pageSize=100`));
  const [pages, ks, kq] = await Promise.all([
    Promise.allSettled(lists.map(json)), json('index/KOSPI/basic').catch(() => null), json('index/KOSDAQ/basic').catch(() => null),
  ]);
  const { quotes, traded } = toQuotes(pages.flatMap((p) => (p.status === 'fulfilled' ? [p.value] : [])));
  const index: Record<string, [number, number]> = {};
  for (const [name, j] of [['KOSPI', ks], ['KOSDAQ', kq]] as const) {
    const v = num(j?.closePrice), c = num(j?.fluctuationsRatio);
    if (v && c !== null) index[name] = [v, +(c / 100).toFixed(4)];
  }
  return reply({ quotes, index, traded });
}

function reply({ quotes, index, traded }: { quotes: Record<string, [number, number]>; index: Record<string, [number, number]>; traded: string | null }) {
  const ok = Object.keys(quotes).length > 0;
  return Response.json({ quotes, index, at: new Date().toISOString(), traded: traded?.slice(0, 10) ?? null }, {
    status: ok ? 200 : 502,
    // 방문자가 많아도 네이버에는 1분에 한 번만 요청한다.
    headers: { 'Cache-Control': ok ? 'public, max-age=0, s-maxage=60, stale-while-revalidate=60' : 'no-store' },
  });
}
