'use strict';

// 冒烟测试：不绑定端口，用 fastify inject() 遍历全部页面与关键接口。
// 用途：依赖升级 / 大版本迁移后的回归验证（仓库此前没有任何测试）。
// 用法：npm run smoke   —— 退出码 0 = 全部通过，1 = 有失败
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const CRED = path.join(ROOT, 'data', 'entitlement.csv');
const BACKUP = CRED + '.smoke-backup';

// buildApp 会调用 entitlement.ensure()，可能把明文账号迁移为 bcrypt。
// 测试期间备份、结束后按字节还原，不改动运维数据。
const hasCred = fs.existsSync(CRED);
if (hasCred) fs.copyFileSync(CRED, BACKUP);

const { buildApp } = require('../src/app');

const PAGES = [
  '/dashboard', '/console', '/files', '/editor', '/logs', '/services', '/tasks',
  '/net', '/process', '/events', '/users', '/env', '/certs', '/smb', '/firewall',
  '/power', '/tpam', '/setup', '/deploy', '/http', '/dns', '/updates', '/settings',
];

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail: detail || '' });
  process.stdout.write((ok ? '  PASS  ' : '  FAIL  ') + name + (detail ? '  [' + detail + ']' : '') + '\n');
}

function cookieOf(res) {
  const sc = res.headers['set-cookie'];
  if (!sc) return '';
  return (Array.isArray(sc) ? sc : [sc]).map((c) => c.split(';')[0]).join('; ');
}

