'use strict';

// 第一批 UI/交互优化的回归测试：
// - 任务记录不再 15 秒后自动消失，且只有任务所有者可以移除已结束任务
// - 修改过的 EJS 模板能编译、内联脚本语法有效、引用的 i18n key 在中英文都存在
// - 关键交互约束没有被改回去（全选只选可见项、grep 绑定块自己的文件、SSE 不强制滚底）

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const ejs = require('ejs');
const archive = require('../src/services/archive');
const { dict } = require('../src/i18n');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function waitFor(fn, timeoutMs = 2000) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = () => {
      let value;
      try { value = fn(); } catch (err) { reject(err); return; }
      if (value) return resolve(value);
      if (Date.now() - started > timeoutMs) return reject(new Error('waitFor timeout'));
      setTimeout(tick, 10);
    };
    tick();
  });
}

test('归档任务完成后保留历史、带 resultDir，并只能由本人手动移除', async () => {
  const user = `ux-test-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const result = path.join(os.tmpdir(), 'wra-ux-test', 'demo.zip');
  const task = archive.enqueue(user, 'compress', 'demo', async () => result);

  const done = await waitFor(() => {
    const t = archive.activeTasksFor(user).find((item) => item.id === task.id);
    return t && t.status === 'done' ? t : null;
  });
  assert.equal(done.resultPath, result);
  assert.equal(done.resultDir, path.dirname(result));

  // 结束后不会自动消失（旧实现 15 秒后就被清掉）
  assert.equal(archive.activeTasksFor(user).some((t) => t.id === task.id), true);

  // 其他用户不能移除；进行中的任务也不能被当前测试误删
  assert.equal(archive.dismissTask(task.id, `${user}-other`), false);
  assert.equal(archive.dismissTask(task.id, user), true);
  assert.equal(archive.activeTasksFor(user).some((t) => t.id === task.id), false);
});

test('归档任务失败后同样保留错误记录，可手动移除', async () => {
  const user = `ux-test-fail-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const task = archive.enqueue(user, 'extract', 'bad.zip', async () => { throw new Error('boom'); });
  const failed = await waitFor(() => {
    const t = archive.activeTasksFor(user).find((item) => item.id === task.id);
    return t && t.status === 'error' ? t : null;
  });
  assert.equal(failed.error, 'boom');
  assert.equal(archive.dismissTask(task.id, user), true);
});

test('修改过的 EJS 模板可以编译，内联页面脚本语法有效', () => {
  const templates = [
    'views/pages/files.ejs',
    'views/pages/logs.ejs',
    'views/partials/file-card.ejs',
    'views/partials/file-rows.ejs',
    'views/partials/log-content.ejs',
    'views/partials/log-file-list.ejs',
    'views/partials/task-card.ejs',
    'views/partials/recent-list.ejs',
  ];
  for (const rel of templates) {
    const source = read(rel);
    assert.doesNotThrow(() => ejs.compile(source, { filename: path.join(ROOT, rel) }), rel);
  }
  for (const rel of ['views/pages/files.ejs', 'views/pages/logs.ejs']) {
    const source = read(rel);
    const match = source.match(/<script nonce="<%= nonce %>">([\s\S]*?)<\/script>/);
    assert.ok(match, `${rel} 应包含内联页面脚本`);
    assert.doesNotThrow(() => new vm.Script(match[1], { filename: `${rel}.inline.js` }), rel);
  }
});

test('修改过的模板引用的 i18n key 在中英文词典中都存在', () => {
  const templates = [
    'views/pages/files.ejs',
    'views/pages/logs.ejs',
    'views/partials/file-card.ejs',
    'views/partials/file-rows.ejs',
    'views/partials/log-content.ejs',
    'views/partials/log-file-list.ejs',
    'views/partials/task-card.ejs',
    'views/partials/recent-list.ejs',
  ];
  const missing = [];
  for (const rel of templates) {
    const source = read(rel);
    for (const match of source.matchAll(/\bt\('([^']+)'\)/g)) {
      const key = match[1];
      if (!(key in dict.en)) missing.push(`${rel}: en ${key}`);
      if (!(key in dict['zh-CN'])) missing.push(`${rel}: zh-CN ${key}`);
    }
  }
  assert.deepEqual(missing, []);
});

