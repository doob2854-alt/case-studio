'use client';

import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { Bookmark, ExternalLink, Copy, Check, Sparkles, X, Lock, RefreshCw } from 'lucide-react';

type CaseItem = {
  id?: string;
  prec_id: string;
  case_no: string;
  court: string;
  case_name?: string;
  decision_date?: string;
  category: string;
  hook_title: string;
  summary: string;
  source_url: string;
  raw_text?: string;
  script?: string;
  prompts?: string;
  status: 'saved' | 'passed' | 'scripted' | 'done' | 'longform';
};

const CATEGORIES = [
  { id: 'random', label: '전체 랜덤' },
  { id: 'affair', label: '상간·불륜' },
  { id: 'noise', label: '층간소음' },
  { id: 'lease', label: '임대차·보증금' },
  { id: 'work', label: '직장·갑질' },
];

const STATUS_LABELS: Record<string, string> = {
  saved: '찜',
  scripted: '대본완료',
  done: '업로드완료',
  longform: '롱폼후보',
};

// 대본 스타일을 바꾸고 싶으면 아래 문구만 고치면 됩니다.
function buildScriptRequest(item: CaseItem, text: string) {
  return `아래 실제 판례를 바탕으로 45초 분량의 유튜브 쇼츠 '실화 사연' 대본과 4~6컷 2D 밈 이미지 프롬프트를 작성해줘.

[대본 규칙]
1. 친구에게 털어놓듯 반말 구어체로 작성 (존댓말 금지)
2. 구성: 반복되는 상황 2 : 의외의 행동 3 : 법원 결과 3
3. 특정인 단서(지역·직업·정확한 날짜)와 욕설은 제외하거나 순화
4. 마지막 한 줄은 질문이 아니라 판결을 생활말로 정리
5. 판례에 적힌 사실과 판결 결과만 사용하고, 없는 사건 경위·금액·결과는 지어내지 말 것
6. 대본 아래에 핵심 사실마다 근거가 된 판결문 구절을 짧게 적을 것

[출력 형식]
## 대본
## 컷 프롬프트 (4~6컷, 컷당 한 줄)
## 사실 확인

[사건 정보]
법원·사건번호: ${item.court} ${item.case_no}
사건명: ${item.case_name || '-'}
원문: ${item.source_url}

${text}`;
}

const CARD_COUNT = 5;

// AI 요약이 없는 판례는 사건명과 원문 요지로 보여줍니다.
function toPlainCard(c: any): CaseItem {
  return {
    ...c,
    hook_title: c.case_name || c.case_no,
    summary: c.raw_text.length > 200 ? `${c.raw_text.slice(0, 200)}…` : c.raw_text,
    status: 'saved',
  };
}

