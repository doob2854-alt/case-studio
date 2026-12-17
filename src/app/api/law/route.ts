import { NextResponse } from 'next/server';

// 법제처 Open API(국가법령정보 공동활용)에서 "실제 판례"만 가져오는 라우트입니다.
//  - POST /api/law : 앱 화면에서 쓰는 판례 조회
//  - GET  /api/law?id=판례일련번호 : 대본 작성용 판결문 전문
//  - GET  /api/law : 연결 진단 (브라우저 주소창에서 바로 열어 확인)

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const LAW_BASE = 'https://www.law.go.kr/DRF';

// open.law.go.kr에 등록한 도메인과 같아야 합니다. 도메인을 바꾸면
// Vercel 환경변수 LAW_REFERER로 덮어쓸 수 있습니다.
const REFERER = process.env.LAW_REFERER || 'https://case-studio-nine.vercel.app/';
const USER_AGENT = `Mozilla/5.0 (compatible; CaseStudio/1.0; +${REFERER})`;

const TIMEOUT_MS = 10_000;
const LIST_SIZE = 100; // 법제처 목록 API 최대값
const MAX_CASES = 8;
const MIN_CASES = 5;
const SEARCH_BUDGET_MS = 20_000;
const MAX_PAGES = 3;
const MAX_TEXT = 1500;
const MAX_FULL_TEXT = 30_000;

const KEYWORD_MAP: Record<string, string[]> = {
  random: ['층간소음', '임대차', '부정행위', '손해배상', '모욕'],
  affair: ['부정행위', '위자료', '상간'],
  noise: ['층간소음', '소음', '스토킹'],
  lease: ['임대차', '보증금', '권리금'],
  work: ['부당해고', '직장 내 괴롭힘', '임금'],
};

// 본문 검색이라 뜻이 다른 판례가 섞입니다(예: 시험 '부정행위').
// 아래 검색어는 본문에 이 단어가 있을 때만 채택합니다.
const MUST_INCLUDE: Record<string, RegExp> = {
  부정행위: /배우자|혼인|부부/,
  위자료: /배우자|혼인|부부/,
  상간: /배우자|혼인|부부/,
  스토킹: /층간|소음/,
};

type Json = Record<string, unknown>;

type CaseItem = {
  prec_id: string;
  case_no: string;
  court: string;
  case_name: string;
  decision_date: string;
  category: string;
  source_url: string;
  raw_text: string;
};

class LawApiError extends Error {}

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// 법제처 JSON 값은 문자열, 숫자, 배열, 객체로 올 수 있어 모두 글자로 바꿉니다.
function toText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.map(toText).filter(Boolean).join(' ');
  if (isObject(value)) return Object.values(value).map(toText).filter(Boolean).join(' ');
  return String(value).trim();
}

