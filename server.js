'use strict';

// 入口：构建应用并监听端口
const path = require('node:path');
const fs = require('node:fs');

// ★ .env 必须早于业务模块加载：src/config.js 在「模块求值期」读取 process.env，
//   若 .env 在 require('./src/app') 之后才载入，WRA_PORT / WRA_PATH_WHITELIST /
//   WRA_LOG_RETENTION / WRA_BOOT_TIMEOUT_MS 等 9 项配置会全部静默失效（无任何报错）。
//   loadDotenv 是函数声明（已提升），此处调用安全。
const envLoaded = loadDotenv(path.join(__dirname, '.env'));
if (envLoaded > 0) console.log(`[WRA] 已从程序目录加载 .env（${envLoaded} 个变量）`);

const gate = require('./src/boot-gate');
const { buildApp } = require('./src/app');
const { TLS_MIN_VERSION, TLS_CIPHERS } = require('./src/lib/security');

// 加载程序目录下的 .env（与启动时的工作目录无关）。
// 语义：不覆盖已存在的环境变量——外部注入（shell export / NSSM AppEnvironmentExtra）优先于 .env。
function loadDotenv(file) {
  if (!fs.existsSync(file)) return 0;
  // 支持 UTF-8 BOM、CRLF/LF；KEY=VALUE，忽略空行与 # 注释行，兼容 "export KEY=" 前缀与行内注释
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  let count = 0;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    let key = line.slice(0, eq).trim();
    if (key.startsWith('export ')) key = key.slice(7).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = line.slice(eq + 1).trim();
    if (/^['"]/.test(value)) {
      // 带引号：取首个成对引号内的内容，其余（含行内注释）丢弃
      const end = value.indexOf(value[0], 1);
      if (end > 0) value = value.slice(1, end);
    } else {
      const hash = value.indexOf(' #');
      if (hash > -1) value = value.slice(0, hash).trim();
    }
    if (process.env[key] === undefined) {
      process.env[key] = value;
      count++;
    }
  }
  return count;
}

async function main() {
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
    console.log(`[WRA] HTTPS 已启用：TLS 下限 ${TLS_MIN_VERSION}（TLS 1.0/1.1 已禁用），端口 ${listen.port}`);
  }
  try {
    await app.listen(listen);
  } catch (err) {
    app.log.error(err, '启动失败');
    throw err; // 交由启动门卫处理（部署验证模式下触发自动回滚）
  }
}

// 启动门卫：data/deploy-pending.json 存在时进入验证模式，首次启动失败自动回滚到部署前备份
gate.run(main);
