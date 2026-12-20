'use strict';

// 日志监控路由：文件扫描（通配/天数过滤）+ 尾部内容（关键词高亮）+ SSE 实时跟踪
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { ROOT } = require('../config');
const filesystem = require('../services/filesystem');
const { PathError, resolveUserPath, sizeText, timeText } = filesystem;

// HTML 转义（先转义再做关键词高亮，避免注入）
function esc(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// 关键词高亮：按原始文本定位（不区分大小写，与 grep 保持一致），再逐段转义，避免破坏 HTML 实体
function highlightLine(raw, keyword) {
  const text = String(raw == null ? '' : raw);
  const kw = String(keyword || '');
  if (!kw) return esc(text);
  const re = new RegExp(escapeRegExp(kw), 'gi');
  let out = '';
  let last = 0;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (m[0].length === 0) { re.lastIndex++; continue; }
    out += esc(text.slice(last, m.index)) + `<mark>${esc(m[0])}</mark>`;
    last = m.index + m[0].length;
  }
  return out + esc(text.slice(last));
}

function levelOfLine(raw) {
  const m = /\b(TRACE|DEBUG|INFO|WARN|WARNING|ERROR|FATAL|CRITICAL)\b/i.exec(String(raw || ''));
  if (!m) return '';
  const level = m[1].toLowerCase();
  return level === 'warning' ? 'warn' : level;
}

function lineHtml(raw, keyword) {
  const level = levelOfLine(raw);
  return `<div class="log-line${level ? ` log-lvl-${level}` : ''}" data-lvl="${level}">${highlightLine(raw, keyword)}</div>`;
}

// 读取 [end - 512KB, end) 窗口并返回最后 maxLines 行的高亮 HTML。
// 返回 before = 窗口内第一个完整行的起始字节偏移（0 表示已到文件头），
// 作为 /logs/history 向上翻页的游标 —— 大日志（百 MB/GB 级）按需回溯，绝不整读文件。
async function readWindow(file, end, keyword, maxLines = 500) {
  const st = await fsp.stat(file);
  if (!Number.isFinite(end) || end <= 0) return { html: '', before: 0, hasMore: false };
  end = Math.min(end, st.size);
  const start = Math.max(0, end - 512 * 1024);
  const readStart = start > 0 ? start - 1 : 0; // 多读 1 字节判断窗口起点是否在行边界
  const fh = await fsp.open(file, 'r');
  let text;
  try {
    const buf = Buffer.alloc(end - readStart);
    await fh.read(buf, 0, buf.length, readStart);
    text = buf.toString('utf8');
  } finally {
    await fh.close().catch(() => {});
  }

  // 对齐到第一个完整行：窗口起点前一字节不是换行 → 起点在半行中间，跳过该半行
  let aligned = readStart;
  if (readStart > 0) {
    if (text[0] === '\n' || text[0] === '\r') {
      aligned = start;
    } else {
      const m = /(\r\n|\r|\n)/.exec(text);
      if (!m) return { html: '', before: readStart, hasMore: true }; // 整窗一条巨行：跳过本轮继续向前
      aligned = readStart + m.index + m[1].length;
    }
  }
  if (aligned > readStart) text = text.slice(aligned - readStart);

  const lines = text.split(/\r\n|\r|\n/);
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  const page = lines.slice(-maxLines);
  return {
    html: page.map((l) => lineHtml(l, keyword)).join(''),
    before: aligned,
    hasMore: aligned > 0,
  };
}

// 兼容旧名：读取文件尾部窗口
async function tailHtml(file, keyword, maxLines = 500) {
  const st = await fsp.stat(file);
  return readWindow(file, st.size, keyword, maxLines);
}

