// 피클(모바일 AI)이 읽을 "한 주 브리핑용" 요약 노트를 만든다 — 노트 한 장만 읽으면 되도록
//   · 이번 주·지난 주 메모장: 완료 / 할 일 줄 (Memo 자유 메모 본문은 넣지 않음)
//   · 최근 7일 정리 리포트: 한 줄 요약 + 최신 리포트의 다음 기한 (보안이 공개·비식별인 리포트만)
// 구글 캘린더는 피클이 직접 읽는다. 사내전용·개인정보 노트와 수집함(0. Inbox/Inbox_*) 본문은 읽지 않는다.
// 사용: MEMO_PASSWORD=... node scripts/pickle-digest.mjs <vault.json> <옵시디언 저장소 폴더>
import { openSync, readSync, closeSync, readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { webcrypto as crypto } from 'node:crypto';
import { englishBrief } from './english-brief.mjs';
import { selectWikiLines } from './pickle-wiki.mjs';
import { claudeRequestLines } from './pickle-requests.mjs';

const [vaultPath, outRoot] = process.argv.slice(2);
const password = process.env.MEMO_PASSWORD;
if (!vaultPath || !outRoot) { console.error('사용: node pickle-digest.mjs <vault.json> <옵시디언 폴더>'); process.exit(2); }
if (!password) { console.error('MEMO_PASSWORD 시크릿이 없습니다'); process.exit(2); }

const WEEK_START_HOUR = 5, DAYS = 7;
const p2 = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const md = d => `${d.getMonth() + 1}/${d.getDate()}`;
function isoWeek(d = new Date()) {
  const s = new Date(d.getTime() - WEEK_START_HOUR * 36e5);
  const t = new Date(s.getFullYear(), s.getMonth(), s.getDate());
  t.setDate(t.getDate() - ((t.getDay() + 6) % 7) + 3);
  const y = t.getFullYear(), jan4 = new Date(y, 0, 4);
  return `${y}-W${p2(1 + Math.round(((t - jan4) / 864e5 - 3 + ((jan4.getDay() + 6) % 7)) / 7))}`;
}
function weekStart(key) {
  const [y, w] = key.split('-W').map(Number), jan4 = new Date(y, 0, 4);
  const mon = new Date(y, 0, 4 - ((jan4.getDay() + 6) % 7), WEEK_START_HOUR);
  mon.setDate(mon.getDate() + (w - 1) * 7);
  return mon;
}
const weekEnd = key => { const e = weekStart(key); e.setDate(e.getDate() + 7); return e; };

const unb64 = s => Uint8Array.from(Buffer.from(s, 'base64'));
async function openVault(file, pw) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64(file.kdf.salt), iterations: file.kdf.iter }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(file.iv) }, key, unb64(file.ct))));
}
let db;
try { db = await openVault(JSON.parse(readFileSync(vaultPath, 'utf8')), password); }
catch { console.error('복호화 실패: MEMO_PASSWORD가 앱 비밀번호와 같은지 확인하세요'); process.exit(1); }

const now = new Date();
const lines = t => String(t || '').split('\n').map(l => l.trim()).filter(Boolean)
  .map(l => l.replace(/^(?:[-*•]\s+)?(?:\[[ xX\/-]\]\s*)?/, '').replace(/^(?:준비|진행|완료|보류)\s*[:：.\-]?\s+/, '').replace(/^\d+\s*[.)]\s*/, '').trim()).filter(Boolean);   // 번호만 있는 빈 줄은 뺌
const bullet = a => a.length ? a.map(l => `- ${l}`) : ['- 없음'];