async function main() {
  const app = await buildApp();

  // 1) 未登录应被拦截
  let res = await app.inject({ method: 'GET', url: '/dashboard' });
  check('未登录访问 /dashboard 被重定向', res.statusCode === 302 && String(res.headers.location || '').indexOf('/login') >= 0, 'status=' + res.statusCode);

  // 2) 登录页 + 取 CSRF
  res = await app.inject({ method: 'GET', url: '/login' });
  let cookie = cookieOf(res);
  const m = res.body.match(/hx-headers='([^']*)'/);
  check('GET /login 渲染', res.statusCode === 200 && !!m, 'status=' + res.statusCode);
  if (!m) throw new Error('无法从登录页提取 CSRF token');
  const csrf = JSON.parse(m[1])['X-CSRF-Token'];

  // 3) 登录
  res = await app.inject({
    method: 'POST', url: '/login',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-csrf-token': csrf, cookie },
    payload: 'username=admin&password=admin123&_csrf=' + encodeURIComponent(csrf),
  });
  cookie = cookieOf(res) || cookie;
  check('POST /login 成功', res.statusCode === 303, 'status=' + res.statusCode);

  // 4) 全部页面渲染
  for (const p of PAGES) {
    const r = await app.inject({ method: 'GET', url: p, headers: { cookie } });
    const body = r.body || '';
    const broken = body.indexOf('Internal Server Error') >= 0 || body.indexOf('error.server') >= 0;
    check('GET ' + p, r.statusCode === 200 && !broken, 'status=' + r.statusCode);
  }

  // 5) JSON 数据块：可解析 + 已转义（防 </script> 闭合）
  const kw = '</scr' + 'ipt><script>alert(1)</scr' + 'ipt>';
  for (const p of ['/env?kw=', '/certs?kw=', '/logs?keyword=']) {
    const r = await app.inject({ method: 'GET', url: p + encodeURIComponent(kw), headers: { cookie } });
    const raw = (r.body || '').indexOf('</scr' + 'ipt><script>alert(1)') >= 0;
    check('JSON 块未闭合注入 ' + p.split('?')[0], !raw, raw ? '存在原始 </script>' : '');
  }
  const rEnv = await app.inject({ method: 'GET', url: '/env', headers: { cookie } });
  const blk = (rEnv.body || '').match(/<script type="application\/json" id="env-data">([\s\S]*?)<\/script>/);
  let parsed = false;
  if (blk) { try { JSON.parse(blk[1]); parsed = true; } catch (e) { parsed = false; } }
  check('env-data JSON 可被 JSON.parse 解析', parsed);

  // 6) 静态资源
  for (const s of ['/static/css/app.css', '/static/js/app.js', '/static/js/htmx.min.js']) {
    const r = await app.inject({ method: 'GET', url: s });
    check('GET ' + s, r.statusCode === 200, 'status=' + r.statusCode);
  }

  // 7) 打包下载（实打实地跑 archiver → readdir-glob → minimatch 链路）
  const zipRoot = path.join(require('node:os').tmpdir(), 'wra-smoke-' + process.pid);
  fs.mkdirSync(path.join(zipRoot, 'sub'), { recursive: true });
  fs.writeFileSync(path.join(zipRoot, 'a.txt'), 'hello smoke', 'utf8');
  fs.writeFileSync(path.join(zipRoot, 'sub', 'b.txt'), 'nested', 'utf8');
  const rz = await app.inject({ method: 'GET', url: '/files/download-zip?paths=' + encodeURIComponent(zipRoot), headers: { cookie } });
  const zipBody = rz.rawPayload || Buffer.from(rz.body || '');
  const isZip = zipBody.length > 4 && zipBody[0] === 0x50 && zipBody[1] === 0x4b;
  check('GET /files/download-zip 返回合法 zip', rz.statusCode === 200 && isZip, 'status=' + rz.statusCode + ' bytes=' + zipBody.length + (isZip ? '' : ' 非PK头'));
  fs.rmSync(zipRoot, { recursive: true, force: true });

  // 8) archiver 适配层：v8(ESM 类) 与 v7(CJS 工厂) 两种形态都要能构造
  const archiverLib = require('../src/lib/archiver');
  const v8Factory = archiverLib.pickZipFactory({ ZipArchive: function (o) { this.o = o; } });
  const v7Factory = archiverLib.pickZipFactory({ default: function (fmt, o) { return { fmt: fmt, o: o }; } });
  const v8Inst = v8Factory ? v8Factory({ zlib: { level: 5 } }) : null;
  const v7Inst = v7Factory ? v7Factory({ zlib: { level: 5 } }) : null;
  check('archiver 适配：v8 ESM ZipArchive 形态', !!v8Inst);
  check('archiver 适配：v7 CJS 工厂形态', !!v7Inst && v7Inst.fmt === 'zip');

  // 9) 404 处理（已登录时才轮到 notFoundHandler；未登录会先被认证钩子 302 到 /login）
  const r404 = await app.inject({ method: 'GET', url: '/no-such-page-xyz', headers: { cookie } });
  check('未知路径返回 404', r404.statusCode === 404, 'status=' + r404.statusCode);

  // 10) 日志轮转：pino-roll v4 文件名 <base>.<日期>.<N>.log + 内容确实落盘
  //     （用真实 logs 目录验证：应用启动时已按新命名建好三个流）
  const ymd = (() => { const d = new Date(); const p = (n) => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); })();
  const logDir = path.join(ROOT, 'logs');
  const logFiles = fs.existsSync(logDir) ? fs.readdirSync(logDir) : [];
  const pickLog = (base) => logFiles.find((n) => n.indexOf(base + '.' + ymd + '.') === 0 && n.slice(-4) === '.log');
  const appLog = pickLog('app');
  const accessLog = pickLog('access');
  check('日志文件名带日期段 ' + ymd, !!appLog, logFiles.join(','));
  check('访问日志独立成文件', !!accessLog);
  if (appLog) {
    // 冒烟只跑 buildApp()，应用级日志器本身没有输出；这里显式写一行证明 app 流真的落盘
    app.log.info('smoke-app-log-line');
    await new Promise((r) => setTimeout(r, 300));
    const appTxt = fs.readFileSync(path.join(logDir, appLog), 'utf8');
    check('应用日志内容已落盘', appTxt.indexOf('smoke-app-log-line') >= 0);
    check('默认请求日志保持关闭', appTxt.indexOf('incoming request') < 0 && appTxt.indexOf('request completed') < 0);
  }
  if (accessLog) {
    check('访问日志含请求记录', fs.readFileSync(path.join(logDir, accessLog), 'utf8').indexOf('/dashboard') >= 0);
  }

  // 11) 安全响应头与 CSP（XSS / 点击劫持 / MIME 嗅探 / TLS 下限）
  // 未登录访问 /login：拿到的是登录页本身（已登录会 302），且 CSRF 写入会话会下发会话 Cookie
  const sec = await app.inject({ method: 'GET', url: '/login' });
  const csp = String(sec.headers['content-security-policy'] || '');
  check('下发 CSP 且 script-src 含 nonce', /script-src[^;]*'nonce-[^']+'/.test(csp), csp.slice(0, 100));
  check('CSP script-src 不含 unsafe-inline', !/script-src[^;]*unsafe-inline/.test(csp));
  const nonceM = csp.match(/'nonce-([^']+)'/);
  const inlineM = [...String(sec.body).matchAll(/<script nonce="([^"]+)"/g)].map((x) => x[1]);
  check('内联脚本 nonce 与 CSP 一致', !!nonceM && inlineM.length > 0 && inlineM.every((x) => x === nonceM[1]), 'inline=' + inlineM.length);
  check('X-Content-Type-Options: nosniff', sec.headers['x-content-type-options'] === 'nosniff');
  check('X-Frame-Options: DENY', sec.headers['x-frame-options'] === 'DENY');
  check('Referrer-Policy: no-referrer', sec.headers['referrer-policy'] === 'no-referrer');
  check('明文响应不下发 HSTS', !sec.headers['strict-transport-security']);
  check('页面无内联 onclick', !/onclick=/.test(String(sec.body)));
  const sc = String(sec.headers['set-cookie'] || '');
  check('会话 Cookie HttpOnly + SameSite=Lax', /HttpOnly/i.test(sc) && /SameSite=Lax/i.test(sc));
  check('明文下会话 Cookie 不带 Secure', !/;\s*Secure/i.test(sc));
  const securityLib = require('../src/lib/security');
  check('TLS 下限为 TLSv1.2', securityLib.TLS_MIN_VERSION === 'TLSv1.2', securityLib.TLS_MIN_VERSION);
  check('TLS 套件仅 ECDHE + AEAD', securityLib.TLS_CIPHERS.split(':').every((c) => c.startsWith('ECDHE') && (c.includes('GCM') || c.includes('CHACHA20'))));
  await app.close();
}

main()
  .then(() => {
    const failed = results.filter((x) => !x.ok);
    process.stdout.write('\n共 ' + results.length + ' 项，通过 ' + (results.length - failed.length) + '，失败 ' + failed.length + '\n');
    return failed.length ? 1 : 0;
  })
  .catch((e) => {
    console.error('SMOKE 异常：', e && e.stack ? e.stack : e);
    return 1;
  })
  .then((code) => {
    if (hasCred && fs.existsSync(BACKUP)) {
      fs.copyFileSync(BACKUP, CRED);
      fs.unlinkSync(BACKUP);
    }
    setTimeout(() => process.exit(code), 200);
  });