// grep 模式：全文搜索当前文件，抓出所有包含关键字的行（含前/后 context 行上下文）。
// 性能：indexOf 驱动 —— 整块一次 toLowerCase 后顺序定位命中，仅命中行附近做行切分；
//       非命中行不触碰字符串 API（旧逐行正则 + 逐行 toLowerCase 在大文件上 CPU 高一个数量级）。
// 预算：单请求最多扫 256MB / 8s（先到先停；游标精确到已消费行末，前端自动续批拿全量）。
// 游标：字节精确（按已消费文本实测字节数），续扫无重复无遗漏；上下文组重叠自动合并（组间 {skip:N}）。
// 输出：MAX_OUT 后静默（matches 仍计数），truncated=true 提示前端「仅显示部分结果」。
// 返回 { segments: [{t, m} | {skip}], next, hasMore, matches, scanned, endReached, size, mtimeMs, truncated, elapsedMs }
async function scanGrep(file, { keyword, context = 5, limit = 50, start = 0 }) {
  const CHUNK = 4 * 1024 * 1024;        // 单块读取 4MB
  const MAX_BUDGET = 256 * 1024 * 1024; // 单请求扫描预算（GB 级文件约 4~5 批拿全）
  const MAX_MS = 8000;                  // 单请求时间预算
  const MAX_OUT = 512 * 1024;           // 输出预算：超出后静默（游标仍精确推进）
  const MAX_LINE = 2000;                // 单行上限：防止「超长无换行行」绕过 MAX_OUT 预算
                                     // （100MB 单行 → 响应体 100MB，JSON.stringify 时内存再翻倍）

  const st = await fsp.stat(file);
  const lowerKw = String(keyword || '').toLowerCase();
  const segments = [];
  let prevLines = [];                // 跨块前上下文：上一块末尾 context 行 [{ no, t }]
  let offset = start;
  let lineNo = 0;                    // 已完整消费的全局行数
  let groupEnd = 0;                  // 活动上下文组的结束行号
  let lastEnd = 0;                   // 最后输出的绝对行号
  let matches = 0;
  let scanned = 0;
  let outBytes = 0;
  let muted = false;
  let next = start;
  const started = Date.now();

  // 统一输出：自动补组间省略提示；重复/回退行丢弃（上下文重叠去重）；超预算静默
  const emit = (no, t, m) => {
    if (no <= lastEnd) return;
    if (lastEnd > 0 && no > lastEnd + 1) {
      segments.push({ skip: no - lastEnd - 1 });
      outBytes += 32;
    }
    if (!muted) {
      const line = t.length > MAX_LINE ? t.slice(0, MAX_LINE) + '…' : t;
      segments.push({ t: line, m });
      outBytes += Buffer.byteLength(line) + 8;
      if (outBytes > MAX_OUT) muted = true;
    }
    lastEnd = no;
  };

  // [from, to) 内的换行数（行号计数用）
  const countNl = (s, from, to) => {
    let n = 0, p = from;
    while (p < to) {
      const q = s.indexOf('\n', p);
      if (q === -1 || q >= to) break;
      n++;
      p = q + 1;
    }
    return n;
  };

  const fh = await fsp.open(file, 'r');
  try {
    let carry = '';
    scan:
    while (offset < st.size && scanned < MAX_BUDGET) {
      if (Date.now() - started > MAX_MS) break; // 时间预算：游标已精确，可续扫
      const len = Math.min(CHUNK, st.size - offset);
      const buf = Buffer.alloc(len);
      await fh.read(buf, 0, len, offset);
      scanned += len;
      const chunkStart = offset;
      offset += len;
      const chunkStr = buf.toString('utf8');
      const text = carry + chunkStr;
      const lowerText = text.toLowerCase();
      carry = '';

      // 全局行号缓存（双向单调：前/后小步移动均廉价）
      let cIdx = 0, cNo = 0;
      const lineNoAt = (idx) => { // idx 为某行行首 → 该行全局行号
        let n = cNo, p;
        if (idx >= cIdx) {
          p = cIdx;
          while (true) {
            const q = text.indexOf('\n', p);
            if (q === -1 || q >= idx) break;
            n++;
            p = q + 1;
          }
        } else {
          p = idx;
          while (true) {
            const q = text.indexOf('\n', p);
            if (q === -1 || q >= cIdx) break;
            n--;
            p = q + 1;
          }
        }
        cIdx = idx;
        cNo = n;
        return lineNo + n + 1;
      };

      let procEnd = 0; // 本块已解决到的行末字符索引（exclusive）

      // ---- 块首：补上一块遗留的 after-ctx（行号 lineNo+1..groupEnd，须为本块完整行）----
      if (groupEnd > lineNo) {
        let p = 0;
        for (let no = lineNo + 1; no <= groupEnd; no++) {
          const nl = text.indexOf('\n', p);
          if (nl === -1) break; // 未完行，留待下一块
          emit(no, text.slice(p, nl).replace(/\r$/, ''), false);
          procEnd = nl + 1;
          p = nl + 1;
        }
      }

      // ---- 命中驱动扫描：indexOf 顺序定位，仅命中行附近切行 ----
      let pos = 0;
      let limitBreak = false;
      while (matches < limit) {
        const h = lowerText.indexOf(lowerKw, pos);
        if (h === -1) break;
        pos = h + Math.max(lowerKw.length, 1);
        const ls = text.lastIndexOf('\n', h - 1) + 1; // 命中行行首
        const nl = text.indexOf('\n', h);
        if (nl === -1 && offset < st.size) {
          // 命中行跨块未完整：整行留作 carry，下次从该行行首继续
          carry = text.slice(ls);
          procEnd = ls;
          break;
        }
        const lineEnd = nl === -1 ? text.length : nl;
        if (lineEnd + 1 <= procEnd) continue; // 同一行的后续命中
        const hitNo = lineNoAt(ls);
        const t = text.slice(ls, lineEnd).replace(/\r$/, '');

        // 前置上下文：先跨块 prevLines（较旧行），再本块文本内回走（较新行）
        // 注意：回走是降序取行，必须收集后升序 emit，否则会被 emit 的去重卫兵误丢
        const needFrom = Math.max(1, hitNo - context);
        for (const pl of prevLines) {
          if (pl.no > lastEnd && pl.no >= needFrom) emit(pl.no, pl.t, false);
        }
        {
          const back = [];
          let s = ls;
          for (let k = 1; k <= context; k++) {
            if (s <= 0) break;
            const pnl = text.lastIndexOf('\n', s - 2);
            if (pnl === -1) break;
            const s2 = pnl + 1;
            const no = hitNo - k;
            if (no <= lastEnd || no < needFrom) break;
            back.push({ no, t: text.slice(s2, s).replace(/\r$/, '') });
            s = s2;
          }
          for (let i = back.length - 1; i >= 0; i--) emit(back[i].no, back[i].t, false);
        }

        matches++;
        emit(hitNo, t, true);
        groupEnd = hitNo + context;
        procEnd = Math.max(procEnd, lineEnd + 1);

        // 后置上下文：从命中行末向后补（本块内完整行；跨块部分由下一块块首补）
        {
          let p2 = lineEnd + 1;
          for (let k = 1; k <= context; k++) {
            const no = hitNo + k;
            if (no > groupEnd) break;
            const nl2 = text.indexOf('\n', p2);
            if (nl2 === -1) break;
            emit(no, text.slice(p2, nl2).replace(/\r$/, ''), false);
            procEnd = Math.max(procEnd, nl2 + 1);
            p2 = nl2 + 1;
          }
        }

        if (matches >= limit) { limitBreak = true; break; }
      }

      // ---- 块尾游标推进 ----
      if (limitBreak) {
        // limit 中断：精确停在最后已解决行末，余下文本下次续扫
        next = chunkStart + Buffer.byteLength(text.slice(0, procEnd), 'utf8');
        carry = text.slice(procEnd);
        lineNo += countNl(text, 0, procEnd);
        break scan;
      }
      if (matches < limit) {
        // 本块所有完整行均已解决（命中 / 上下文 / 无关行），推进到最后一行行末
        const lastNl = text.lastIndexOf('\n');
        if (lastNl !== -1) procEnd = Math.max(procEnd, lastNl + 1);
      }
      next = chunkStart + Buffer.byteLength(text.slice(0, procEnd), 'utf8');
      carry = text.slice(procEnd);
      lineNo += countNl(text, 0, procEnd);

      // 跨块前上下文窗口：本块末尾最后 context 个完整行
      {
        const tmp = [];
        let end = procEnd;
        for (let k = 1; k <= context; k++) {
          if (end <= 0) break;
          const pnl = text.lastIndexOf('\n', end - 2);
          if (pnl === -1) break;
          const s2 = pnl + 1;
          tmp.push({ no: lineNo - k + 1, t: text.slice(s2, end).replace(/\r$/, '') });
          end = s2;
        }
        tmp.reverse();
        prevLines = tmp;
      }

      if (carry && offset >= st.size) {
        // 文件末尾的最后一行（无换行符）：按完整行处理
        const t = carry.replace(/\r$/, '');
        const hit = t.toLowerCase().includes(lowerKw);
        const finalNo = lineNo + 1;
        const needFrom = Math.max(1, finalNo - context);
        for (const pl of prevLines) {
          if (pl.no > lastEnd && pl.no >= needFrom) emit(pl.no, pl.t, false);
        }
        if (hit) matches++;
        emit(finalNo, t, hit);
        carry = '';
        next = offset; // 已扫到文件尾
      }
    }
  } finally {
    await fh.close().catch(() => {});
  }

  return {
    segments,
    next,
    hasMore: next < st.size,
    matches,
    scanned,
    endReached: next >= st.size,
    size: st.size,          // 前端进度条用
    mtimeMs: st.mtimeMs,    // 超龄提示用
    truncated: muted,       // 命中过多仅展示部分
    elapsedMs: Date.now() - started,
  };
}