/* ── 메모장 ── */
const cur = isoWeek(now), prev = isoWeek(new Date(weekStart(cur).getTime() - 864e5));
function weekBlock(key, title) {
  const w = db.weeks?.[key] || {}, done = lines(w.completed), todo = lines(w.todo);
  const rate = done.length + todo.length ? Math.round(done.length / (done.length + todo.length) * 100) : 0;
  return [`### ${title} · ${key} (${md(weekStart(key))}~${md(weekEnd(key))})`, `완료 ${done.length} · 할 일 ${todo.length} · 완료율 ${rate}%`, '',
    '**완료한 일**', ...bullet(done), '', '**아직 할 일**', ...bullet(todo), ''];
}

/* ── 정리 리포트 (보안이 공개·비식별인 것만) ── */
const frontOf = t => (t.match(/^---\r?\n([\s\S]*?)\r?\n---/) || [])[1] || '';
const plain = s => s.replace(/\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g, '$1');
const repDir = join(outRoot, '3. Area of Responsibility', 'AI·HR', '정리 리포트');
const since = new Date(now); since.setDate(since.getDate() - DAYS); const sinceStr = ymd(since);
const reports = existsSync(repDir) ? readdirSync(repDir).filter(f => /^\d{4}-\d{2}-\d{2} 정리 리포트\.md$/.test(f) && f.slice(0, 10) >= sinceStr).sort() : [];
// 한 줄 요약: 예전 `**한 줄 요약**: …`, 11/9~ `## 한 줄 요약` 다음 줄, 클라우드 정리(11/20~)의 `# 제목` 다음 첫 문단 — 모두 읽음
const oneLine = txt => (txt.match(/^\*\*한 줄 요약\*\*:\s*(.+)$/m) || txt.match(/^## 한 줄 요약[ \t]*\r?\n(?:[ \t]*\r?\n)*(?!#)(.+)$/m) || txt.match(/^# [^\n]*\r?\n(?:[ \t]*\r?\n)*(?![#>|-])(\S.*)$/m) || [])[1];
const sum = [], skipped = [];
let topDue = '', latest = '';
for (const f of reports) {
  const txt = readFileSync(join(repDir, f), 'utf8'), sec = (frontOf(txt).match(/^보안:\s*(\S+)/m) || [])[1];
  if (!['공개', '비식별'].includes(sec)) { skipped.push(f.slice(0, 10)); continue; }
  const one = oneLine(txt);
  if (one) sum.push(`- ${f.slice(5, 10).replace('-', '/')} ${plain(one).trim()}`);
  const top = txt.match(/^## 다음 기한 Top \d+\s*\n([\s\S]*?)(?=^## |\s*$(?![\s\S]))/m);
  if (top) { topDue = plain(top[1]).trim(); latest = f.slice(0, 10); }
}

/* ── ① 오늘 정리 리포트: 한 줄 요약 + 체계 상태 ── */
const secOf = (txt, head) => (txt.match(new RegExp(`^## ${head}[^\\n]*\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, 'm')) || [])[1] || '';
const cut = (s, n) => s.length > n ? s.slice(0, n) + '…' : s;
function todayReport() {
  const f = `${ymd(now)} 정리 리포트.md`, p = join(repDir, f);
  if (!existsSync(p)) return [`- 오늘 정리 리포트가 아직 없음${reports.length ? ` (최신: ${reports[reports.length - 1].slice(0, 10)})` : ''}`];
  const txt = readFileSync(p, 'utf8');
  if (!['공개', '비식별'].includes((frontOf(txt).match(/^보안:\s*(\S+)/m) || [])[1])) return ['- 오늘 리포트는 보안 표시 때문에 싣지 않음'];
  const one = oneLine(txt);
  const sys = secOf(txt, '체계 상태').split('\n').map(l => l.trim()).filter(l => /^[-*]\s/.test(l)).slice(0, 5).map(l => '- ' + cut(plain(l.replace(/^[-*]\s+/, '')), 220));
  const check = secOf(txt, '(?:보류·)?확인 필요').split('\n').map(l => l.trim()).filter(l => /^[-*]\s/.test(l)).slice(0, 5).map(l => '- ' + cut(plain(l.replace(/^[-*]\s+/, '')), 160));
  return [...(one ? [`**요약**: ${plain(one).trim()}`, ''] : []), ...(sys.length ? ['**체계 상태**', ...sys, ''] : []), ...(check.length ? ['**확인 필요**', ...check] : [])];
}

/* ── ② Inbox 할 일: vault-agent 할 일 수집 결과에서 기한 있는 것만 ── */
const digestPath = join(outRoot, '3. Area of Responsibility', '브리핑', '할 일·주요사항.md');
function inboxTodos(wikiItems) {
  if (!existsSync(digestPath)) return ['- 할 일 수집 결과 없음 (vault-agent 할 일 수집이 아직 볼트에 쓰지 않음)'];
  const d = readFileSync(digestPath, 'utf8'), updated = (frontOf(d).match(/^updated:\s*(.+)$/m) || [])[1] || '미확인';
  const tidy = l => cut(plain(l.replace(/^- \[[ xX]\]\s*/, '- ').replace(/ \[\[[^\]]+\]\]/g, '')), 160);
  const head = h => (d.match(new RegExp(`^## ${h}[^\\n]*$`, 'm')) || [''])[0].replace(/^## /, '');
  const items = h => secOf(d, h).split('\n').filter(l => /^- \[/.test(l));
  const urgent = items('🔴'), dated = items('✅').filter(l => / — (D-\d+|\*\*오늘\*\*)/.test(l)).slice(0, 10), overdue = items('⏳');
  wikiItems.push(...[...urgent, ...dated].map(l => plain(l.replace(/^- \[[ xX]\]\s*/, '').replace(/ — (?:D-\d+|\*\*).*$/, '').replace(/ \[\[[^\]]+\]\]/g, ''))));
  return [`자료 기준: ${updated}${updated !== ymd(now) ? ' (오늘 수집 아님)' : ''} · 완료 체크는 메모 앱 기준`, '',
    `**${head('🔴') || '오늘·임박'}**`, ...(urgent.length ? urgent.map(tidy) : ['- 없음']), '',
    `**기한 있는 열린 할 일 (가까운 순 ${dated.length})**`, ...(dated.length ? dated.map(tidy) : ['- 없음']), '',
    ...(overdue.length ? [`**${head('⏳').replace(/ — .*/, '')}** (앞 5개)`, ...overdue.slice(0, 5).map(tidy)] : [])];
}

/* ── ③ AI 작업 남은 일: 진행 중 전부 + 최근 3일 완료 중 남은일 있는 것 (개인정보 기록은 건수만) ── */
const aiDir = join(outRoot, '3. Area of Responsibility', 'AI·HR', 'AI 작업기록');
function loadRecs(dir) {
  const field = (fm, k) => ((fm.match(new RegExp(`^${k}:\\s*(.*)$`, 'm')) || [])[1] || '').trim().replace(/^"(.*)"$/, '$1');
  return readdirSync(dir).filter(f => f.endsWith('.md')).map(f => {
    const fm = frontOf(readFileSync(join(dir, f), 'utf8'));
    return { tool: field(fm, '도구'), st: field(fm, '상태'), task: field(fm, '작업'), next: field(fm, '남은일'), sec: field(fm, '보안'), start: field(fm, '시작'), up: field(fm, '갱신') };
  });
}
function aiWork() {
  const dir = aiDir;
  if (!existsSync(dir)) return ['- 작업기록 폴더 없음'];
  const recs = loadRecs(dir);
  const recent = new Date(now); recent.setDate(recent.getDate() - 3); const recentStr = ymd(recent);
  const openR = recs.filter(r => r.st === '진행 중').sort((a, b) => a.start.localeCompare(b.start));
  const doneR = recs.filter(r => r.st === '완료' && r.next && !/^(없음|-)$/.test(r.next) && r.up.slice(0, 10) >= recentStr).sort((a, b) => b.up.localeCompare(a.up));
  const hidden = [...openR, ...doneR].filter(r => r.sec === '개인정보').length;
  const show = r => r.sec !== '개인정보';
  const day = s => s ? `${+s.slice(5, 7)}/${+s.slice(8, 10)}` : '';
  const o = openR.filter(show).map(r => `- ${r.tool} · ${day(r.start)}~ · ${cut(r.task, 80)}${r.next ? ` → 남은 일: ${cut(r.next, 100)}` : ''}`);
  const dn = doneR.filter(show).slice(0, 10).map(r => `- ${r.tool} · ${day(r.up)} · ${cut(r.task, 60)} → ${cut(r.next, 110)}`);
  return [`**진행 중 ${openR.length}**`, ...(o.length ? o : ['- 없음']), '',
    `**최근 3일 완료 · 남은 일 있음 ${doneR.length}**${doneR.length > 10 ? ' (최신 10개)' : ''}`, ...(dn.length ? dn : ['- 없음']),
    ...(hidden ? ['', `_개인정보 기록 ${hidden}건은 내용 없이 건수만 표시_`] : [])];
}

/* ── ④ Thinking: 메모 앱 이번 주 Thinking 칸 (비었으면 지난 주) ── */
function thinking() {
  const t = k => typeof db.weeks?.[k]?.thinking === 'string' ? db.weeks[k].thinking.trim() : '';
  const key = t(cur) ? cur : t(prev) ? prev : '';
  if (!key) return ['- 이번 주·지난 주 Thinking 없음'];
  const ls = t(key).split('\n').map(l => l.trim()).filter(Boolean);
  return [`${key === cur ? '이번 주' : '지난 주'} · ${key}`, '', ...ls.slice(0, 30).map(l => cut(l, 240)), ...(ls.length > 30 ? [`…외 ${ls.length - 30}줄`] : [])];
}

/* ── 주간 요약 (월요일 아침, 방금 끝난 지난 주 · 별도 노트) ── */
// WEEKLY=1 이면 요일과 상관없이 만든다(시험용)
const WEEKLY_NAME = 'Pickle 주간 요약';
const isWeeklyDay = now.getDay() === 1 || process.env.WEEKLY === '1';
function weeklyNote() {
  const wk = prev, from = ymd(weekStart(wk)), toD = new Date(weekEnd(wk)); toD.setDate(toD.getDate() - 1); const to = ymd(toD);
  const inWeek = s => s && s.slice(0, 10) >= from && s.slice(0, 10) <= to;
  const w = db.weeks?.[wk] || {}, done = lines(w.completed), todo = lines(w.todo);
  const rate = done.length + todo.length ? Math.round(done.length / (done.length + todo.length) * 100) : 0;
  // 정리 리포트: 그 주의 한 줄 요약 + '이번 주 요약'(금요일)
  const reps = existsSync(repDir) ? readdirSync(repDir).filter(f => /^\d{4}-\d{2}-\d{2} 정리 리포트\.md$/.test(f) && inWeek(f)).sort() : [];
  const repLines = [], weekSum = [];
  for (const f of reps) {
    const txt = readFileSync(join(repDir, f), 'utf8');
    if (!['공개', '비식별'].includes((frontOf(txt).match(/^보안:\s*(\S+)/m) || [])[1])) continue;
    const one = (txt.match(/^\*\*한 줄 요약\*\*:\s*(.+)$/m) || txt.match(/^## 한 줄 요약[ \t]*\r?\n(?:[ \t]*\r?\n)*(?!#)(.+)$/m) || [])[1];
    if (one) repLines.push(`- ${f.slice(5, 10).replace('-', '/')} ${cut(plain(one).trim(), 160)}`);
    const ws = secOf(txt, '이번 주 요약').split('\n').map(l => l.trim()).filter(Boolean);
    if (ws.length) weekSum.splice(0, weekSum.length, ...ws.slice(0, 6).map(l => cut(plain(l), 220)));
  }
  // AI 작업: 그 주에 끝낸 것(도구별) + 지금 진행 중
  const recs = existsSync(aiDir) ? loadRecs(aiDir) : [];
  const doneW = recs.filter(r => r.st === '완료' && inWeek(r.up)).sort((a, b) => a.up.localeCompare(b.up));
  const byTool = Object.entries(doneW.reduce((m, r) => (m[r.tool] = (m[r.tool] || 0) + 1, m), {})).map(([t, n]) => `${t} ${n}`).join(' · ');
  const day = s => `${+s.slice(5, 7)}/${+s.slice(8, 10)}`;
  const shown = doneW.filter(r => r.sec !== '개인정보');
  const openR = recs.filter(r => r.st === '진행 중' && r.sec !== '개인정보');
  // 이번 주 기한: 할 일 수집 상태(index.json)에서 내 열린 할 일 중 기한이 오늘~6일 뒤
  const idxPath = join(outRoot, '.noji', 'digest', 'index.json'), today = ymd(now), end = new Date(now); end.setDate(end.getDate() + 6); const endStr = ymd(end);
  const seen = new Set();
  const due = existsSync(idxPath) ? (JSON.parse(readFileSync(idxPath, 'utf8')).items || [])
    .filter(i => i.due && i.due >= today && i.due <= endStr && i.kind !== 'key' && ['open', 'doing'].includes(i.state) && (!i.owner || i.owner === '나'))
    .filter(i => { const k = i.text + '|' + i.due; if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => a.due.localeCompare(b.due)) : null;
  const tk = typeof w.thinking === 'string' ? w.thinking.split('\n').map(l => l.trim()).filter(Boolean) : [];
  return ['---', `생성: ${ymd(now)} ${p2(now.getHours())}:${p2(now.getMinutes())}`, `주: ${wk} (${from} ~ ${to})`, '보안: 개인정보', 'tags: [피클, 주간요약]', '원본: AI 초안 (메모 앱 Actions가 매주 월요일 갱신)', '---', '',
    `# 피클 주간 요약 · ${wk} (${md(weekStart(wk))}~${md(toD)})`, '',
    '> 월요일 아침 브리핑에서 지난 한 주를 돌아보고 이번 주를 예고할 때 읽으세요. 일정은 구글 캘린더를 함께 보세요.', '',
    '## 한 주 숫자', '',
    `- 메모장: 완료 ${done.length} · 남은 할 일 ${todo.length} · 완료율 ${rate}%`,
    `- 정리 리포트: ${reps.length}일 작성`,
    `- AI 작업 완료: ${doneW.length}건${byTool ? ` (${byTool})` : ''} · 지금 진행 중 ${openR.length}건`, '',
    '## 지난 주 완료한 일', '', ...bullet(done), '',
    '## 이번 주로 넘어간 할 일', '', ...bullet(todo), '',
    '## 이번 주 기한 (오늘~6일 뒤)', '', ...(due === null ? ['- 할 일 수집 상태 없음'] : due.length ? due.slice(0, 15).map(i => `- ${md(new Date(i.due + 'T00:00:00'))} ${cut(i.text, 100)} · [${i.source}]`) : ['- 없음']), '',
    ...(weekSum.length ? ['## 정리 리포트 · 이번 주 요약', '', ...weekSum, ''] : []),
    '## 정리 리포트 · 날짜별 한 줄', '', ...(repLines.length ? repLines : ['- 없음']), '',
    '## AI 작업 · 지난 주 끝낸 것', '', ...(shown.length ? shown.slice(-20).map(r => `- ${r.tool} · ${day(r.up)} · ${cut(r.task, 90)}`) : ['- 없음']),
    ...(shown.length > 20 ? [`- …앞의 ${shown.length - 20}건 생략`] : []), ...(doneW.length > shown.length ? [`_개인정보 기록 ${doneW.length - shown.length}건은 건수만_`] : []), '',
    '## AI 작업 · 진행 중', '', ...(openR.length ? openR.map(r => `- ${r.tool} · ${day(r.start)}~ · ${cut(r.task, 90)}`) : ['- 없음']), '',
    '## 지난 주 Thinking', '', ...(tk.length ? tk.slice(0, 40).map(l => cut(l, 240)) : ['- 없음']), ...(tk.length > 40 ? [`…외 ${tk.length - 40}줄`] : []), ''].join('\n');
}

// AI 허브 '조치 필요' — 허브 화면과 같은 규칙(15분마다 모은 status.json의 자동 판정 + 등록부의 기한 안 '직접 할 일'), 2026-11-22
async function hubActions() {
  const OWNER = 'juno99zz-arkt';
  try {
    const [st, reg] = await Promise.all([
      fetch(`https://raw.githubusercontent.com/${OWNER}/agent-hub/refs/heads/status/status.json`).then(r => r.ok ? r.json() : null),
      fetch(`https://raw.githubusercontent.com/${OWNER}/agent-hub/HEAD/registry.json`).then(r => r.ok ? r.json() : null)]);
    if (!st && !reg) return ['- AI 허브 상태를 읽지 못함'];
    const today = ymd(now), items = [];
    if (st && now - new Date(st.generated) > 3 * 3600e3) items.push({ level: 'error', title: `허브 상태 자동 수집 멈춤 (마지막 ${st.generated.slice(5, 16).replace('T', ' ')} UTC)` });
    else if (st) items.push(...(st.actions || []));
    for (const t of (reg && reg.todos) || []) if (!t.until || today < t.until) items.push({ level: 'todo', ...t });
    const order = { error: 0, warn: 1, todo: 2 };
    items.sort((a, b) => (order[a.level] ?? 3) - (order[b.level] ?? 3));
    if (!items.length) return ['- 없음'];
    const tag = { error: '오류', warn: '주의', todo: '직접' };
    return items.slice(0, 8).map(x => `- [${tag[x.level] || x.level}] ${cut(x.title, 90)}${x.detail ? ` — ${cut(x.detail, 110)}` : ''}`)
      .concat(items.length > 8 ? [`- …외 ${items.length - 8}건`] : []);
  } catch { return ['- AI 허브 상태를 읽지 못함']; }
}
/* ── 지식 수확 후보: 일요일 정리 리포트의 후보 구역(2일 안, 비식별 리포트만) — 주간 브리핑에서 번호를 고르게 한다 ── */
function harvestBlock() {
  for (const back of [0, 1]) {
    const d = new Date(now); d.setDate(d.getDate() - back);
    const p = join(repDir, `${ymd(d)} 정리 리포트.md`);
    if (!existsSync(p)) continue;
    const txt = readFileSync(p, 'utf8');
    if (!['공개', '비식별'].includes((frontOf(txt).match(/^보안:\s*(\S+)/m) || [])[1])) continue;
    const m = txt.match(/^## 지식 수확 후보 \(([^)]+)\)[^\n]*\n([\s\S]*?)(?=^## |(?![\s\S]))/m);
    if (m) return [`## ⑥ 지식 수확 후보 (${m[1]})`, '',
      '> 주간 브리핑 끝에 아래 후보를 짧게 읽어 주고, 카드로 남길 것(K)과 위키 글(AI 지식·부동산·영어 표현·운동)에 보강할 것(A)을 번호로 골라 달라고 물어보세요. 답은 "수확 K1 A2"처럼 받고, 주간 브리핑 회신에 원문 그대로 남기세요. 고를 게 없으면 "수확 없음".', '',
      ...m[2].trim().split('\n').map(l => l.replace(/\[\[([^\]|]+)\|?([^\]]*)\]\]/g, (_, a, b) => b || a)), ''];
  }
  return [];
}
/* ── PC 동기화 멈춤 감지: PC 옵시디언 Git의 마지막 "vault backup:" 커밋이 72시간 넘게 없으면 맨 위에 경고 (2026-12-08~) ── */
function pcSyncLines() {
  try {
    const t = Number(execFileSync('git', ['-C', outRoot, 'log', '-1', '--grep=^vault backup:', '--format=%ct'], { encoding: 'utf8' }).trim());
    if (!t) return [];
    const h = (now - t * 1000) / 36e5, d = new Date(t * 1000);
    if (h <= 72) return [];
    return [`> ⚠️ **PC 볼트 동기화 멈춤 의심**: PC 옵시디언에서 마지막으로 올라온 백업이 ${md(d)} ${p2(d.getHours())}:${p2(d.getMinutes())} (${Math.floor(h / 24)}일 전)입니다. 브리핑 맨 처음에 알리고, PC에서 옵시디언을 열어 Git 동기화 오류·충돌을 확인해 달라고 전하세요. 그동안 PC에만 있는 노트(야간 생각 기록 등)는 클라우드 정리·지식 수확에 들어가지 않습니다. 여행 등으로 PC를 켜지 않았다면 무시해도 됩니다.`, ''];
  } catch (e) { console.log('PC 동기화 확인 실패:', e.message.split('\n')[0]); return []; }
}
const pcLines = pcSyncLines();
const harvestLines = harvestBlock();
const hubLines = await hubActions();
const requestLines = claudeRequestLines(outRoot, now);
const englishLines = englishBrief(outRoot, now);
const wikiItems = topDue.split('\n').filter(l => /^\s*(?:[-*]\s+|\d+[.)]\s+)/.test(l));
const inboxLines = inboxTodos(wikiItems);
const wikiLines = selectWikiLines(outRoot, wikiItems);

let out = ['---', `생성: ${ymd(now)} ${p2(now.getHours())}:${p2(now.getMinutes())}`, `기간: ${sinceStr} ~ ${ymd(now)}`, '보안: 개인정보', 'tags: [피클]', '원본: AI 초안 (메모 앱 Actions가 매일 갱신)', '---', '',
  '# 피클 브리핑용 요약', '',
  ...(isWeeklyDay ? [`> **오늘은 주간 요약도 있습니다**: 같은 폴더의 \`${WEEKLY_NAME}.md\`(${prev})를 함께 읽고, 브리핑 끝에 지난 주 돌아보기와 이번 주 기한을 덧붙이세요.`, ''] : []),
  ...pcLines,
  `> 이 노트 하나와 **구글 캘린더**(지난 7일·다음 7일)를 읽고 브리핑하세요. 순서: ① 오늘 정리 리포트 → ② 할 일 → 오늘 참고할 위키(할 일과 관련된 내 위키 요점, 필요할 때 한 줄로) → ③ AI 작업 남은 일 → ③-1 자동화 조치 필요${requestLines.length ? ' → ③-2 Claude Duet 요청' : ''} → ④ Thinking${englishLines.length ? ' → ⑤ 전화영어 복습' : ''}${harvestLines.length ? ' → ⑥ 지식 수확 후보(주간 브리핑 때 번호 고르기)' : ''} → 메모장·기한. 개인정보 노트 본문은 넣지 않았고, 할 일과 Thinking${englishLines.length ? '·전화영어 복습' : ''}은 사용자 본인 기록입니다.`, '',
  '## ① 오늘 정리 리포트', '', ...todayReport(), '',
  '## ② 할 일 (기한 있는 것)', '', ...inboxLines, '',
  '## 오늘 참고할 위키', '', ...wikiLines, '',
  '## ③ AI 작업 남은 일', '', ...aiWork(), '',
  '## ③-1 자동화 조치 필요 (AI 허브)', '', '> 오류·주의가 있으면 먼저 말하고, [직접] 항목은 사용자가 할 일로 전하세요.', '', ...hubLines, '',
  ...requestLines,
  '## ④ Thinking', '', ...thinking(), '',
  ...englishLines,
  ...harvestLines,
  '## 이번 주 · 지난 주 메모장', '', ...weekBlock(cur, '이번 주'), ...weekBlock(prev, '지난 주'),
  '## 최근 7일 정리 리포트 요약', '', ...(sum.length ? sum : ['- 읽을 수 있는 리포트 없음']), '',
  ...(topDue ? [`## 다가오는 기한 (${latest} 리포트 기준)`, '', topDue, ''] : []),
  ...(skipped.length ? [`_보안 표시가 없어 건너뛴 리포트: ${skipped.join(', ')}_`, ''] : [])].join('\n');

// NoJI 자동화 주간 점검(vault-agent, 금요일 저녁)이 남긴 피클 보고 — 8일 안의 것만 싣는다
const auditPath = join(outRoot, '3. Area of Responsibility', 'AI·HR', 'NoJI 주간 점검', '피클 보고.md');
if (existsSync(auditPath)) {
  const audit = readFileSync(auditPath, 'utf8');
  const day = (frontOf(audit).match(/^날짜:\s*(\d{4}-\d{2}-\d{2})/m) || [])[1];
  if (day && (now - new Date(day + 'T00:00:00')) / 864e5 <= 8)
    out += `\n\n## NoJI 자동화 주간 점검 (${day})\n\n> 이 구역이 새로 바뀐 날에는 브리핑 맨 앞에서 먼저 보고하세요.\n\n` +
      audit.replace(/^---[\s\S]*?---\s*/, '').split('\n').slice(0, 40).join('\n');
}

// 카톡 주간 보고: 전용 폴더에서 날짜가 7일 이내인 비식별 입력만 포함한다.
const kdir = join(outRoot, '3. Area of Responsibility', 'AI·HR', '카톡 주간 보고');
if (existsSync(kdir)) {
  const name = readdirSync(kdir).filter(n => /^\d{4}-W\d{2} 피클 입력\.md$/.test(n)).sort().at(-1);
  if (name) {
    const file = join(kdir, name), wk = name.slice(0,8);
    const fd = openSync(file, 'r'); const h = Buffer.alloc(1024); let len;
    try { len = readSync(fd,h,0,h.length,0); } finally { closeSync(fd); }
    const head = h.subarray(0,len).toString('utf8').match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
    const day = head?.[1].match(/^날짜: (\d{4}-\d{2}-\d{2})\r?$/m)?.[1];
    const age = day ? (now - new Date(day + 'T00:00:00')) / 864e5 : NaN;
    const att = wk + ' 카톡 주간 보고 상세.txt';
    if (head && /^보안: 비식별\r?$/m.test(head[1]) && age>=0 && age<8 && existsSync(join(kdir,att))) {
      const full = readFileSync(file,'utf8');
      if (full.startsWith(head[0]) && full.includes('![[' + att + ']]')) out += '\n\n## 카톡 주간 보고 (' + day + ')\n\n' + full.slice(head[0].length).trim() + '\n\n상세 파일 위치: AI·HR/카톡 주간 보고/' + att + ' (OneDrive). 사용자에게 보고할 때 위 텍스트와 상세 파일을 함께 전달하고, 첨부가 불가능하면 미첨부라고 표시한다.\n';
    }
  }
}

const dir = join(outRoot, '3. Area of Responsibility', 'AI·HR');
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, 'Pickle 브리핑용.md'), out);
console.log(`작성: 3. Area of Responsibility/AI·HR/Pickle 브리핑용.md (메모 ${cur}·${prev}, 리포트 ${sum.length}건)`);
if (isWeeklyDay) {
  writeFileSync(join(dir, `${WEEKLY_NAME}.md`), weeklyNote());
  console.log(`작성: 3. Area of Responsibility/AI·HR/${WEEKLY_NAME}.md (${prev})`);
}