function cleanHtml(value: unknown): string {
  return toText(value)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li)>/gi, '\n')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function shuffle<T>(list: T[]): T[] {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

async function callLaw(
  path: 'lawSearch.do' | 'lawService.do',
  params: Record<string, string>,
  sendReferer = true
): Promise<Json> {
  const oc = process.env.LAW_OC?.trim();
  if (!oc) throw new LawApiError('LAW_OC 환경변수가 없습니다.');

  const url = `${LAW_BASE}/${path}?${new URLSearchParams({ OC: oc, type: 'JSON', ...params })}`;
  const headers: Record<string, string> = {
    'User-Agent': USER_AGENT,
    Accept: 'application/json',
  };
  if (sendReferer) headers.Referer = REFERER;

  let status: number;
  let body: string;
  try {
    const res = await fetch(url, {
      headers,
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    status = res.status;
    body = await res.text();
  } catch (err) {
    const cause = err instanceof Error && isObject(err.cause) ? toText(err.cause.code) : '';
    const reason = cause || (err instanceof Error ? err.name : '알 수 없음');
    throw new LawApiError(`법제처 서버에 연결하지 못했습니다. (${reason})`);
  }

  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    const head = body.replace(/\s+/g, ' ').slice(0, 200).replaceAll(oc, '***');
    console.error('[law] JSON이 아닌 응답', { path, status, head });
    throw new LawApiError(`법제처가 JSON이 아닌 응답을 보냈습니다. (HTTP ${status}) ${head}`);
  }

  if (!isObject(data)) throw new LawApiError(`법제처 응답 형식이 다릅니다. (HTTP ${status})`);

  // 법제처는 인증 오류도 HTTP 200으로 보내므로 본문을 확인해야 합니다.
  if (data.result || data.msg) {
    throw new LawApiError(`법제처 API 오류: ${toText(data.result)} (${toText(data.msg)})`);
  }
  if (status !== 200) throw new LawApiError(`법제처 API 오류: HTTP ${status}`);
  return data;
}

async function searchCases(query: string, page = 1, display = LIST_SIZE, sendReferer = true) {
  const data = await callLaw(
    'lawSearch.do',
    { target: 'prec', search: '2', display: String(display), page: String(page), query },
    sendReferer
  );
  if (!isObject(data.PrecSearch)) {
    throw new LawApiError('법제처 응답에 판례 목록(PrecSearch)이 없습니다.');
  }
  const raw = data.PrecSearch.prec;
  const items = (Array.isArray(raw) ? raw : [raw]).filter(isObject);
  return { total: Number(toText(data.PrecSearch.totalCnt)) || 0, items };
}

// 주제와 무관하거나 내용이 없는 판례는 null을 돌려줍니다.
async function getCase(item: Json, category: string, must?: RegExp): Promise<CaseItem | null> {
  const id = toText(item.판례일련번호);
  const data = await callLaw('lawService.do', { target: 'prec', ID: id });
  const info = isObject(data.PrecService) ? data.PrecService : {};

  // 하급심은 판시사항·판결요지가 비어 있는 경우가 있어 판결문 본문으로 대신합니다.
  const summary = [info.판시사항, info.판결요지].map(cleanHtml).filter(Boolean).join('\n\n');

  const content = cleanHtml(info.판례내용);
  const text = summary || content;
  const caseName = cleanHtml(info.사건명) || cleanHtml(item.사건명);
  if (text.length <= 30) return null;
  if (must && !must.test(`${caseName} ${summary} ${content}`)) return null;

  return {
    prec_id: id,
    case_no: toText(info.사건번호) || toText(item.사건번호),
    court: toText(info.법원명) || toText(item.법원명),
    case_name: caseName,
    decision_date: toText(info.선고일자) || toText(item.선고일자),
    category,
    source_url: `https://www.law.go.kr/LSW/precInfoP.do?precSeq=${id}`,
    raw_text: text.slice(0, MAX_TEXT),
  };
}

// found에 판례를 채웁니다. MIN_CASES건이 모이거나 시간이 다 되면 멈춥니다.
async function collectCases(
  query: string,
  category: string,
  exclude: Set<string>,
  found: CaseItem[],
  deadline: number
) {
  const must = MUST_INCLUDE[query];

  for (let page = 1; page <= MAX_PAGES && Date.now() < deadline; page++) {
    const { total, items } = await searchCases(query, page);
    const fresh = items.filter((item) => {
      const id = toText(item.판례일련번호);
      // 국세청 판례는 본문이 JSON으로 제공되지 않아 제외합니다.
      return id && !exclude.has(id) && !toText(item.데이터출처명).includes('국세');
    });

    const picked = shuffle(fresh).slice(0, must ? MAX_CASES * 2 : MAX_CASES);
    const settled = await Promise.allSettled(picked.map((item) => getCase(item, category, must)));

    const failed = settled.filter((r) => r.status === 'rejected');
    if (failed.length > 0) {
      console.error(`[law] 본문 조회 실패 ${failed.length}/${settled.length}건`, failed[0].reason);
      if (failed.length === settled.length && found.length === 0) throw failed[0].reason;
    }

    for (const r of settled) {
      if (r.status !== 'fulfilled' || !r.value || found.length >= MAX_CASES) continue;
      found.push(r.value);
      exclude.add(r.value.prec_id);
    }
    if (found.length >= MIN_CASES || page * LIST_SIZE >= total) return;
  }
}

export async function POST(req: Request) {
  try {
    const body: unknown = await req.json().catch(() => ({}));
    const input = isObject(body) ? body : {};
    const category = toText(input.category) || 'random';
    const exclude = new Set(Array.isArray(input.excludeIds) ? input.excludeIds.map(String) : []);
    const keywords = shuffle(KEYWORD_MAP[category] ?? KEYWORD_MAP.random);

    const cases: CaseItem[] = [];
    const deadline = Date.now() + SEARCH_BUDGET_MS;

    for (const query of keywords) {
      if (cases.length >= MIN_CASES || Date.now() >= deadline) break;
      try {
        await collectCases(query, category, exclude, cases, deadline);
      } catch (err) {
        // 이미 찾은 판례가 있으면 그것이라도 보여줍니다.
        if (cases.length === 0) throw err;
        console.error('[law] 추가 검색 실패:', err);
      }
    }
    return NextResponse.json({ query: keywords[0], cases });
  } catch (err) {
    const message = err instanceof Error ? err.message : '판례 조회 실패';
    console.error('[law] 판례 조회 실패:', message);
    return NextResponse.json({ error: message }, { status: 502 });
  }
}

// 판시사항·판결요지와 함께 사건 경위가 담긴 판결문 본문까지 가져옵니다.
async function getFullText(id: string): Promise<string> {
  const data = await callLaw('lawService.do', { target: 'prec', ID: id });
  const info = isObject(data.PrecService) ? data.PrecService : {};
  const sections: [string, unknown][] = [
    ['판시사항', info.판시사항],
    ['판결요지', info.판결요지],
    ['판결문 본문', info.판례내용],
  ];
  const text = sections
    .map(([title, value]) => [title, cleanHtml(value)])
    .filter(([, value]) => value)
    .map(([title, value]) => `[${title}]\n${value}`)
    .join('\n\n');
  if (!text) throw new LawApiError('이 판례는 판결문 본문이 제공되지 않습니다.');
  return text.length > MAX_FULL_TEXT
    ? `${text.slice(0, MAX_FULL_TEXT)}\n\n(본문이 길어 이후 내용은 생략됨)`
    : text;
}

export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get('id');
  if (id === null) return diagnose();
  if (!/^\d{1,12}$/.test(id)) {
    return NextResponse.json({ error: '잘못된 판례 번호입니다.' }, { status: 400 });
  }
  try {
    return NextResponse.json({ full_text: await getFullText(id) });
  } catch (err) {
    const message = err instanceof Error ? err.message : '판결문 조회 실패';
    console.error('[law] 판결문 조회 실패:', message);
    return NextResponse.json({ error: message }, { status: 502 });
  }
}

// 연결 진단: 같은 요청을 Referer 있이/없이 한 번씩 보내 비교합니다.
async function diagnose() {
  const check = async (sendReferer: boolean) => {
    try {
      const { total, items } = await searchCases('임대차', 1, 1, sendReferer);
      return { 성공: true, 검색건수: total, 예시: toText(items[0]?.사건번호) };
    } catch (err) {
      return { 성공: false, 오류: err instanceof Error ? err.message : String(err) };
    }
  };

  const withReferer = await check(true);
  const withoutReferer = await check(false);
  return NextResponse.json({
    서버리전: process.env.VERCEL_REGION ?? '로컬',
    보낸_Referer: REFERER,
    Referer_있음: withReferer,
    Referer_없음: withoutReferer,
  });
}
