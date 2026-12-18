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
let a = fs.readFileSync('src/app.js');

// 1) nonce 在最早阶段（onRequest）生成：保证错误页 / 登录页等任何渲染路径都拿得到
a = applyEdit(a,
`  // ---- 全局装饰 ----`,
`  // ---- CSP nonce：尽早生成（onRequest 先于插件钩子与 preHandler）----
  // 任何渲染路径（页面 / 登录页 / 错误页）都要用到它，故放在最前面生成。
  app.addHook('onRequest', async (request) => {
    request.nonce = createNonce();
  });

  // ---- 全局装饰 ----`);

// 2) renderPage 显式透传 nonce（reply.locals 未就绪时仍有值）
a = applyEdit(a,
  "return this.view(view, { ...data, csrf, username, role, hostname, t, lang: i18n.detect(this.request), jsonForScript });",
  "return this.view(view, { ...data, csrf, username, role, hostname, t, lang: i18n.detect(this.request), jsonForScript, nonce: this.request.nonce });");

// 3) 错误页同样透传
a = applyEdit(a,
`        code: status,
        message: msg,
      });`,
`        code: status,
        message: msg,
        nonce: request.nonce,
      });`);

fs.writeFileSync('src/app.js', a);
console.log('src/app.js 已更新');
