'use strict';
const fs = require('node:fs');
function applyEdit(buf, oldStr, newStr) {
  const variants = [oldStr, oldStr.replace(/\r\n/g, '\n').replace(/\n/g, '\r\n'), oldStr.replace(/\r\n/g, '\n')];
  let idx = -1, used = null;
  for (const v of variants) { const i = buf.indexOf(v, 0, 'utf8'); if (i !== -1) { idx = i; used = v; break; } }
  if (idx === -1) throw new Error('未找到: ' + oldStr.slice(0, 70));
  let eol = '\n';
  const nl = buf.indexOf(10, idx + Buffer.byteLength(used, 'utf8'));
  if (nl !== -1 && nl > 0 && buf[nl - 1] === 13) eol = '\r\n';
  const rep = Buffer.from(newStr.replace(/\r\n/g, '\n').replace(/\n/g, eol), 'utf8');
  return Buffer.concat([buf.slice(0, idx), rep, buf.slice(idx + Buffer.byteLength(used, 'utf8'))]);
}
const OLD = "  const sec = await app.inject({ method: 'GET', url: '/login', headers: { cookie } });";
const NEW = [
  "  // 未登录访问 /login：拿到的是登录页本身（已登录会 302），且 CSRF 写入会话会下发会话 Cookie",
  "  const sec = await app.inject({ method: 'GET', url: '/login' });"
].join("\n");
let s = fs.readFileSync('scripts/smoke.js');
s = applyEdit(s, OLD, NEW);
fs.writeFileSync('scripts/smoke.js', s);
console.log('scripts/smoke.js 已修正');
