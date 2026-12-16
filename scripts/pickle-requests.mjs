// Claude Duet → 피클 요청 칸 (2026-12-16~)
// 옵시디언 `3. Area of Responsibility/AI·HR/Claude 요청/피클 요청.md`의 열린 체크 항목(- [ ])을 피클 브리핑 노트에 싣는다.
//   · 보안이 공개·비식별인 노트만 읽는다 (정리 리포트와 같은 규칙)
//   · 날짜(YYYY-MM-DD)로 시작하는 항목은 14일이 지나면 싣지 않는다
//   · 노트가 없거나 열린 요청이 없으면 아무 구역도 만들지 않는다 (브리핑이 그대로 유지됨)
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const REQUEST_NOTE = ['3. Area of Responsibility', 'AI·HR', 'Claude 요청', '피클 요청.md'];
const MAX_ITEMS = 10, MAX_AGE_DAYS = 14, MAX_LEN = 200;

export function claudeRequestLines(outRoot, now = new Date()) {
  const p = join(outRoot, ...REQUEST_NOTE);
  if (!existsSync(p)) return [];
  const txt = readFileSync(p, 'utf8');
  const fm = (txt.match(/^---\r?\n([\s\S]*?)\r?\n---/) || [])[1] || '';
  if (!['공개', '비식별'].includes((fm.match(/^보안:\s*(\S+)/m) || [])[1])) return [];
  const oldest = new Date(now.getTime() - MAX_AGE_DAYS * 864e5);
  const items = txt.split('\n').map(l => l.trim()).filter(l => /^[-*] \[ \]\s+\S/.test(l))
    .map(l => l.replace(/^[-*] \[ \]\s+/, '').replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, a, b) => b || a))
    .filter(l => { const d = l.match(/^(\d{4}-\d{2}-\d{2})\b/); return !d || new Date(d[1] + 'T23:59:59') >= oldest; })
    .map(l => l.length > MAX_LEN ? l.slice(0, MAX_LEN) + '…' : l);
  if (!items.length) return [];
  return ['## ③-2 Claude Duet 요청', '',
    '> 사용자의 수석비서 Claude(Claude Duet)가 남긴 요청입니다. 브리핑 중 해당 순서에서 처리하거나 사용자에게 물어보고, 결과는 그날 회신(야간 생각 기록·주간 브리핑 회신)에 "Claude 요청 결과:"로 항목마다 한 줄씩 남기세요. 이 노트는 Claude가 관리하므로 직접 고치지 마세요.', '',
    ...items.slice(0, MAX_ITEMS).map(l => `- ${l}`),
    ...(items.length > MAX_ITEMS ? [`- …외 ${items.length - MAX_ITEMS}건`] : []), ''];
}
