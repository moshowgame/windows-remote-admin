'use strict';

// pino 三流日志：app（控制台彩色 + 文件）/ audit（仅文件）/ access（仅文件）
// 按天轮转，保留 config.logRetentionDays 天；审计行格式对齐旧版（本地时间字符串 + 大写级别）
const fs = require('node:fs');
const path = require('node:path');
const pino = require('pino');
const pretty = require('pino-pretty');
const roll = require('pino-roll');
const { config } = require('./config');

// 本地时间 "yyyy-MM-dd HH:mm:ss.SSS"
function localTimestamp() {
  const d = new Date();
  const pad = (n, w = 2) => String(n).padStart(w, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

// pino-roll v4 返回 Promise，需 await
//
// v4 相对 v2 有两处语义变化（均已实测确认）：
//   1) 轮转文件名由 <base>.log.N 变为 <base>.<日期>.<N>.log（如 app.2026-12-18.1.log）。
//      不带日期段时，跨天重启会把两天的日志写进同一个文件，故显式指定 dateFormat。
//   2) limit.count 只统计「本次进程创建」的文件，跨进程重启后旧日志不再被清理；
//      removeOtherLogFiles:true 才会按目录内全部同格式文件执行保留策略。
//      该选项只匹配 <base>.<日期>.<N>.log，旧版 <base>.log.N 与其它流的文件不会被误删。
// limit.count 必须 ≥ 1（pino-roll 会校验并抛错导致启动失败），保留天数配 0 时按 1 处理。
async function rollStream(file) {
  return roll({
    file,
    frequency: 'daily',
    dateFormat: 'yyyy-MM-dd',
    limit: {
      count: Math.max(1, Number(config.logRetentionDays) || 1),
      removeOtherLogFiles: true,
    },
    mkdir: true,
  });
}

async function buildLoggers(logDir) {
  fs.mkdirSync(logDir, { recursive: true });

  // 公共行格式：time 在最前，level 为大写字符串，去掉 pid/hostname
  const ts = () => `,"time":"${localTimestamp()}"`;
  const formatters = { level: (label) => ({ level: label.toUpperCase() }) };
  const base = null;

  // app 流：控制台（pino-pretty 彩色）+ logs/app.<日期>.<N>.log
  const prettyStream = pretty({
    colorize: true,
    translateTime: false,
    ignore: 'pid,hostname',
    messageFormat: '{msg}',
  });
  const app = pino(
    { level: 'info', timestamp: ts, formatters, base },
    pino.multistream([
      { stream: prettyStream },
      { stream: await rollStream(path.join(logDir, 'app.log')) },
    ])
  );

  // audit 流：仅 logs/audit.<日期>.<N>.log
  const audit = pino(
    { level: 'info', timestamp: ts, formatters, base },
    await rollStream(path.join(logDir, 'audit.log'))
  );

  // access 流：仅 logs/access.<日期>.<N>.log
  const access = pino(
    { level: 'info', timestamp: ts, formatters, base },
    await rollStream(path.join(logDir, 'access.log'))
  );

  return { app, audit, access };
}

module.exports = { buildLoggers };
