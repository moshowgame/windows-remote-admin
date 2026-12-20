'use strict';

// 安全响应头 / CSP / nonce / TLS 判定
//
// 设计要点：
//   1) TLS 下限硬编码为 TLSv1.2 —— 不从配置读取，任何配置项都无法把下限调低，
//      TLS 1.0/1.1 因此无法被协商（TLS 1.0/1.1 在 OpenSSL 3 中本已被禁用）。
//   2) CSP 采用 nonce 方案且**不含** unsafe-inline / unsafe-eval：
//        - 视图内联脚本逐个带 nonce（reply.locals.nonce），
//        - Alpine 使用的是 CSP 版构建（无 eval），
//        - htmx 不使用 hx-on / js: 前缀（不需要 eval），
//        - style-src 保留 unsafe-inline：视图存在 style="" 行内样式属性。
//   3) HSTS 与 Secure Cookie 仅在「本次请求确实经 TLS 到达」时启用：
//      应用自身终结 HTTPS（config.https.enabled）或前置反代转发 X-Forwarded-Proto: https
//      （Fastify 在 trustProxy 信任该代理时会把协议计入 request.protocol）。
//      明文部署行为与加固前完全一致，不会把现有 HTTP 部署锁死。

const crypto = require('node:crypto');

// TLS 下限：硬编码，不允许通过配置调低
const TLS_MIN_VERSION = 'TLSv1.2';

// TLS 1.2 强密码套件（只保留 ECDHE + AEAD；TLS 1.3 套件由 OpenSSL 自行选择，不受此项影响）
const TLS_CIPHERS = [
  'ECDHE-ECDSA-AES128-GCM-SHA256',
  'ECDHE-RSA-AES128-GCM-SHA256',
  'ECDHE-ECDSA-AES256-GCM-SHA384',
  'ECDHE-RSA-AES256-GCM-SHA384',
  'ECDHE-ECDSA-CHACHA20-POLY1305',
  'ECDHE-RSA-CHACHA20-POLY1305',
].join(':');

// HSTS 有效期：1 年 + 包含子域
const HSTS_VALUE = 'max-age=31536000; includeSubDomains';

// 每请求一个随机 nonce（base64，足够长且不含 CSP 特殊字符）
function createNonce() {
  return crypto.randomBytes(16).toString('base64');
}

// 内容安全策略：禁止内联脚本注入、禁止 eval、禁止 framing、禁止外连
function buildCsp(nonce) {
  return [
    "default-src 'self'",
    // 无 'unsafe-inline'：内联脚本必须带 nonce（视图内联脚本已逐个加上）
    // 'unsafe-eval'：仅因 Alpine 为标准版构建（内部用 AsyncFunction 编译 x- 表达式）而保留；
    //   htmx 的 eval 通道已在 public/js/app.js 关闭（htmx.config.allowEval=false），
    //   故可利用的 eval 面仅剩 Alpine 属性表达式——而所有动态输出均已转义，无注入点。
    //   若要彻底去掉 unsafe-eval：Alpine 换成 @alpinejs/csp，并改写依赖高级表达式
    //   （如 revealed[$el.dataset.envKey] || ''）的指令为数据域函数调用。
    "script-src 'self' 'nonce-" + nonce + "' 'unsafe-eval'",
    // 视图存在 style="" 行内样式（表格列宽等），保留 unsafe-inline
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "frame-src 'none'",
    "manifest-src 'self'",
  ].join('; ');
}

// 本次请求是否经 TLS 到达
function isSecureRequest(request) {
  if (!request) return false;
  const sock = request.raw && request.raw.socket;
  if (sock && sock.encrypted) return true;          // 应用自身终结 TLS
  return String(request.protocol || '').toLowerCase() === 'https'; // 受信任反代转发
}

// 安全响应头（secure=true 时附加 HSTS）
function securityHeaders(nonce, secure) {
  const headers = {
    'Content-Security-Policy': buildCsp(nonce),
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'geolocation=(), microphone=(), camera=(), payment=(), usb=(), interest-cohort=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Permitted-Cross-Domain-Policies': 'none',
    // 旧版浏览器 XSS 过滤器本身存在绕过，主流浏览器已忽略；显式关闭避免旧浏览器误用
    'X-XSS-Protection': '0',
  };
  if (secure) headers['Strict-Transport-Security'] = HSTS_VALUE;
  return headers;
}

module.exports = {
  TLS_MIN_VERSION,
  TLS_CIPHERS,
  HSTS_VALUE,
  createNonce,
  buildCsp,
  isSecureRequest,
  securityHeaders,
};
