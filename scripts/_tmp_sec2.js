'use strict';
// 视图 CSP 加固：内联可执行脚本统一加 nonce；移除内联事件处理器
const fs = require('node:fs');
const path = require('node:path');

const VIEWS = path.join(__dirname, '..', 'views');
const JS_TYPES = new Set(['module', 'text/javascript', 'application/javascript', 'text/ecmascript', 'application/ecmascript']);

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith('.ejs')) out.push(p);
  }
  return out;
}

let touched = 0, scripts = 0;
for (const file of walk(VIEWS)) {
  const src = fs.readFileSync(file, 'utf8');
  const re = /<script(s[^>]*)?>/gi;
  let out = '';
  let last = 0;
  let m;
  let changed = false;
  while ((m = re.exec(src)) !== null) {
    const attrs = m[1] || '';
    const isExternal = /\bsrc\s*=/i.test(attrs);
    const typeM = attrs.match(/\btype\s*=\s*["']?([^"'\s>]+)/i);
    const isData = typeM && !JS_TYPES.has(typeM[1].toLowerCase());
    out += src.slice(last, m.index);
    if (!isExternal && !isData) {
      out += '<script nonce="<%= nonce %>"' + attrs + '>';
      scripts++;
      changed = true;
    } else {
      out += m[0];
    }
    last = m.index + m[0].length;
  }
  out += src.slice(last);
  if (changed) {
    fs.writeFileSync(file, out, 'utf8');
    touched++;
  }
}
console.log('已为 ' + scripts + ' 个内联脚本加 nonce，涉及 ' + touched + ' 个模板');

// 内联事件处理器 → data 属性 + 事件委托（严格 CSP 下 onclick 会被拦截）
const tc = path.join(VIEWS, 'partials', 'task-card.ejs');
let t = fs.readFileSync(tc, 'utf8');
const before = t;
t = t.replace(
  'onclick="this.closest(\'.card\').remove()"',
  'data-wra-dismiss="1"'
);
if (t === before) throw new Error('task-card.ejs 未找到内联 onclick');
fs.writeFileSync(tc, t, 'utf8');
console.log('task-card.ejs: 内联 onclick → data-wra-dismiss');
