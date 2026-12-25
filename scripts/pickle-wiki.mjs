import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const folders = ['AI 지식·스킬', '부동산 지식', '영어 표현', '운동 지식', '지식 카드'];
const stopWords = new Set('오늘 내일 이번 다음 임박 예정 기한 일정 확인 점검 진행 준비 완료 필요 관련 검토 정리 요약 기록 작업 처리 요청 사용 참고 주요 사항 내용 없음 지남 이상 이하 이내 전에 이후 먼저 다시 함께 직접 있는 하는 했다 한다 있는지 그리고 또는 대한 통해 맞는 가장 하나 여러 가지 등록된 이름 이메일 전화번호 금액 주말 평일 오전 오후 매일 매주 이번주 다음주 시간 결과 발표'.split(' '));
const sentences = new Intl.Segmenter('ko', { granularity: 'sentence' });

function maskSummary(text) {
  return text
    .replace(/((?:이름|성명|담당자|수신인|발신인)\s*[:：]\s*)(?:[가-힣]{2,5}|[A-Z][a-z]+(?: [A-Z][a-z]+){0,2})/g, '$1[이름]')
    .replace(/(?:^|(?<=[^가-힣]))[가-힣]{2,4}(?=\s*(?:님|씨)(?:[은는이가을를과와의도께에]|\s|[,.!?)]|$))/g, '[이름]')
    .replace(/(?:^|(?<=[^가-힣]))[가-힣]{2,4}(?=\s+(?:교수|대표|팀장|부장|과장|위원장|강사|박사|기자)(?:님|[은는이가을를과와의도께에]|\s|[,.!?)]|$))/g, '[이름]')
    .replace(/((?:명단|참석자)\s*[:：]\s*)[^)\n]+(?=\))/g, '$1[이름]')
    .replace(/[\w.%+-]+@[\w.-]+\.[a-z]{2,}/gi, '[이메일]')
    .replace(/(?<!\d)(?:\+82[ .-]?(?:\(0\)[ .-]?)?\d{1,2}|\(0\d{1,2}\)|0\d{1,2})[ .-]?\d{3,4}[ .-]?\d{4}(?!\d)/g, '[전화번호]')
    .replace(/\d+(?:[,.]\d+)*(?:\s*[억천백십만])*(?:\s*\d+(?:[,.]\d+)*(?:\s*[천백십만])*)?\s*원/g, '[금액]');
}

function keywords(text) {
  const t = text.normalize('NFC');
  const ko = t.match(/[가-힣]{2,}/g) || [];
  const en = (t.match(/[A-Za-z][A-Za-z0-9]{2,}/g) || []).map(w => w.toLowerCase());
  return [...new Set([...ko, ...en])].filter(word => !stopWords.has(word));
}

function firstSummary(body) {
  const summary = body.match(/^[ \t]*(?:>[ \t]*)?(?:\*\*)?(?:한 줄 요약|AI 요약|요약)(?:\*\*)?[ \t]*[:：](?:\*\*)?[ \t]*(.+)$/m)?.[1]
    ?? body.match(/^#{2,}[ \t]+(?:한 줄 요약|AI 요약|요약)[ \t]*\n[ \t\n]*(.+)$/m)?.[1]
    ?? body.replace(/^# .+$/m, '').trim().split(/\n[ \t]*\n/)[0];
  const plain = summary
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, target, alias) => alias || target)
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^[ \t]*(?:>|[-*][ \t]+)[ \t]*/gm, '')
    .replace(/\*\*|`/g, '').replace(/\s+/g, ' ').trim();
  return sentences.segment(maskSummary(plain))[Symbol.iterator]().next().value?.segment.trim() || '';
}

export function selectWikiLines(outRoot, items) {
  const taskWords = keywords(items.join('\n'));
  const matches = [];
  for (const folder of taskWords.length ? folders : []) {
    const dir = join(outRoot, '1. Wiki', folder);
    if (!existsSync(dir)) continue;
    for (const note of readdirSync(dir, { withFileTypes: true })) {
      if (!note.isFile() || !note.name.endsWith('.md')) continue;
      const title = note.name.slice(0, -3);
      if (/(?:^|\s)목차$/.test(title)) continue;
      const text = readFileSync(join(dir, note.name), 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
      const front = text.match(/^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/);
      const fields = front?.[1] || '';
      // 피클 브리핑용 노트는 본인 비서만 읽는 개인정보 노트라 개인정보 위키도 포함한다(요점의 이름·연락처·금액은 가림)
      const metadata = [...fields.matchAll(/^(?:aliases|tags):([^\n]*(?:\n[ \t]*-[ \t]+[^\n]*)*)/gm)].map(match => match[1]);
      if (metadata.some(value => /(?:^|[\s,\["'])목차(?=$|[\s,\]"'])/.test(value))) continue;
      const summary = firstSummary(text.slice(front?.[0].length || 0));
      if (!summary) continue;
      const words = new Set(keywords([folder.replace(/ 지식$/, ''), title, ...metadata, summary].join('\n')));
      const wikiWords = [...words];
      const related = taskWords.filter(word => words.has(word) || wikiWords.some(w => w.length >= 3 && word.includes(w)) || (word.length >= 3 && wikiWords.some(w => w.includes(word))));
      // 두 글자 단어 하나만 겹치는 약한 일치는 버린다(예: '예약')
      const topic = folder.replace(/ 지식$/, '');
      const score = related.reduce((n, w) => n + (w.length >= 3 || w === topic || w.includes(topic) ? 2 : 1), 0);
      if (score >= 2) matches.push({ title, summary, related, score });
    }
  }
  matches.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title, 'ko'));
  return matches.length ? matches.slice(0, 2).map(({ title, summary, related }) => {
    const point = summary.length > 120 ? summary.slice(0, 119).trimEnd() + '…' : summary;
    return `- [[${title}]] — ${point} · 관련: ${related.join(', ')}`;
  }) : ['- 오늘 일정과 맞는 위키 글 없음'];
}
