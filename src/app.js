'use strict';

// Fastify 应用工厂：插件注册 / 全局钩子 / 错误处理 / 路由挂载
const path = require('node:path');
const fastify = require('fastify');
const formbody = require('@fastify/formbody');
const staticPlugin = require('@fastify/static');
const viewPlugin = require('@fastify/view');
const ejs = require('ejs');
const secureSession = require('@fastify/secure-session');
const rateLimit = require('@fastify/rate-limit');
const csrfProtection = require('@fastify/csrf-protection');
const multipart = require('@fastify/multipart');

const { config, ROOT, ensureSessionKey, resolveTrustProxy } = require('./config');
const { jsonForScript } = require('./lib/json');
const { createNonce, securityHeaders, isSecureRequest } = require('./lib/security');
const { buildLoggers } = require('./logging');
const i18n = require('./i18n');

// 访问日志脱敏：只记录 pathname + 白名单 query 参数。
// 原实现记录完整 URL（含 query string），历史上已把明文口令（password=…）与
// 一次性 token 写进 logs/access.log；这里改为按白名单保留非敏感参数。
// 注意：keyword / password / token 等可能含敏感内容，一律不记录。
const ACCESS_QUERY_ALLOW = new Set([
  'file', 'part', 'limit', 'offset', 'page', 'scope', 'days', 'context',
  'store', 'state', 'tab', 'sort', 'order', 'type', 'kind', 'group',
]);

function accessUrl(rawUrl) {
  const s = String(rawUrl || '');
  const q = s.indexOf('?');
  if (q === -1) return s;
  const pathname = s.slice(0, q);
  const keep = [];
  try {
    for (const [k, v] of new URLSearchParams(s.slice(q + 1))) {
      if (!ACCESS_QUERY_ALLOW.has(k)) continue;
      keep.push(k + '=' + String(v).slice(0, 160));
    }
  } catch { /* query 非法时只保留 pathname */ }
  return keep.length ? pathname + '?' + keep.join('&') : pathname;
}
const authenticate = require('./hooks/auth');
const auditFn = require('./hooks/audit');
const entitlement = require('./services/entitlement');
const authRoutes = require('./routes/auth');
const pageRoutes = require('./routes/pages');
const dashboardRoutes = require('./routes/dashboard');
const consoleRoutes = require('./routes/console');
const filesRoutes = require('./routes/files');
const editorRoutes = require('./routes/editor');
const logsRoutes = require('./routes/logs');
const settingsRoutes = require('./routes/settings');
const servicesRoutes = require('./routes/services');
const tasksRoutes = require('./routes/tasks');
const netRoutes = require('./routes/net');
const processRoutes = require('./routes/process');
const eventsRoutes = require('./routes/events');
const usersRoutes = require('./routes/users');
const envRoutes = require('./routes/env');
const certRoutes = require('./routes/certs');
const smbRoutes = require('./routes/smb');
const firewallRoutes = require('./routes/firewall');
const powerRoutes = require('./routes/power');
const tpamRoutes = require('./routes/tpam');
const setupRoutes = require('./routes/setup');
const deployRoutes = require('./routes/deploy');
const httpRoutes = require('./routes/http');
const dnsRoutes = require('./routes/dns');
const updatesRoutes = require('./routes/updates');