export default function Home() {
  const [unlocked, setUnlocked] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');

  const [tab, setTab] = useState<'pick' | 'vault'>('pick');
  const [category, setCategory] = useState('random');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const [candidates, setCandidates] = useState<CaseItem[]>([]);
  const [savedCases, setSavedCases] = useState<CaseItem[]>([]);
  const [excludedIds, setExcludedIds] = useState<string[]>([]);
  const [activeCase, setActiveCase] = useState<CaseItem | null>(null);
  const [fullText, setFullText] = useState('');
  const [fullTextState, setFullTextState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [scriptCopied, setScriptCopied] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (typeof window !== 'undefined' && sessionStorage.getItem('cs_unlocked') === '1') {
      setUnlocked(true);
    }
  }, []);

  useEffect(() => {
    if (unlocked) fetchVault();
  }, [unlocked]);

  // 소재를 열면 판결문 전문을 미리 받아 둡니다(누르는 즉시 복사되도록).
  const activeId = activeCase?.prec_id;
  useEffect(() => {
    if (!activeId) return;
    let cancelled = false;
    setFullText('');
    setFullTextState('loading');
    setScriptCopied(false);
    (async () => {
      try {
        const res = await fetch(`/api/law?id=${encodeURIComponent(activeId)}`);
        const data = await res.json();
        if (!res.ok || !data.full_text) throw new Error(data.error);
        if (cancelled) return;
        setFullText(data.full_text);
        setFullTextState('ready');
      } catch {
        if (!cancelled) setFullTextState('failed');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeId]);

  async function handleUnlock(e: React.FormEvent) {
    e.preventDefault();
    setPinError('');
    const res = await fetch('/api/ai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'pin', pin: pinInput }),
    });
    const data = await res.json();
    if (data.ok) {
      sessionStorage.setItem('cs_unlocked', '1');
      setUnlocked(true);
    } else {
      setPinError('PIN 번호가 일치하지 않습니다.');
    }
  }

  async function fetchVault() {
    const { data, error } = await supabase
      .from('cases')
      .select('*')
      .order('updated_at', { ascending: false });
    if (error) {
      setError(`소재함을 불러오지 못했습니다. (${error.code || ''} ${error.message})`);
      return;
    }
    if (data) {
      setExcludedIds(data.map((d) => d.prec_id));
      setSavedCases(data.filter((d) => d.status !== 'passed'));
    }
  }

  async function handleFetchNew() {
    setLoading(true);
    setError('');
    setCandidates([]);
    try {
      const lawRes = await fetch('/api/law', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category, excludeIds: excludedIds }),
      });
      const lawData = await lawRes.json();
      if (!lawRes.ok) throw new Error(lawData.error || '판례 조회 실패');
      if (!lawData.cases?.length) {
        setError('새로 불러올 판례가 없습니다. 다른 테마를 선택해 주세요.');
        return;
      }

      // AI 요약이 실패해도 판례 원문은 그대로 보여줍니다.
      let merged: CaseItem[] = [];
      let aiError = '';
      try {
        const aiRes = await fetch('/api/ai', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode: 'filter', cases: lawData.cases }),
        });
        const aiData = await aiRes.json();
        if (!aiRes.ok) throw new Error(aiData.error || 'AI 필터링 실패');

        merged = (aiData.results || []).map((r: any) => {
          const origin = lawData.cases.find((c: any) => c.prec_id === String(r.prec_id));
          if (!origin) return null;
          return {
            ...origin,
            hook_title: r.hook_title,
            summary: r.summary,
            status: 'saved',
          };
        }).filter(Boolean);
        if (merged.length === 0) aiError = 'AI가 고른 판례가 없습니다.';
      } catch (err: any) {
        aiError = err.message || 'AI 필터링 실패';
      }

      if (aiError) {
        setError(`AI 요약에 실패해 판례 원문을 그대로 보여드립니다. (${aiError})`);
      }

      // 같은 판례는 한 번만 남기고, AI가 적게 골랐으면 나머지 판례로 채웁니다.
      merged = merged.filter((m, i) => merged.findIndex((x) => x.prec_id === m.prec_id) === i);
      const rest = lawData.cases.filter((c: any) => !merged.some((m) => m.prec_id === c.prec_id));
      setCandidates([...merged, ...rest.map(toPlainCard)].slice(0, CARD_COUNT));
    } catch (err: any) {
      setError(err.message || '오류가 발생했습니다.');
    } finally {
      setLoading(false);
    }
  }

  async function saveDecision(item: CaseItem, status: 'saved' | 'passed') {
    const payload = {
      prec_id: item.prec_id,
      case_no: item.case_no,
      court: item.court,
      case_name: item.case_name || '',
      decision_date: item.decision_date || '',
      category: item.category,
      hook_title: item.hook_title,
      summary: item.summary,
      source_url: item.source_url,
      raw_text: item.raw_text || '',
      status,
      updated_at: new Date().toISOString(),
    };
    const { error } = await supabase.from('cases').upsert(payload, { onConflict: 'prec_id' });
    if (error) {
      alert(`저장하지 못했습니다.\n(${error.code || ''} ${error.message})`);
      return;
    }
    setCandidates((prev) => prev.filter((c) => c.prec_id !== item.prec_id));
    await fetchVault();
  }

  async function updateCase(item: CaseItem, patch: Partial<CaseItem>) {
    const { error } = await supabase
      .from('cases')
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq('prec_id', item.prec_id);
    if (error) {
      alert(`저장하지 못했습니다.\n(${error.code || ''} ${error.message})`);
    } else {
      const updated = { ...item, ...patch };
      setActiveCase(updated);
      setSavedCases((prev) => prev.map((c) => (c.prec_id === item.prec_id ? updated : c)));
    }
  }

  async function copyForScript(item: CaseItem) {
    try {
      await navigator.clipboard.writeText(buildScriptRequest(item, fullText || item.raw_text || item.summary));
      setScriptCopied(true);
      setTimeout(() => setScriptCopied(false), 2000);
    } catch {
      alert('복사하지 못했습니다. 화면을 한 번 누른 뒤 다시 시도해 주세요.');
    }
  }

  function copySource(item: CaseItem) {
    navigator.clipboard.writeText(`${item.court} ${item.case_no}\n${item.source_url}`);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  if (!unlocked) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F2F4F6] px-4">
        <form
          onSubmit={handleUnlock}
          className="w-full max-w-[360px] bg-white rounded-[24px] p-8 shadow-sm text-center"
        >
          <div className="w-12 h-12 rounded-2xl bg-[#E8F3FF] text-[#3182F6] flex items-center justify-center mx-auto mb-4">
            <Lock size={22} />
          </div>
          <h1 className="text-[20px] font-bold text-[#191F28] mb-1">판례 스튜디오</h1>
          <p className="text-[14px] text-[#6B7684] mb-6">4자리 PIN 번호를 입력해 주세요</p>
          <input
            type="password"
            inputMode="numeric"
            maxLength={4}
            value={pinInput}
            onChange={(e) => setPinInput(e.target.value)}
            placeholder="••••"
            className="w-full h-12 rounded-2xl bg-[#F2F4F6] text-center text-[20px] tracking-[0.4em] font-bold text-[#191F28] outline-none focus:ring-2 focus:ring-[#3182F6]"
          />
          {pinError && <p className="text-[13px] text-red-500 mt-2">{pinError}</p>}
          <button
            type="submit"
            className="w-full h-12 mt-4 rounded-2xl bg-[#3182F6] text-white font-semibold text-[15px] hover:bg-[#1B64DA] transition"
          >
            입장하기
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F2F4F6] pb-24">
      <div className="max-w-[560px] mx-auto px-4 pt-6">
        <header className="flex items-center justify-between mb-5">
          <div>
            <h1 className="text-[22px] font-bold text-[#191F28]">판례 스튜디오</h1>
            <p className="text-[13px] text-[#6B7684]">쇼츠 소재 탐색 및 실시간 동기화</p>
          </div>
          <span className="text-[12px] font-semibold px-3 py-1.5 rounded-full bg-white text-[#3182F6]">
            저장 {savedCases.length}건
          </span>
        </header>

        {tab === 'pick' && (
          <div>
            <div className="flex gap-2 overflow-x-auto pb-2 mb-3 no-scrollbar">
              {CATEGORIES.map((c) => (
                <button
                  key={c.id}
                  onClick={() => setCategory(c.id)}
                  className={`shrink-0 px-4 py-2 rounded-full text-[13px] font-semibold transition ${
                    category === c.id
                      ? 'bg-[#191F28] text-white'
                      : 'bg-white text-[#4E5968] hover:bg-[#E5E8EB]'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>

            <button
              onClick={handleFetchNew}
              disabled={loading}
              className="w-full h-14 rounded-[20px] bg-[#3182F6] text-white font-bold text-[16px] flex items-center justify-center gap-2 hover:bg-[#1B64DA] disabled:opacity-60 transition mb-5"
            >
              <RefreshCw size={18} className={loading ? 'animate-spin' : ''} />
              {loading ? '판례 수집 및 AI 필터링 중...' : '새 판례 딸깍 뽑기'}
            </button>

            {error && (
              <div className="bg-white rounded-[20px] p-4 text-[14px] text-[#E11D48] mb-4">
                {error}
              </div>
            )}

            <div className="space-y-3">
              {candidates.map((item) => (
                <div key={item.prec_id} className="bg-white rounded-[24px] p-5 shadow-sm">
                  <div className="flex items-center justify-between text-[12px] text-[#6B7684] mb-2">
                    <span>{item.court} {item.case_no}</span>
                    <a
                      href={item.source_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[#3182F6] font-medium"
                    >
                      원문 <ExternalLink size={12} />
                    </a>
                  </div>
                  <h2 className="text-[18px] font-bold text-[#191F28] mb-2">{item.hook_title}</h2>
                  <p className="text-[14px] text-[#4E5968] leading-relaxed whitespace-pre-line mb-4">
                    {item.summary}
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      onClick={() => saveDecision(item, 'passed')}
                      className="h-11 rounded-2xl bg-[#F2F4F6] text-[#4E5968] font-semibold text-[14px]"
                    >
                      패스
                    </button>
                    <button
                      onClick={() => saveDecision(item, 'saved')}
                      className="h-11 rounded-2xl bg-[#E8F3FF] text-[#3182F6] font-semibold text-[14px]"
                    >
                      소재함에 찜
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'vault' && (
          <div className="space-y-3">
            {savedCases.length === 0 && (
              <div className="bg-white rounded-[24px] p-10 text-center text-[14px] text-[#6B7684]">
                아직 저장된 판례가 없습니다. 뽑기 탭에서 마음에 드는 사건을 찜해 보세요.
              </div>
            )}
            {savedCases.map((item) => (
              <button
                key={item.prec_id}
                onClick={() => setActiveCase(item)}
                className="w-full text-left bg-white rounded-[24px] p-5 shadow-sm hover:ring-2 hover:ring-[#3182F6]/30 transition"
              >
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[12px] text-[#6B7684]">{item.court} {item.case_no}</span>
                  <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-[#F2F4F6] text-[#333D4B]">
                    {STATUS_LABELS[item.status] || item.status}
                  </span>
                </div>
                <h3 className="text-[16px] font-bold text-[#191F28] mb-1">{item.hook_title}</h3>
                <p className="text-[13px] text-[#6B7684] line-clamp-2">{item.summary}</p>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 하단 탭 바 */}
      <nav className="fixed bottom-0 inset-x-0 bg-white border-t border-[#E5E8EB]">
        <div className="max-w-[560px] mx-auto grid grid-cols-2 h-16">
          <button
            onClick={() => setTab('pick')}
            className={`flex flex-col items-center justify-center gap-1 text-[12px] font-semibold ${
              tab === 'pick' ? 'text-[#3182F6]' : 'text-[#8B95A1]'
            }`}
          >
            <Sparkles size={18} />
            판례 뽑기
          </button>
          <button
            onClick={() => setTab('vault')}
            className={`flex flex-col items-center justify-center gap-1 text-[12px] font-semibold ${
              tab === 'vault' ? 'text-[#3182F6]' : 'text-[#8B95A1]'
            }`}
          >
            <Bookmark size={18} />
            내 소재함
          </button>
        </div>
      </nav>

      {/* 상세 / 대본 작업실 시트 */}
      {activeCase && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full max-w-[560px] max-h-[90vh] overflow-y-auto bg-white rounded-t-[28px] sm:rounded-[28px] p-6">
            <div className="flex items-start justify-between mb-3">
              <div>
                <p className="text-[12px] text-[#6B7684] mb-1">
                  {activeCase.court} {activeCase.case_no}
                </p>
                <h2 className="text-[19px] font-bold text-[#191F28]">{activeCase.hook_title}</h2>
              </div>
              <button onClick={() => setActiveCase(null)} className="p-1 text-[#6B7684]">
                <X size={20} />
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5 mb-4">
              {Object.entries(STATUS_LABELS).map(([k, label]) => (
                <button
                  key={k}
                  onClick={() => updateCase(activeCase, { status: k as CaseItem['status'] })}
                  className={`px-3 py-1.5 rounded-full text-[12px] font-semibold ${
                    activeCase.status === k
                      ? 'bg-[#3182F6] text-white'
                      : 'bg-[#F2F4F6] text-[#4E5968]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <p className="text-[14px] text-[#4E5968] bg-[#F9FAFB] rounded-2xl p-4 mb-4 whitespace-pre-line">
              {activeCase.summary}
            </p>

            <div className="flex gap-2 mb-4">
              <button
                onClick={() => copySource(activeCase)}
                className="flex-1 h-11 rounded-2xl bg-[#F2F4F6] text-[#333D4B] font-semibold text-[13px] inline-flex items-center justify-center gap-1.5"
              >
                {copied ? <Check size={15} /> : <Copy size={15} />}
                {copied ? '출처 복사됨' : '출처 복사'}
              </button>
              <a
                href={activeCase.source_url}
                target="_blank"
                rel="noreferrer"
                className="flex-1 h-11 rounded-2xl bg-[#F2F4F6] text-[#333D4B] font-semibold text-[13px] inline-flex items-center justify-center gap-1.5"
              >
                판결문 원문 <ExternalLink size={14} />
              </a>
            </div>

            <button
              onClick={() => copyForScript(activeCase)}
              disabled={fullTextState === 'loading'}
              className="w-full h-12 rounded-2xl bg-[#3182F6] text-white font-semibold text-[14px] mb-2 disabled:opacity-60"
            >
              {fullTextState === 'loading'
                ? '판결문 불러오는 중...'
                : scriptCopied
                  ? '복사됨! AI에 붙여넣으세요'
                  : '판결문 + 대본 지시문 복사'}
            </button>
            {fullTextState === 'failed' && (
              <p className="text-[12px] text-[#E11D48] mb-2">
                판결문 전문을 불러오지 못해 저장된 요지만 복사됩니다.
              </p>
            )}
            <div className="flex gap-2 mb-4">
              {[
                ['Claude 열기', 'https://claude.ai/new'],
                ['Gemini 열기', 'https://gemini.google.com/app'],
              ].map(([label, href]) => (
                <a
                  key={href}
                  href={href}
                  target="_blank"
                  rel="noreferrer"
                  className="flex-1 h-11 rounded-2xl bg-[#E8F3FF] text-[#3182F6] font-semibold text-[13px] inline-flex items-center justify-center gap-1.5"
                >
                  {label} <ExternalLink size={14} />
                </a>
              ))}
            </div>

            <textarea
              value={activeCase.script || ''}
              onChange={(e) => setActiveCase({ ...activeCase, script: e.target.value })}
              onBlur={() =>
                updateCase(activeCase, {
                  script: activeCase.script || '',
                  ...(activeCase.script?.trim() && activeCase.status === 'saved'
                    ? { status: 'scripted' as const }
                    : {}),
                })
              }
              placeholder="AI가 써준 대본을 여기에 붙여넣고 바깥을 클릭하면 자동 저장됩니다."
              className="w-full min-h-[220px] rounded-2xl bg-[#F2F4F6] p-4 text-[13px] leading-relaxed text-[#191F28] outline-none"
            />
          </div>
        </div>
      )}
    </div>
  );
}
