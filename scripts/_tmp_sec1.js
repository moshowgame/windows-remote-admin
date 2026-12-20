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

// ---------- src/app.js ----------
let a = fs.readFileSync('src/app.js');
a = applyEdit(a,
  "const { jsonForScript } = require('./lib/json');",
  "const { jsonForScript } = require('./lib/json');\nconst { createNonce, securityHeaders, isSecureRequest } = require('./lib/security');");
a = applyEdit(a,
`  // i18n：preHandler 阶段统一挂 request.t 并写入 reply.locals（partial 渲染也自动可用）
  app.addHook('preHandler', async (request, reply) => {
    request.t = i18n.of(request);
    reply.locals = { t: request.t, lang: i18n.detect(request), jsonForScript };
  });`,
`  // i18n：preHandler 阶段统一挂 request.t 并写入 reply.locals（partial 渲染也自动可用）
  // 同时生成本次请求的 CSP nonce：视图内联脚本凭此通过严格 CSP（无 unsafe-inline）
  app.addHook('preHandler', async (request, reply) => {
    request.t = i18n.of(request);
    request.nonce = createNonce();
    reply.locals = { t: request.t, lang: i18n.detect(request), jsonForScript, nonce: request.nonce };
  });

  // TLS 下：会话 Cookie 追加 Secure 标志。
  // 明文部署保持原样（不锁死现有 HTTP 环境）；经 TLS 到达时才升级为 Secure。
  app.addHook('preHandler', async (request) => {
    if (!isSecureRequest(request)) return;
    if (request.session && typeof request.session.options === 'function') {
      request.session.options({ secure: true });
    }
  });

  // 安全响应头：CSP（nonce 与本次请求一致）+ nosniff + 禁止 framing + 引用来源策略等。
  // HSTS 仅在确实经 TLS 到达时下发（明文下下发 HSTS 无意义且会误导浏览器）。
  app.addHook('onSend', async (request, reply, payload) => {
    const nonce = request.nonce || (request.nonce = createNonce());
    const headers = securityHeaders(nonce, isSecureRequest(request));
    for (const key of Object.keys(headers)) reply.header(key, headers[key]);
    return payload;
  });`);
fs.writeFileSync('src/app.js', a);
console.log('src/app.js 已更新');

// ---------- src/config.js ----------
let c = fs.readFileSync('src/config.js');
c = applyEdit(c,
  "if (env.WRA_LOG_RETENTION) config.logRetentionDays = num(env.WRA_LOG_RETENTION);",
`if (env.WRA_LOG_RETENTION) config.logRetentionDays = num(env.WRA_LOG_RETENTION);

// 4. HTTPS（可选）：应用自身终结 TLS 时启用。
//    TLS 下限硬编码在 src/lib/security.js（TLS_MIN_VERSION='TLSv1.2'），此处不提供任何调低入口。
//    证书用文件路径指定（.env 里塞 PEM 多行文本不便）：WRA_HTTPS_KEY_FILE / WRA_HTTPS_CERT_FILE
if (!config.https || typeof config.https !== 'object') config.https = {};
const httpsCfg = config.https;
if (httpsCfg.enabled === undefined) httpsCfg.enabled = false;
if (!httpsCfg.keyFile) httpsCfg.keyFile = '';
if (!httpsCfg.certFile) httpsCfg.certFile = '';
if (!httpsCfg.port) httpsCfg.port = 0;
if (env.WRA_HTTPS_ENABLED !== undefined) {
  httpsCfg.enabled = env.WRA_HTTPS_ENABLED === 'true' || env.WRA_HTTPS_ENABLED === '1';
}
if (env.WRA_HTTPS_KEY_FILE) httpsCfg.keyFile = env.WRA_HTTPS_KEY_FILE;
if (env.WRA_HTTPS_CERT_FILE) httpsCfg.certFile = env.WRA_HTTPS_CERT_FILE;
if (env.WRA_HTTPS_PORT) httpsCfg.port = num(env.WRA_HTTPS_PORT);`);
fs.writeFileSync('src/config.js', c);
console.log('src/config.js 已更新');

// ---------- config.default.json ----------
let j = fs.readFileSync('config.default.json');
j = applyEdit(j,
  '  "logRetentionDays": 30,',
`  "logRetentionDays": 30,
  "https": {
    "enabled": false,
    "keyFile": "",
    "certFile": "",
    "port": 0
  },`);
fs.writeFileSync('config.default.json', j);
console.log('config.default.json 已更新');

// ---------- server.js ----------
let s = fs.readFileSync('server.js');
s = applyEdit(s,
  "const { buildApp } = require('./src/app');",
  "const { buildApp } = require('./src/app');\nconst { TLS_MIN_VERSION, TLS_CIPHERS } = require('./src/lib/security');");
s = applyEdit(s,
`async function main() {
  const app = await buildApp();
  try {
    await app.listen({ port: app.config.port, host: '0.0.0.0' });
  } catch (err) {`,
`async function main() {
  const app = await buildApp();
  const listen = { port: app.config.port, host: '0.0.0.0' };
  const httpsCfg = app.config.https || {};
  if (httpsCfg.enabled) {
    // 应用自身终结 TLS：下限硬编码 TLSv1.2 → TLS 1.0/1.1 无法被协商；
    // 证书缺失直接启动失败（fail-closed），绝不带明文回落。
    const keyFile = String(httpsCfg.keyFile || '');
    const certFile = String(httpsCfg.certFile || '');
    if (!keyFile || !certFile) {
      throw new Error('HTTPS 已启用但缺少证书路径（WRA_HTTPS_KEY_FILE / WRA_HTTPS_CERT_FILE）');
    }
    listen.https = {
      key: fs.readFileSync(keyFile),
      cert: fs.readFileSync(certFile),
      minVersion: TLS_MIN_VERSION,
      ciphers: TLS_CIPHERS,
      honorCipherOrder: true,
    };
    if (httpsCfg.port) listen.port = Number(httpsCfg.port);
    console.log(\`[WRA] HTTPS 已启用：TLS 下限 \${TLS_MIN_VERSION}（TLS 1.0/1.1 已禁用），端口 \${listen.port}\`);
  }
  try {
    await app.listen(listen);
  } catch (err) {`);
fs.writeFileSync('server.js', s);
console.log('server.js 已更新');
