import { NextResponse } from 'next/server';

const KEYWORD_MAP: Record<string, string[]> = {
  random: ['층간소음', '임대차', '부정행위', '손해배상', '모욕'],
  affair: ['부정행위', '위자료', '상간'],
  noise: ['층간소음', '소음', '스토킹'],
  lease: ['임대차', '보증금', '권리금'],
  work: ['부당해고', '직장 내 괴롭힘', '임금'],
};

const LAW_HEADERS = {
  Referer: 'https://case-studio-nine.vercel.app/',
};

export async function POST(req: Request) {
  try {
    const { category = 'random', excludeIds = [] } = await req.json();
    const oc = (process.env.LAW_OC || '').trim();
    if (!oc) {
      return NextResponse.json({ error: 'LAW_OC 환경변수가 없습니다.' }, { status: 500 });
    }

    const keywords = KEYWORD_MAP[category] || KEYWORD_MAP.random;
    const query = keywords[Math.floor(Math.random() * keywords.length)];

    const searchUrl = `https://www.law.go.kr/DRF/lawSearch.do?OC=${encodeURIComponent(
      oc
    )}&target=prec&type=JSON&search=2&display=20&query=${encodeURIComponent(query)}`;

    const listRes = await fetch(searchUrl, {
      cache: 'no-store',
      headers: LAW_HEADERS,
    });
    const listText = await listRes.text();

    let listData: any;
    try {
      listData = JSON.parse(listText);
    } catch {
      return NextResponse.json(
        { error: `법제처 응답이 JSON이 아닙니다: ${listText.slice(0, 200)}` },
        { status: 502 }
      );
    }

    if (listData?.result && listData?.msg) {
      return NextResponse.json(
        { error: `법제처 API 오류: ${listData.result} (${listData.msg})` },
        { status: 400 }
      );
    }

    const rawItems = listData?.PrecSearch?.prec || [];
    const items = Array.isArray(rawItems) ? rawItems : [rawItems];

    const excludeSet = new Set(excludeIds);
    const filtered = items
      .filter((item: any) => item?.판례일련번호 && !excludeSet.has(String(item.판례일련번호)))
      .slice(0, 8);

    const details = await Promise.all(
      filtered.map(async (item: any) => {
        const id = String(item.판례일련번호);
        try {
          const detailUrl = `https://www.law.go.kr/DRF/lawService.do?OC=${encodeURIComponent(
            oc
          )}&target=prec&ID=${id}&type=JSON`;
          const dRes = await fetch(detailUrl, {
            cache: 'no-store',
            headers: LAW_HEADERS,
          });
          const dData = await dRes.json();
          const info = dData?.PrecService || {};
          return {
            prec_id: id,
            case_no: info.사건번호 || item.사건번호 || '',
            court: info.법원명 || item.법원명 || '',
            case_name: info.사건명 || item.사건명 || '',
            decision_date: info.선고일자 || item.선고일자 || '',
            category,
            source_url: `https://www.law.go.kr/LSW/precInfoP.do?precSeq=${id}`,
            raw_text: [info.판시사항, info.판결요지].filter(Boolean).join('\n\n').slice(0, 1500),
          };
        } catch {
          return null;
        }
      })
    );

    const validCases = details.filter((c) => c && c.raw_text.length > 30);

    return NextResponse.json({
      query,
      cases: validCases,
      debug_total: items.length,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || '판례 조회 실패' }, { status: 500 });
  }
}
