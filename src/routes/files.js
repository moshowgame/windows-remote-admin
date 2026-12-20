'use strict';

// 文件资源管理器路由：浏览/预览/上传/下载/解压/压缩/目录操作/SSE 任务进度
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const { createZipArchive } = require('../lib/archiver');

const filesystem = require('../services/filesystem');
const { PathError, resolveUserPath, sizeText } = filesystem;
const archive = require('../services/archive');
const ps = require('../services/powershell');
const audit = require('../hooks/audit');

// HX-Trigger 头不允许非 ASCII，中文消息打 enc: 前缀由前端解码
const encMsg = (m) => /^[\x20-\x7E]*$/.test(m) ? m : 'enc:' + encodeURIComponent(m);
const toastHeader = (message, type) => ({
  'HX-Trigger': JSON.stringify({ toast: { message: encMsg(message), type: type || 'success' } }),
});

const DEFAULT_ROOT = () => (filesystem.resolveUserPath('C:\\'));

function defaultRoot(app) {
  const list = app.config.pathWhitelist || [];
  return list.length > 0 ? path.resolve(list[0]) : DEFAULT_ROOT();
}

function sanitizeName(name, t) {
  const n = String(name || '').trim();
  if (!n) throw new PathError(t('files.errNameEmpty'));
  if (n === '.' || n === '..') throw new PathError(t('files.errNameInvalid'));
  if (/[\\/:*?"<>|]/.test(n)) throw new PathError(t('files.errNameChars'));
  if (n.length > 200) throw new PathError(t('files.errNameTooLong'));
  return n;
}

// 浏览上下文：列目录 + 面包屑 + 会话最近访问（供页面直出与片段刷新共用）
async function browseCtx(app, request, q = {}) {
  const sort = ['name', 'size', 'mtime'].includes(q.sort) ? q.sort : 'name';
  const order = q.order === 'desc' ? 'desc' : 'asc';
  const dir = resolveUserPath(q.path, defaultRoot(app));
  const st = await fsp.stat(dir).catch(() => null);
  if (!st || !st.isDirectory()) throw new PathError(request.t('files.errDirNotExist') + dir);
  const items = await filesystem.listDir(dir, sort, order);

  // 会话最近访问（去重截 20 条）
  let recent = (request.session.get('recentPaths') || []).filter((p) => p !== dir);
  recent.unshift(dir);
  if (recent.length > 20) recent.length = 20;
  request.session.set('recentPaths', recent);

  return {
    dir,
    items,
    sort,
    order,
    parent: filesystem.parentOf(dir),
    crumbs: filesystem.crumbsOf(dir),
    recent,
    role: request.session.get('role') || 'admin',
  };
}

module.exports = async function filesRoutes(app) {
  // ---- 页面直出 ----
  app.get('/files', async (request, reply) => {
    const b = await browseCtx(app, request, request.query);
    return reply.renderPage('pages/files', {
      title: request.t('files.title'),
      active: 'files',
      ...b,
      quickAccess: app.config.quickAccess || [],
      uploadMaxMb: app.config.uploadMaxMb || 100,
      extractMaxMb: app.config.extractMaxMb || 2048,
      extractMaxFiles: app.config.extractMaxFiles || 20000,
      whitelistOn: (app.config.pathWhitelist || []).length > 0,
    });
  });

  // ---- 浏览（返回 OOB 复合片段：主区 + 最近访问）----
  app.post('/files/browse', async (request, reply) => {
    const b = await browseCtx(app, request, request.body || {});
    return reply.view('partials/file-browse', b);
  });

  // ---- 预览（模态内容）----
  app.get('/files/preview', async (request, reply) => {
    const full = resolveUserPath(request.query.path);
    const st = await fsp.stat(full).catch(() => null);
    if (!st) throw new PathError(request.t('files.errFileMissing'));
    if (st.isDirectory()) throw new PathError(request.t('files.errDirPreview'));
    // 预览大小前置校验：文本 readMaxMb，其他类型 50MB 上限
    const readMax = (app.config.readMaxMb || 10) * 1024 * 1024;
    const otherMax = 50 * 1024 * 1024;
    if (st.size > readMax) throw new PathError(request.t('files.errTooLargePreview').replace('{n}', app.config.readMaxMb || 10));
    if (st.size > otherMax) throw new PathError(request.t('files.errTooBigPreview').replace('{s}', sizeText(st.size)));
    const kind = await filesystem.kindOf(full, st);
    const data = { name: path.basename(full), path: full, dir: path.dirname(full), kind };
    if (kind === 'text') {
      data.text = await filesystem.readTextPage(full, parseInt(request.query.page, 10) || 1);
    } else if (kind === 'image') {
      data.url = `/files/raw?path=${encodeURIComponent(full)}`;
    } else if (kind === 'zip') {
      data.zip = await archive.listZipEntries(full, 200);
    } else {
      data.info = { sizeText: sizeText(st.size), mtimeText: filesystem.timeText(st.mtime) };
    }
    return reply.view('partials/file-preview', data);
  });

  // ---- 图片直接输出（inline / 下载）----
  app.get('/files/raw', async (request, reply) => {
    const full = resolveUserPath(request.query.path);
    const st = await fsp.stat(full).catch(() => null);
    if (!st || st.isDirectory()) throw new PathError(request.t('files.errNotExist'));
    const mime = filesystem.IMAGE_MIME[path.extname(full).toLowerCase()];
    if (!mime) throw new PathError(request.t('files.errNotImage'));
    if (st.size > 20 * 1024 * 1024) throw new PathError(request.t('files.errImageTooLarge'));
    const name = encodeURIComponent(path.basename(full));
    reply.type(mime);
    reply.header('Content-Security-Policy', 'sandbox'); // 防 SVG 内嵌脚本
    reply.header(
      'Content-Disposition',
      `${request.query.dl === '1' ? 'attachment' : 'inline'}; filename*=UTF-8''${name}`
    );
    return reply.send(fs.createReadStream(full));
  });

  // ---- 下载 ----
  app.get('/files/download', async (request, reply) => {
    const full = resolveUserPath(request.query.path);
    const st = await fsp.stat(full).catch(() => null);
    if (!st) throw new PathError(request.t('files.errNotExist'));
    if (st.isDirectory()) throw new PathError(request.t('files.errDirDownload'));
    reply.type('application/octet-stream');
    reply.header(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(full))}`
    );
    audit(request, '下载文件', { path: full });
    return reply.send(fs.createReadStream(full));
  });

  // ---- 多选打包下载（同步流式 zip，GET 免 CSRF）----
  app.get('/files/download-zip', async (request, reply) => {
    const raw = String(request.query.paths || '');
    const paths = raw.split('|').filter(Boolean).map((p) => resolveUserPath(p));
    if (paths.length === 0) throw new PathError(request.t('files.errNoZipSelection'));
    const stats = [];
    for (const p of paths) {
      const st = await fsp.stat(p).catch(() => null);
      if (!st) throw new PathError(request.t('files.errEntryMissing') + path.basename(p));
      stats.push({ p, st });
    }
    const zipName = `download_${filesystem.stampNow()}.zip`;
    reply.type('application/zip');
    reply.header(
      'Content-Disposition',
      `attachment; filename*=UTF-8''${encodeURIComponent(zipName)}`
    );
    audit(request, '打包下载', { count: paths.length });
    const ar = await createZipArchive({ zlib: { level: 5 } });
    for (const { p, st } of stats) {
      if (st.isDirectory()) ar.directory(p, path.basename(p));
      else ar.file(p, { name: path.basename(p) });
    }
    ar.finalize();
    return reply.send(ar);
  });

  // ---- 上传前同名检查（只返回冲突文件名，不落盘）----
  app.post('/files/upload/conflicts', async (request, reply) => {
    app.assertWritable(request);
    const b = request.body || {};
    const dir = resolveUserPath(b.path);
    const st = await fsp.stat(dir).catch(() => null);
    if (!st || !st.isDirectory()) throw new PathError(request.t('files.errInvalidUploadDir'));
    let names = [];
    try { names = JSON.parse(String(b.names || '[]')); } catch { names = []; }
    if (!Array.isArray(names)) names = [];
    const seen = new Set();
    const conflicts = [];
    for (const raw of names.slice(0, 100)) {
      const safeName = path.basename(String(raw || '')).replace(/[\\/:*?"<>|]/g, '_');
      if (!safeName || seen.has(safeName)) continue;
      seen.add(safeName);
      if (fs.existsSync(path.join(dir, safeName))) conflicts.push(safeName);
    }
    return reply.send({ conflicts });
  });

  // ---- 上传（multipart 流式落盘）----
  app.post('/files/upload', async (request, reply) => {
    app.assertWritable(request);
    if (!request.isMultipart()) throw new PathError(request.t('files.errNotMultipart'));
    let dir = null;
    let overwrite = false; // 兼容旧表单字段
    let conflictPolicy = 'rename'; // rename（保留两者）| overwrite（覆盖）| skip（跳过同名）
    let conflictPolicySet = false;
    const results = [];
    let overwritten = 0;
    const stamp = filesystem.stampNow();
    const maxBytes = (app.config.uploadMaxMb || 100) * 1024 * 1024;

    for await (const part of request.parts()) {
      if (part.type === 'field') {
        if (part.fieldname === 'path' && !dir) {
          dir = resolveUserPath(part.value);
          const st = await fsp.stat(dir).catch(() => null);
          if (!st || !st.isDirectory()) throw new PathError(request.t('files.errInvalidUploadDir'));
        }
        if (part.fieldname === 'overwrite') {
          overwrite = part.value === '1' || part.value === 'true' || part.value === 'on';
        }
        if (part.fieldname === 'conflict') {
          const policy = String(part.value || '');
          if (policy === 'rename' || policy === 'overwrite' || policy === 'skip') {
            conflictPolicy = policy;
            conflictPolicySet = true;
          }
        }
        continue;
      }
      if (!dir) throw new PathError(request.t('files.errMissingUploadDir'));
      const safeName = path.basename(String(part.filename || '')).replace(/[\\/:*?"<>|]/g, '_');
      if (!safeName) {
        part.file.resume();
        continue;
      }
      let dest = path.join(dir, safeName);
      const existed = fs.existsSync(dest);
      const policy = conflictPolicySet ? conflictPolicy : (overwrite ? 'overwrite' : 'rename');
      if (existed && policy === 'skip') {
        part.file.resume();
        results.push({ name: safeName, skipped: true });
        continue;
      }
      if (existed && policy !== 'overwrite') {
        const ext = path.extname(safeName);
        dest = path.join(dir, `${safeName.slice(0, safeName.length - ext.length)}_${stamp}${ext}`);
      }
      try {
        await pipeline(part.file, fs.createWriteStream(dest));
        if (part.file.truncated) {
          await fsp.rm(dest, { force: true }).catch(() => {});
          results.push({ name: safeName, ok: false, note: request.t('files.errFileTooLarge').replace('{n}', app.config.uploadMaxMb) });
        } else {
          const st = await fsp.stat(dest);
          const wasOverwritten = existed && policy === 'overwrite';
          if (wasOverwritten) overwritten++;
          results.push({
            name: safeName,
            ok: true,
            sizeText: sizeText(st.size),
            overwritten: wasOverwritten,
            renamed: existed && policy === 'rename',
            savedAs: existed && policy === 'rename' ? path.basename(dest) : null,
          });
        }
      } catch (e) {
        await fsp.rm(dest, { force: true }).catch(() => {});
        results.push({ name: safeName, ok: false, note: request.t('files.errWriteFailed').replace('{s}', e.code || e.message) });
      }
    }

    if (!dir) throw new PathError(request.t('files.errMissingUploadDir'));
    if (results.length === 0) throw new PathError(request.t('files.errNoFiles'));
    const okCount = results.filter((r) => r.ok).length;
    const skipCount = results.filter((r) => r.skipped).length;
    const failCount = results.filter((r) => !r.ok && !r.skipped).length;
    audit(request, '上传文件', { dir, count: results.length, ok: okCount, skipped: skipCount, overwritten, policy: conflictPolicy });

    const b = await browseCtx(app, request, { path: dir });
    return reply.view('partials/upload-result', {
      ...b,
      uploaded: results,
      okCount,
      failCount,
      skipCount,
    });
  });

  // ---- 服务器直接打开（默认关闭，需 enableServerOpen）----
  app.post('/files/open', async (request, reply) => {
    app.assertWritable(request);
    if (!app.config.enableServerOpen) throw new PathError(request.t('files.errServerOpenDisabled'));
    const full = resolveUserPath(request.body && request.body.path);
    const st = await fsp.stat(full).catch(() => null);
    if (!st) throw new PathError(request.t('files.errNotExist'));
    if (st.isDirectory()) throw new PathError(request.t('files.errOnlyFilesOpen'));
    // 路径经环境变量传入，脚本内用 $env: 引用：值不会被 PowerShell 解析器求值，杜绝命令注入
    // fresh: true → 一次性进程：临时环境变量按调用生效，不会残留在长驻会话中
    await ps.execute('Start-Process -LiteralPath $env:WRA_OPEN_TARGET', { timeoutMs: 15000, fresh: true, env: { WRA_OPEN_TARGET: full } });
    audit(request, '服务器打开文件', { path: full });
    return reply.headers(toastHeader(request.t('files.openSent'), 'info')).send('');
  });

  // ---- 解压（异步任务）----
  app.post('/files/extract', async (request, reply) => {
    app.assertWritable(request);
    const full = resolveUserPath(request.body && request.body.path);
    const st = await fsp.stat(full).catch(() => null);
    if (!st || st.isDirectory() || path.extname(full).toLowerCase() !== '.zip') {
      throw new PathError(request.t('files.errNotZip'));
    }
    const username = request.session.get('username');
    archive.enqueue(
      username,
      'extract',
      request.t('files.taskExtract').replace('{name}', path.basename(full)),
      (task) => archive.extractZip(full, task.id)
    );
    audit(request, '解压压缩包', { path: full });
    return reply.view('partials/task-list', { tasks: archive.activeTasksFor(username), oob: true });
  });

  // ---- 压缩（异步任务，支持多选）----
  app.post('/files/compress', async (request, reply) => {
    app.assertWritable(request);
    let paths = (request.body && request.body.paths) || [];
    if (!Array.isArray(paths)) paths = paths ? [paths] : [];
    if (paths.length === 0) throw new PathError(request.t('files.errNoCompressSelection'));
    if (paths.length > 100) throw new PathError(request.t('files.errTooManyCompress'));

    const resolved = [];
    for (const p of paths) {
      const full = resolveUserPath(p);
      const st = await fsp.stat(full).catch(() => null);
      if (!st) throw new PathError(request.t('files.errItemMissing') + path.basename(String(p)));
      resolved.push({ full, st });
    }
    const first = resolved[0].full;
    const destZip = path.join(
      path.dirname(first),
      `${path.basename(first)}_${filesystem.stampNow()}.zip`
    );
    // 目标不能位于任何待压缩目录内部（边读边写会出错）
    for (const { full, st } of resolved) {
      if (st.isDirectory() && destZip.toLowerCase().startsWith(full.toLowerCase() + path.sep)) {
        throw new PathError(request.t('files.errCompressNested'));
      }
    }
    const username = request.session.get('username');
    archive.enqueue(
      username,
      'compress',
      request.t('files.taskCompress').replace('{n}', resolved.length).replace('{name}', path.basename(destZip)),
      (task) => archive.compressZip(resolved.map((r) => r.full), destZip, task.id)
    );
    audit(request, '压缩文件', { count: resolved.length, dest: destZip });
    return reply.view('partials/task-list', { tasks: archive.activeTasksFor(username), oob: true });
  });

  // ---- 新建文件夹 ----
  app.post('/files/mkdir', async (request, reply) => {
    app.assertWritable(request);
    const b = request.body || {};
    const dir = resolveUserPath(b.path);
    const full = path.join(dir, sanitizeName(b.name, request.t));
    if (fs.existsSync(full)) throw new PathError(request.t('files.errExists'));
    await fsp.mkdir(full);
    audit(request, '创建目录', { path: full });
    const ctx = await browseCtx(app, request, { path: dir, sort: b.sort, order: b.order });
    return reply.headers(toastHeader(request.t('files.dirCreated'))).view('partials/file-browse', ctx);
  });

  // ---- 重命名 ----
  app.post('/files/rename', async (request, reply) => {
    app.assertWritable(request);
    const b = request.body || {};
    const full = resolveUserPath(b.path);
    const st = await fsp.stat(full).catch(() => null);
    if (!st) throw new PathError(request.t('files.errSourceMissing'));
    const parent = path.dirname(full);
    const target = path.join(parent, sanitizeName(b.name, request.t));
    if (fs.existsSync(target)) throw new PathError(request.t('files.errTargetExists'));
    await fsp.rename(full, target);
    audit(request, '重命名', { from: full, to: target });
    const ctx = await browseCtx(app, request, { path: parent, sort: b.sort, order: b.order });
    return reply.headers(toastHeader(request.t('files.renameDone'))).view('partials/file-browse', ctx);
  });

  // ---- 删除（目录需输名确认）----
  app.post('/files/delete', async (request, reply) => {
    app.assertWritable(request);
    const b = request.body || {};
    const full = resolveUserPath(b.path);
    const st = await fsp.stat(full).catch(() => null);
    if (!st) throw new PathError(request.t('files.errPathMissing'));
    if (st.isDirectory()) {
      const confirm = String(b.confirmName || '').trim();
      if (confirm !== path.basename(full)) throw new PathError(request.t('files.errConfirmMismatch'));
      await fsp.rm(full, { recursive: true, force: true });
    } else {
      await fsp.rm(full, { force: true });
    }
    audit(request, '删除', { path: full, isDir: st.isDirectory() });
    const ctx = await browseCtx(app, request, { path: path.dirname(full), sort: b.sort, order: b.order });
    return reply.headers(toastHeader(request.t('files.deleted'))).view('partials/file-browse', ctx);
  });

  // ---- 任务进度 SSE ----
  app.get('/files/tasks/stream', async (request, reply) => {
    const username = request.session.get('username');

    reply.hijack();
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });

    // SSE data 必须单行：渲染后压掉换行
    const send = async (tasks) => {
      try {
        let html = await app.view('partials/task-list', { tasks, oob: false, t: request.t });
        html = html.replace(/\r?\n\s*/g, '');
        reply.raw.write(`event: task-progress\ndata: ${html}\n\n`);
      } catch {
        // 渲染失败时跳过本次推送
      }
    };

    await send(archive.activeTasksFor(username));

    const onTask = async (t) => {
      // refresh 事件（任务面板清理）与普通更新都重拉全量任务列表
      if (t.username !== username) return;
      await send(archive.activeTasksFor(username));
    };
    archive.taskEvents.on('task', onTask);

    const hb = setInterval(() => {
      try {
        reply.raw.write(':hb\n\n');
      } catch {
        // 忽略心跳失败
      }
    }, 25000);

    request.raw.on('close', () => {
      clearInterval(hb);
      archive.taskEvents.off('task', onTask);
    });
  });

  // ---- 移除已结束的任务卡（仅本人、仅已结束任务）----
  app.post('/files/tasks/:id/dismiss', async (request, reply) => {
    archive.dismissTask(String(request.params.id || ''), request.session.get('username'));
    return reply.code(204).send();
  });
};

module.exports.browseCtx = browseCtx;
module.exports.defaultRoot = defaultRoot;
