import { NextResponse } from 'next/server';

export const maxDuration = 60;

const GEMINI_MODEL = 'gemini-3.5-flash-lite';

async function callGemini(prompt: string) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('GEMINI_API_KEY 환경변수가 없습니다.');

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${apiKey}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.7 },
    }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.message || 'Gemini 호출 실패');
  return data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
}

export async function POST(req: Request) {
  try {
    const body = await req.json();

    if (body.mode === 'filter') {
      const prompt = `아래 판례 목록을 읽고 유튜브 쇼츠 '실화 사연'으로 만들었을 때 재미있고 반전 있는 순서대로 ${Math.min(5, body.cases.length)}건을 골라 JSON 배열로만 답해줘. 건수를 꼭 채워. 마크다운 백틱(\`\`\`) 없이 순수 JSON만 출력해.
각 객체 필드:
- prec_id (문자열)
- hook_title (결말을 숨긴 15자 내외 훅 제목)
- summary (무슨 일인지와 반전 포인트 2줄 요약)

[반드시 지킬 것]
- 판례 데이터에 적힌 사실만 사용하고, 없는 내용은 지어내지 마.
- prec_id는 판례 데이터의 값을 그대로 옮겨 적어.

[판례 데이터]
${JSON.stringify(body.cases)}`;
      const text = await callGemini(prompt);
      const cleaned = text.replace(/```json|```/g, '').trim();
      return NextResponse.json({ results: JSON.parse(cleaned) });
    }

    if (body.mode === 'script') {
      const prompt = `아래 실제 판례 정보를 바탕으로 45초 분량의 유튜브 쇼츠 '실화 사연' 대본과 4~6컷 2D 밈 이미지 프롬프트를 작성해줘.

[대본 규칙]
1. 친구에게 털어놓듯 반말 구어체로 작성 (존댓말 금지)
2. 구성: 반복되는 상황 2 : 의외의 행동 3 : 법원 결과 3
3. 특정인 단서(지역·직업·정확한 날짜)와 욕설은 제외/순화
4. 마지막 한 줄은 질문이 아니라 판결을 생활말로 정리
5. 아래 사건 정보에 있는 사실과 판결 결과만 사용하고, 없는 사건 경위·금액·결과는 지어내지 말 것

[사건 정보]
사건번호: ${body.case_no} (${body.court})
내용: ${body.raw_text || body.summary}

---
[출력 형식]
## 대본
(내용)

## 컷 프롬프트 (4~6컷)
(각 컷당 한 줄씩 장면 묘사)`;
      const text = await callGemini(prompt);
      return NextResponse.json({ text });
    }

    if (body.mode === 'pin') {
      const expected = process.env.APP_PIN || '1234';
      return NextResponse.json({ ok: body.pin === expected });
    }

    return NextResponse.json({ error: '잘못된 요청' }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'AI 처리 실패' }, { status: 500 });
  }
}
