'use strict';
const fs = require('node:fs');
const path = require('node:path');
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
const T = (f) => fs.readFileSync(path.join(__dirname, f), 'utf8');

// ---- README ----
let m = fs.readFileSync('README.md');
m = applyEdit(m,
  '| 供应链与外带 | Tabler / HTMX / 图标字体全部本地化，运行期零外网请求，收窄供应链攻击与数据外带面 |',
  T('_tmp_readme_table.txt'));
m = applyEdit(m,
  '### 上线加固建议（建议）',
  T('_tmp_readme_sec.txt') + '### 上线加固建议（建议）');
m = applyEdit(m,
  '## 反向代理（HTTPS / SSE）\n\n建议置于 Nginx / Caddy 等反代之后终结 HTTPS。SSE（日志实时监控）需要关闭代理缓冲：',
  T('_tmp_readme_proxy.txt'));
fs.writeFileSync('README.md', m);
console.log('README.md 已更新');

// ---- scripts/smoke.js ----
let s = fs.readFileSync('scripts/smoke.js');
s = applyEdit(s, '  await app.close();', T('_tmp_smoke_sec.txt') + '  await app.close();');
fs.writeFileSync('scripts/smoke.js', s);
console.log('scripts/smoke.js 已更新');