// 通配符 → 正则（* / ? ）
function globToRegex(pattern) {
  const s = String(pattern || '*').replace(/[.+^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${s.replace(/\*/g, '[^\\\\/]*').replace(/\?/g, '.')}$`, 'i');
}

function normalizeDays(v) {
  const n = parseInt(v, 10);
  if (!Number.isFinite(n) || n < 1) return 7;
  return Math.min(n, 365);
}

// 递归扫描日志文件：深度 5 / 总数 200 / mtime 过滤，按修改时间倒序
async function scanLogFiles({ dir, pattern, days, limit = 200 }) {
  const re = globToRegex(pattern);
  const since = Date.now() - days * 86400000;
  const out = [];

  async function walk(d, depth) {
    if (depth > 5 || out.length >= limit) return;
    let entries;
    try {
      entries = await fsp.readdir(d, { withFileTypes: true });
    } catch {
      return; // 目录不可读直接跳过
    }
    for (const e of entries) {
      if (out.length >= limit) return;
      const full = path.join(d, e.name);
      if (e.isDirectory()) {
        await walk(full, depth + 1);
        continue;
      }
      if (!e.isFile() || !re.test(e.name)) continue;
      try {
        const st = await fsp.stat(full);
        if (st.mtimeMs < since) continue;
        out.push({
          path: full,
          name: e.name,
          dir: d,
          sizeText: sizeText(st.size),
          mtimeMs: st.mtimeMs,
          mtimeText: timeText(st.mtime),
        });
      } catch {
        // 忽略无法 stat 的文件
      }
    }
  }

  await walk(dir, 0);
  out.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return out.slice(0, limit);
}

module.exports = async function logsRoutes(app) {
  // 监控页
  app.get('/logs', async (request, reply) => {
    const q = request.query;
    const dir = q.dir ? resolveUserPath(q.dir, path.join(ROOT, 'logs')) : path.join(ROOT, 'logs');
    // pino-roll 按天轮转后活动文件带日期与 .N 后缀（如 app.2026-12-18.1.log），默认需覆盖
    const pattern = String(q.pattern || '*.log*');
    const days = normalizeDays(q.days);
    const keyword = String(q.keyword || '');
    const files = await scanLogFiles({ dir, pattern, days });

    let file = null;
    if (q.file) {
      const full = resolveUserPath(q.file);
      const st = await fsp.stat(full).catch(() => null);
      file = st && !st.isDirectory() ? full : null;
    }
    if (!file && files.length > 0) file = files[0].path;
    const tail = file ? await tailHtml(file, keyword) : { html: '', before: 0, hasMore: false };

    return reply.renderPage('pages/logs', {
      title: request.t('logs.title'),
      active: 'logs',
      dir,
      pattern,
      days,
      keyword,
      files,
      file,
      linesHtml: tail.html,
      before: tail.before,
      autoPick: false,
    });
  });

  // 文件列表片段（扫描按钮触发；autoPick 自动加载首个文件内容）
  app.get('/logs/files', async (request, reply) => {
    const q = request.query;
    const dir = resolveUserPath(q.dir, path.join(ROOT, 'logs'));
    const pattern = String(q.pattern || '*.log*');
    const days = normalizeDays(q.days);
    const keyword = String(q.keyword || '');
    const files = await scanLogFiles({ dir, pattern, days });
    const file = files.length > 0 ? files[0].path : null;
    return reply.view('partials/log-file-list', { files, file, keyword, autoPick: true });
  });

  // 内容片段（尾部 + 高亮 + SSE 挂载点）
  app.get('/logs/content', async (request, reply) => {
    const full = resolveUserPath(request.query.file);
    const st = await fsp.stat(full).catch(() => null);
    if (!st || st.isDirectory()) throw new PathError(request.t('logs.fileNotFound'));
    const keyword = String(request.query.keyword || '');
    const tail = await tailHtml(full, keyword);
    return reply.view('partials/log-content', { file: full, keyword, linesHtml: tail.html, before: tail.before, hasMore: tail.hasMore });
  });

  // 向上翻页：按字节游标 before 读取更早的 500 行（大日志按需回溯，O(1) 内存）
  app.get('/logs/history', async (request, reply) => {
    const full = resolveUserPath(request.query.file);
    const st = await fsp.stat(full).catch(() => null);
    if (!st || st.isDirectory()) throw new PathError(request.t('logs.fileNotFound'));
    const keyword = String(request.query.keyword || '');
    const before = parseInt(request.query.before, 10) || 0;
    const r = await readWindow(full, before, keyword);
    return reply.view('partials/log-history', {
      file: full,
      keyword,
      linesHtml: r.html,
      before: r.before,
      hasMore: r.hasMore,
    });
  });

  // grep 模式：全文件流式扫描，返回匹配行 + 前/后各 context 行（JSON，前端渲染）
  // start 为字节游标：结果超过 limit 时精确停在匹配行末，继续扫描无重复无遗漏
  app.get('/logs/grep', async (request, reply) => {
    const full = resolveUserPath(request.query.file);
    const st = await fsp.stat(full).catch(() => null);
    if (!st || st.isDirectory()) throw new PathError(request.t('logs.fileNotFound'));
    // Recent(days) 快速门槛：文件早于时间窗时一个字节都不读（force=1 由用户显式绕过）
    // 避免「选中一个几年前的 GB 级日志点搜索 → 卡死」的情况
    const days = parseInt(request.query.days, 10);
    const force = String(request.query.force || '') === '1';
    if (Number.isFinite(days) && days > 0 && !force && st.mtimeMs < Date.now() - days * 86400000) {
      return reply.send({
        skipped: true,
        reason: 'stale',
        size: st.size,
        sizeText: sizeText(st.size),
        mtimeMs: st.mtimeMs,
        mtimeText: timeText(new Date(st.mtimeMs)),
      });
    }
    const keyword = String(request.query.keyword || '').trim();
    if (!keyword) throw new PathError(request.t('logs.keywordRequired'));
    let context = parseInt(request.query.context, 10);
    if (!Number.isFinite(context) || context < 0) context = 5;
    if (context > 20) context = 20;
    const limit = Math.min(Math.max(parseInt(request.query.limit, 10) || 50, 1), 200);
    const start = Math.max(parseInt(request.query.start, 10) || 0, 0);
    const r = await scanGrep(full, { keyword, context, limit, start });
    r.size = st.size;
    r.mtimeMs = st.mtimeMs;
    return reply.send(r);
  });

  // SSE 实时跟踪：fs.watch 父目录 + offset 追加读，500ms 节流
  app.get('/logs/stream', async (request, reply) => {
    const full = resolveUserPath(request.query.file);
    const st = await fsp.stat(full).catch(() => null);
    if (!st || st.isDirectory()) throw new PathError(request.t('logs.fileNotFound'));
    const keyword = String(request.query.keyword || '');
    const watchDir = path.dirname(full);
    const base = path.basename(full);
    let offset = st.size;

    reply.hijack();
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    // 立即把响应头发给浏览器：即使暂时没有新日志，也能触发 EventSource onopen，
    // 让页面及时显示“实时中”，而不是等到 25s 心跳才变成已连接。
    reply.raw.flushHeaders();

    const send = (html) => {
      try {
        reply.raw.write(`event: log-tail\ndata: ${html}\n\n`);
      } catch {
        // 连接已断开
      }
    };

    let buf = ''; // 半行缓冲
    let timer = null;
    let closed = false;

    const pump = async () => {
      timer = null;
      if (closed) return;
      try {
        let s = await fsp.stat(full);
        if (s.size < offset) {
          offset = 0;
          buf = '';
          send(lineHtml(request.t('logs.truncated'), ''));
        }
        // 自适应追赶：单次最多 4 轮 × 2MB，高频写入（百 MB 级日志）也不会持续滞后
        let loops = 0;
        while (!closed && s.size > offset && loops < 4) {
          const len = Math.min(s.size - offset, 2 * 1024 * 1024);
          const chunk = Buffer.alloc(len);
          const fh = await fsp.open(full, 'r');
          try {
            await fh.read(chunk, 0, len, offset);
          } finally {
            await fh.close().catch(() => {});
          }
          offset += len;
          const parts = (buf + chunk.toString('utf8')).split(/\r\n|\r|\n/);
          buf = parts.pop() || '';
          if (buf.length > 256 * 1024) {
            send(lineHtml(buf, keyword)); // 超长半行强制输出
            buf = '';
          }
          if (parts.length > 0) send(parts.map((l) => lineHtml(l, keyword)).join(''));
          loops++;
          if (s.size > offset) s = await fsp.stat(full); // 追赶期间刷新最新大小
        }
      } catch {
        // 文件被删除等：保持连接等待恢复
      }
    };

    const watcher = fs.watch(watchDir, (event, name) => {
      if (closed) return;
      if (name && name !== base) return;
      if (!timer) timer = setTimeout(pump, 500);
    });

    const hb = setInterval(() => {
      if (closed) return;
      try {
        reply.raw.write(':hb\n\n');
      } catch {
        // 忽略
      }
    }, 25000);

    request.raw.on('close', () => {
      closed = true;
      clearInterval(hb);
      if (timer) clearTimeout(timer);
      watcher.close();
    });
  });
};
