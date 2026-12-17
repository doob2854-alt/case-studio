import { NextResponse } from 'next/server';

const KEYWORD_MAP: Record<string, string[]> = {
  random: ['층간소음', '임대차 보증금', '상간 위자료', '손해배상', '직장 내 괴롭힘'],
  affair: ['부정행위 위자료', '상간자 손해배상', '이혼 재산분할'],
  noise: ['층간소음 손해배상', '이웃 소음 갈등', '스토킹 처벌'],
  lease: ['임대차 보증금 반환', '전세사기', '상가 권리금'],
  work: ['부당해고', '직장 내 괴롭힘', '임금체불'],
};

export async function POST(req: Request) {
  try {
    const { category = 'random', excludeIds = [] } = await req.json();
    const apiKey = (process.env.GEMINI_API_KEY || '').trim();
    if (!apiKey) {
      return NextResponse.json({ error: 'GEMINI_API_KEY 환경변수가 없습니다.' }, { status: 500 });
    }

    const keywords = KEYWORD_MAP[category] || KEYWORD_MAP.random;
    const query = keywords[Math.floor(Math.random() * keywords.length)];

    const prompt = `한국 대법원 또는 하급심의 실제 유명 판례 중 "${query}" 주제와 관련된 흥미로운 판례 5건을 골라 아래 JSON 배열 형식으로만 응답해줘.
이미 제외할 사건번호/ID: ${JSON.stringify(excludeIds.slice(0, 20))}

반드시 아래 키 이름을 정확히 지켜서 JSON 배열만 출력해:
[
  {
    "prec_id": "고유번호(예: 2023다12345)",
    "case_no": "사건번호(예: 2023다12345)",
    "court": "법원명(예: 대법원)",
    "case_name": "사건명",
    "decision_date": "선고일자(YYYY-MM-DD)",
    "raw_text": "판시사항 및 판결요지를 쇼츠 대본 소재로 쓰기 좋게 300~600자로 정리"
  }
]`;

    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
          },
        }),
        cache: 'no-store',
      }
    );

    const data = await res.json();
    if (!res.ok) {
      return NextResponse.json(
        { error: `Gemini API 오류: ${data?.error?.message || res.statusText}` },
        { status: 500 }
      );
    }

    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '[]';
    const cleanText = rawText.replace(/^```json\s*/i, '').replace(/```\s*$/, '').trim();
    const parsed = JSON.parse(cleanText);
    const items = Array.isArray(parsed) ? parsed : [];

    const cases = items.map((item: any, idx: number) => ({
      prec_id: String(item.prec_id || item.case_no || `${Date.now()}-${idx}`),
      case_no: String(item.case_no || ''),
      court: String(item.court || '법원'),
      case_name: String(item.case_name || query),
      decision_date: String(item.decision_date || ''),
      category,
      source_url: `https://www.law.go.kr/precSc.do?query=${encodeURIComponent(item.case_no || item.case_name || query)}`,
      raw_text: String(item.raw_text || ''),
    }));

    return NextResponse.json({ query, cases });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || '판례 생성 실패' }, { status: 500 });
  }
}
