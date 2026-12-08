// 영어 공부 기록부 — 피클 밤 루틴 기록(0. Inbox/Inbox_thinking/YYYY-MM-DD_야간-생각-기록.md)의 영어 공부 시간 한 줄만 모아
// `3. Area of Responsibility/전화영어/영어 공부 기록.md`를 매일 통째로 다시 만든다. 다른 본문은 읽어 옮기지 않는다.
// 사용: node scripts/english-log.mjs <옵시디언 저장소 폴더>
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const [root] = process.argv.slice(2);
if (!root) { console.error('사용: node english-log.mjs <옵시디언 폴더>'); process.exit(2); }
const src = join(root, '0. Inbox', 'Inbox_thinking');
const outPath = join(root, '3. Area of Responsibility', '전화영어', '영어 공부 기록.md');
const DOW = '일월화수목금토';
const defaultGoal = date => (date < '2026-11-21' ? 20 : 30);   // 11/21부터 사용자 요청으로 30분

function parseEnglish(txt, date) {
  const line = txt.split(/\r?\n/).find(l => /^\s*-\s*\*\*영어( 공부)?\*\*\s*:/.test(l));
  const row = txt.split(/\r?\n/).find(l => /^\|\s*영어\s*\|\s*\d+\s*분/.test(l));
  if (!line && !row) return null;
  const s = (line || row).replace(/\*\*/g, '');
  const body = line ? s.replace(/^\s*-\s*영어( 공부)?\s*:\s*/, '') : s;
  const m = body.match(/(\d+)\s*분/);
  const min = /^\s*(오늘\s*)?(미수행|안\s*함)/.test(body) || !m ? 0 : Number(m[1]);
  const g = body.match(/목표\s*(\d+)\s*분/);
  return { date, min, goal: g ? Number(g[1]) : defaultGoal(date) };
}

if (!existsSync(src)) { console.log('영어 기록: 밤 루틴 폴더 없음'); process.exit(0); }
const rows = readdirSync(src).filter(f => /^\d{4}-\d{2}-\d{2}_야간-생각-기록\.md$/.test(f)).sort()
  .map(f => parseEnglish(readFileSync(join(src, f), 'utf8'), f.slice(0, 10))).filter(Boolean);

const months = [...new Set(rows.map(r => r.date.slice(0, 7)))].sort().reverse();
const stat = rs => {
  const total = rs.reduce((a, r) => a + r.min, 0), hit = rs.filter(r => r.min >= r.goal).length, short = rs.reduce((a, r) => a + Math.max(r.goal - r.min, 0), 0);
  return { n: rs.length, total, hit, short, avg: rs.length ? Math.round(total / rs.length) : 0 };
};
const out = [
  '---', '보안: 비식별', '원본: 자동 집계 (memo-app english-log, 매일 06:23)', 'tags: [영어, 전화영어, OPIc, 피클루틴]', '---', '',
  '# 영어 공부 기록', '',
  '> 피클 밤 루틴(22:30)에서 답한 영어 공부 시간을 야간 기록에서 모아 **매일 새로 만든다**. 이 노트를 직접 고치면 다음 실행에 덮어쓴다 — 고칠 것은 그날 야간 기록에서 고친다.',
  '> 밤 루틴 기록이 없거나 영어 답이 없는 날은 표에 없다(안 한 날과 구분되지 않음). 목표는 11/20까지 20분, 11/21부터 30분.', '',
  '## 월별 요약', '', '| 달 | 기록일 | 총 시간 | 하루 평균 | 목표 달성일 | 목표 대비 모자란 시간 |', '|---|---|---|---|---|---|',
  ...months.map(m => { const s = stat(rows.filter(r => r.date.startsWith(m))); return `| ${m} | ${s.n}일 | ${s.total}분 | ${s.avg}분 | ${s.hit}/${s.n}일 | ${s.short}분 |`; }), '',
  ...months.flatMap(m => ['## ' + m, '', '| 날짜 | 요일 | 시간 | 목표 | 결과 | 출처 |', '|---|---|---|---|---|---|',
    ...rows.filter(r => r.date.startsWith(m)).map(r => `| ${r.date} | ${DOW[new Date(r.date + 'T00:00:00Z').getUTCDay()]} | ${r.min}분 | ${r.goal}분 | ${r.min >= r.goal ? '달성' : r.min ? `-${r.goal - r.min}분` : '안 함'} | [[${r.date}_야간-생각-기록]] |`), '']),
  '## 함께 보는 곳', '- 영어 지식: [[영어 표현 목차]] · 통화 복습: [[전화영어 복습 모음]]', ''].join('\n');

if (existsSync(outPath) && readFileSync(outPath, 'utf8') === out) console.log(`영어 기록: 변경 없음 (${rows.length}일)`);
else { writeFileSync(outPath, out); console.log(`영어 기록: ${rows.length}일, ${months.length}개월`); }