test('第一批关键交互约束保持有效', () => {
  const files = read('views/pages/files.ejs');
  const card = read('views/partials/file-card.ejs');
  const rows = read('views/partials/file-rows.ejs');
  const logs = read('views/pages/logs.ejs');
  const logContent = read('views/partials/log-content.ejs');
  const logList = read('views/partials/log-file-list.ejs');
  const taskCard = read('views/partials/task-card.ejs');

  // 确认框重排：通用 confirm modal 已移除，安全行内动作不再走确认
  assert.equal(files.includes('confirm-zip-modal'), false);
  assert.equal(files.includes('openZipConfirm'), false);
  assert.match(files, /download: function \(p\) \{ window\.location\.href/);
  assert.equal(card.includes('WRAFilesUI.askCompress'), false);
  assert.match(files, /batchDeleteWord\.trim\(\) !== 'DELETE'/);

  // 多选：全选只取可见项；切目录清空；刷新剔除失效路径
  assert.match(card, /@change="toggleAll\(\$el\.checked\)"/);
  assert.match(card, /data-items=/);
  assert.equal(card.includes('data-names='), false);
  assert.match(rows, /x-show="!filter\.trim\(\) \|\| \$el\.dataset\.filterText/);
  assert.match(files, /if \(prevDir && prevDir !== this\.curDir\) \{\s*this\.sel = \[\];/);
  assert.match(files, /this\.sel = this\.sel\.filter\(function \(path\) \{ return names\.indexOf\(path\) !== -1; \}\);/);
  assert.match(files, /self\.\$nextTick\(function \(\) \{\s*self\.syncBrowseCtx\(\);/);
  // 任务中心需要同时兼容 SSE（detail.elt）与 OOB（detail.target）两种事件形状
  assert.match(files, /var node = detail\.target \|\| detail\.elt;/);
  assert.match(read('src/routes/files.js'), /archive\.dismissTask/);
  assert.match(taskCard, /data-wra-copy="/);
  assert.match(taskCard, /hx-post="\/files\/tasks\/<%= encodeURIComponent\(task\.id\) %>\/dismiss"/);

  // 日志：文件块自带路径与文件名；状态机显式处理上限/失败；关键词不再来自服务端旧值
  assert.match(logs, /filePath: file,/);
  assert.match(logs, /encodeURIComponent\(b\.filePath\)/);
  assert.equal(/\/logs\/grep\?file=' \+ encodeURIComponent\(this\.currentFile\(\)\)/.test(logs), false);
  assert.match(logs, /b\.status = 'limit'/);
  assert.match(logs, /b\.status = 'error'/);
  assert.match(logs, /canContinue: function \(b\)/);
  assert.match(logs, /selectedFile: ''/);
  assert.match(logList, /@click\.prevent="selectFile\(\$el\.dataset\.logFile\)"/);
  assert.equal(logList.includes('hx-get="/logs/content"'), false);
  assert.equal(logs.includes('name="keyword" value="<%= keyword %>"'), false);

  // SSE：不再使用强制滚动修饰符；新日志走智能跟随
  assert.equal(logContent.includes('scroll:#log-tail-box:bottom'), false);
  assert.match(logContent, /hx-swap="beforeend"/);
  assert.match(logContent, /x-show="newLines > 0"/);
  assert.match(logs, /attachTailObserver/);
  assert.match(logs, /_historyKeep/);
  assert.match(logs, /onSseOpen: function \(\)/);
  // 日志 SSE 立即 flush 响应头，连接状态徽标不用等 25s 心跳
  assert.match(read('src/routes/logs.js'), /reply\.raw\.flushHeaders\(\);/);
});