async function buildApp() {
  const loggers = await buildLoggers(path.join(ROOT, 'logs'));

  // 会话密钥（环境变量 > data/.session-key > 自动生成）
  config.sessionKey = ensureSessionKey(path.join(ROOT, 'data'));

  // 用户文件初始化：种子默认账号 / 明文密码自动迁移
  entitlement.ensure(path.join(ROOT, 'data'), loggers.app);

  const app = fastify({
    loggerInstance: loggers.app,
    // Fastify 5.12 起顶层 disableRequestLogging 已弃用（fastify@6 将移除），改用公开导出的
    // LogController，语义一致：关闭默认请求生命周期日志（防敏感头泄露），access 流仍由 onResponse 钩子写
    logController: new fastify.LogController({ disableRequestLogging: true }),
    trustProxy: resolveTrustProxy(), // 默认只信任本机反代的 X-Forwarded-For（防伪造 IP 绕过限流/审计）
    bodyLimit: 20 * 1024 * 1024, // 编辑器保存 10MB 文本（表单编码会膨胀），留足余量
  });

  // ---- CSP nonce：尽早生成（onRequest 先于插件钩子与 preHandler）----
  // 任何渲染路径（页面 / 登录页 / 错误页）都要用到它，故放在最前面生成。
  app.addHook('onRequest', async (request) => {
    request.nonce = createNonce();
  });

  // ---- 全局装饰 ----
  app.decorate('config', config);
  app.decorate('auditLog', loggers.audit);
  app.decorate('audit', auditFn);

  // 整页渲染辅助：自动注入 csrf / username / role / hostname / i18n
  app.decorateReply('renderPage', function renderPage(view, data = {}) {
    const csrf = this.generateCsrf();
    const username = this.request.session ? this.request.session.get('username') || '' : '';
    const role = this.request.session ? this.request.session.get('role') || 'admin' : 'admin';
    const t = i18n.of(this.request);
    const hostname = require('node:os').hostname(); // 侧边栏展示当前管理目标主机
    // 动态页面禁缓存：防止浏览器启发式缓存把旧版本 HTML（含过期文案）当作当前页
    this.header('Cache-Control', 'no-store, max-age=0');
    return this.view(view, { ...data, csrf, username, role, hostname, t, lang: i18n.detect(this.request), jsonForScript, nonce: this.request.nonce });
  });

  // 写操作守卫：只读账号访问写路由直接 403（错误处理器统一转为 HTMX toast / 错误页）
  app.decorate('assertWritable', function assertWritable(request) {
    if (request.session && request.session.get('role') === 'readonly') {
      throw Object.assign(new Error(i18n.of(request)('common.readonlyDenied')), { statusCode: 403 });
    }
  });

  // ---- 插件 ----
  await app.register(require('@fastify/cookie'));
  await app.register(formbody);
  await app.register(multipart, {
    limits: {
      fileSize: (config.uploadMaxMb || 100) * 1024 * 1024, // 单文件上限
      files: 20,                                           // 单次最多文件数
    },
  });
  await app.register(staticPlugin, {
    root: path.join(ROOT, 'public'),
    prefix: '/static/',
  });
  await app.register(viewPlugin, {
    engine: { ejs },
    root: path.join(ROOT, 'views'),
  });
  await app.register(secureSession, {
    secret: config.sessionKey,
    cookieName: 'wra_session',
    cookie: { path: '/', httpOnly: true, sameSite: 'lax', maxAge: 86400 }, // 24h
  });
  await app.register(rateLimit, { global: false }); // 仅对显式声明的路由限流（/login）
  await app.register(csrfProtection, {
    sessionPlugin: '@fastify/secure-session', // csrf secret 存入会话
    // 优先 HTMX 全局请求头，回退表单隐藏域 _csrf
    getToken: (req) => req.headers['x-csrf-token'] || (req.body && req.body._csrf) || '',
  });
  // csrf-protection 仅暴露钩子函数，需手动挂载；安全方法（GET/HEAD/OPTIONS）不校验
  const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
  app.addHook('preHandler', function csrfGuard(request, reply, done) {
    if (SAFE_METHODS.has(request.method)) return done();
    return app.csrfProtection(request, reply, done);
  });

  // ---- 访问日志（静态资源除外）----
  app.addHook('onResponse', async (request, reply) => {
    if (request.raw.url && request.raw.url.startsWith('/static/')) return;
    loggers.access.info({
      method: request.method,
      url: accessUrl(request.raw.url),
      status: reply.statusCode,
      durationMs: Math.round(reply.elapsedTime),
      username: (request.session && request.session.get('username')) || '-',
      ip: request.ip,
    });
  });

  // ---- 认证钩子（公开路由需在路由 config.public 声明）----
  app.addHook('preHandler', authenticate);

  // i18n：preHandler 阶段统一挂 request.t 并写入 reply.locals（partial 渲染也自动可用）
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
  });

  // ---- 错误处理 ----
  // 生成状态码对应的用户提示（500/403 不泄露内部细节）；固定文案走 i18n，业务动态消息原样返回
  const messageFor = (status, error, t) => {
    if (status === 400) return error && error.message ? error.message : t('error.badRequest');
    if (status === 413) return t('error.tooLarge');
    if (status === 429) return t('error.rateLimited');
    if (status === 403) return t('error.forbidden');
    return status >= 500 ? t('error.server') : t('error.generic');
  };
  // 浏览器整页请求渲染友好错误页；渲染失败兜底纯文本
  const sendErrorPage = (reply, request, status, msg) => {
    try {
      return reply.code(status).renderPage('pages/error', {
        title: `${i18n.of(request)('error.pageTitle')} ${status}`,
        active: '',
        code: status,
        message: msg,
        nonce: request.nonce,
      });
    } catch {
      return reply.type('text/html; charset=utf-8').send(
        `<h1>${status}</h1><p>${msg}</p><p><a href="/dashboard">返回首页</a></p>`
      );
    }
  };

  app.setErrorHandler((error, request, reply) => {
    const status = error.statusCode && error.statusCode >= 400 ? error.statusCode : 500;
    if (status >= 500) {
      app.log.error({ err: error, url: request.raw.url }, '请求处理失败');
    }
    const t = i18n.of(request);
    const msg = messageFor(status, error, t);
    if (request.headers['hx-request']) {
      // HTMX 请求：保持状态码语义，由前端 app.js 读 X-WRA-Error（URL 编码防非法头字符）弹 Toast
      reply.code(status).header('X-WRA-Error', encodeURIComponent(msg));
      return reply.send('');
    }
    // 浏览器导航请求（Accept 含 text/html）→ 友好错误页；其余（API/下载等）→ JSON
    const accept = String(request.headers.accept || '');
    if (accept.includes('text/html')) {
      return sendErrorPage(reply, request, status, msg);
    }
    return reply.code(status).send({ error: msg });
  });

  app.setNotFoundHandler((request, reply) => {
    const t = i18n.of(request);
    if (request.headers['hx-request']) {
      reply.code(404).header('X-WRA-Error', encodeURIComponent(t('error.notFound')));
      return reply.send('');
    }
    const accept = String(request.headers.accept || '');
    if (accept.includes('text/html')) {
      return sendErrorPage(reply, request, 404, t('error.notFoundDetail'));
    }
    return reply.code(404).send({ error: 'Not Found' });
  });

  // ---- 路由 ----
  await app.register(authRoutes);
  await app.register(pageRoutes);
  await app.register(dashboardRoutes);
  await app.register(consoleRoutes);
  await app.register(filesRoutes);
  await app.register(editorRoutes);
  await app.register(logsRoutes);
  await app.register(settingsRoutes);
  await app.register(servicesRoutes);
  await app.register(tasksRoutes);
  await app.register(netRoutes);
  await app.register(processRoutes);
  await app.register(eventsRoutes);
  await app.register(usersRoutes);
  await app.register(envRoutes);
  await app.register(certRoutes);
  await app.register(smbRoutes);
  await app.register(firewallRoutes);
  await app.register(powerRoutes);
  await app.register(tpamRoutes);
  await app.register(setupRoutes);
  await app.register(deployRoutes);
  await app.register(httpRoutes);
  await app.register(dnsRoutes);
  await app.register(updatesRoutes);

  return app;
}

module.exports = { buildApp };
