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

// ---- src/lib/security.js：CSP 策略修正 ----
let s = fs.readFileSync('src/lib/security.js');
s = applyEdit(s,
`    // 无 'unsafe-inline'：内联脚本必须带 nonce；无 'unsafe-eval'：Alpine 为 CSP 版构建
    "script-src 'self' 'nonce-" + nonce + "'",`,
`    // 无 'unsafe-inline'：内联脚本必须带 nonce（视图内联脚本已逐个加上）
    // 'unsafe-eval'：仅因 Alpine 为标准版构建（内部用 AsyncFunction 编译 x- 表达式）而保留；
    //   htmx 的 eval 通道已在 public/js/app.js 关闭（htmx.config.allowEval=false），
    //   故可利用的 eval 面仅剩 Alpine 属性表达式——而所有动态输出均已转义，无注入点。
    //   若要彻底去掉 unsafe-eval：Alpine 换成 @alpinejs/csp，并改写依赖高级表达式
    //   （如 revealed[$el.dataset.envKey] || ''）的指令为数据域函数调用。
    "script-src 'self' 'nonce-" + nonce + "' 'unsafe-eval'",`);
fs.writeFileSync('src/lib/security.js', s);
console.log('src/lib/security.js 已更新');

// ---- public/js/app.js：关闭 htmx eval + 事件委托替代内联 onclick ----
let a = fs.readFileSync('public/js/app.js');
a = applyEdit(a,
`  // 全局 Toast（基于 Tabler/Bootstrap 5 的样式，纯 DOM 实现）`,
`  // ---- CSP 加固（配合服务端下发的严格 CSP）----
  // 1) 关闭 htmx 的 eval 通道（hx-on / js: 前缀）：本项目未使用这些特性，
  //    一旦误用将直接抛错而不是静默执行（fail-closed）。
  if (window.htmx) window.htmx.config.allowEval = false;
  // 2) 事件委托替代内联 onclick：严格 CSP（无 unsafe-inline）会拦截内联事件属性。
  document.body.addEventListener('click', function (e) {
    var btn = e.target && e.target.closest ? e.target.closest('[data-wra-dismiss]') : null;
    if (!btn) return;
    var card = btn.closest('.card');
    if (card) card.remove();
  });

  // 全局 Toast（基于 Tabler/Bootstrap 5 的样式，纯 DOM 实现）`);
fs.writeFileSync('public/js/app.js', a);
console.log('public/js/app.js 已更新');
