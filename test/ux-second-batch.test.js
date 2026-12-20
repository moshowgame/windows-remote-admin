'use strict';

// 第二批交互形态回归：
// - 文件行主操作 + 更多菜单、键盘导航、文件夹重命名/删除入口
// - 预览查看器（文本行号/查找/页码跳转、图片缩放、ZIP 过滤）
// - 日志统一搜索、显示工具条、快捷范围与折叠高级筛选
// - 上传冲突选择（保留两者/覆盖/跳过）与服务端策略字段

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const ejs = require('ejs');
const { dict } = require('../src/i18n');
const filesystem = require('../src/services/filesystem');

const ROOT = path.resolve(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const TEMPLATES = [
  'views/pages/files.ejs',
  'views/pages/logs.ejs',
  'views/partials/file-card.ejs',
  'views/partials/file-rows.ejs',
  'views/partials/file-preview.ejs',
  'views/partials/log-content.ejs',
  'views/partials/log-file-list.ejs',
  'views/partials/upload-result.ejs',
  'views/partials/task-card.ejs',
  'views/partials/recent-list.ejs',
];

test('第二批涉及的 EJS 模板可编译，内联脚本语法有效', () => {
  for (const rel of TEMPLATES) {
    assert.doesNotThrow(() => ejs.compile(read(rel), { filename: path.join(ROOT, rel) }), rel);
  }
  for (const rel of ['views/pages/files.ejs', 'views/pages/logs.ejs']) {
    const match = read(rel).match(/<script nonce="<%= nonce %>">([\s\S]*?)<\/script>/);
    assert.ok(match, `${rel} 应包含内联页面脚本`);
    assert.doesNotThrow(() => new vm.Script(match[1], { filename: `${rel}.inline.js` }), rel);
  }
});

test('第二批模板引用的 i18n key 在中英文词典中都存在', () => {
  const missing = [];
  for (const rel of TEMPLATES) {
    for (const match of read(rel).matchAll(/\bt\('([^']+)'\)/g)) {
      const key = match[1];
      if (!(key in dict.en)) missing.push(`${rel}: en ${key}`);
      if (!(key in dict['zh-CN'])) missing.push(`${rel}: zh-CN ${key}`);
    }
  }
  assert.deepEqual(missing, []);
});

test('文本预览页码数据包含起始行号，换页行号连续', async () => {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wra-preview-test-'));
  const file = path.join(dir, 'big.txt');
  try {
    const lines = Array.from({ length: 1200 }, (_, i) => `line ${i + 1}`);
    await fs.promises.writeFile(file, lines.join('\n'), 'utf8');
    const p1 = await filesystem.readTextPage(file, 1);
    const p2 = await filesystem.readTextPage(file, 2);
    assert.equal(p1.pageStart, 1);
    assert.equal(p2.pageStart, 501);
    assert.equal(p2.lines[0], 'line 501');
    assert.equal(p2.pageSize, 500);
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
});

test('文件行改为“主操作 + 更多菜单”，键盘与文件夹操作入口完整', () => {
  const rows = read('views/partials/file-rows.ejs');
  const card = read('views/partials/file-card.ejs');
  const files = read('views/pages/files.ejs');
  assert.match(rows, /data-row-menu-toggle/);
  assert.match(rows, /@keydown="onRowKeydown\(\$event, \$el\.dataset\.rowPath, \$el\)"/);
  assert.match(rows, /@click\.prevent="toggleSelectWithShift\(\$el\.value, \$event\)"/);
  assert.match(rows, /@click\.prevent="openItemPath\(\$el\.dataset\.path\)"/);
  assert.equal(rows.includes('data-file-action="extract"'), false);
  assert.equal(rows.includes('data-file-action="download"'), false);
  assert.match(files, /Alpine\.data\('filesPage'/);
  assert.match(files, /openRowMenu: function \(path, event\)/);
  assert.match(files, /runMenuAction: function \(act\)/);
  assert.match(files, /renameMenuItem: function \(\)/);
  assert.match(files, /deleteMenuItem: function \(\)/);
  // 文件夹与文件都有“更多”菜单 → 菜单中的 rename/delete 不再限定 kind !== 'dir'
  assert.match(files, /renameMenuItem\(\)[\s\S]*?openRename\(item\.path, item\.name, item\.isDirectory\)/);
  assert.match(card, /wra-selection-bar/);
  assert.equal(card.includes('files.overwriteHint'), false);
  assert.match(files, /if \(key === 'f'\)/);
  assert.match(files, /self\.toggleAll\(true\)/);
});

test('预览查看器、焦点管理与上传冲突界面接线完整', () => {
  const preview = read('views/partials/file-preview.ejs');
  const files = read('views/pages/files.ejs');
  const app = read('public/js/app.js');
  const card = read('views/partials/file-card.ejs');
  const result = read('views/partials/upload-result.ejs');
  assert.match(preview, /x-data="previewViewer\(\)"/);
  assert.match(preview, /class="wra-pv-ln"/);
  assert.match(preview, /x-model="query"/);
  assert.match(preview, /@click="gotoPage\(pageInput\)"/);
  assert.match(preview, /x-data="previewImage\(\)"/);
  assert.match(preview, /x-data="previewZip\(\)"/);
  assert.equal(preview.includes('class="wra-preview-pre"'), false);
  assert.match(files, /Alpine\.data\('previewViewer'/);
  assert.match(files, /Alpine\.data\('previewImage'/);
  assert.match(files, /Alpine\.data\('previewZip'/);
  assert.match(files, /previewOpenOnNextSwap/);
  assert.match(files, /data-preview-locate/);
  assert.match(files, /wra-preview-loading/);
  assert.match(files, /x-data="filesPage\(\)"[\s\S]*?conflictOpen/);
  assert.match(files, /prepareUpload: function \(files\)/);
  assert.match(files, /\/files\/upload\/conflicts/);
  assert.match(files, /confirmUploadConflict: function \(\)/);
  assert.match(card, /name="conflict"/);
  assert.match(result, /skipCount/);
  assert.match(app, /copyToClipboard: copyToClipboard/);
  assert.match(app, /e\.key !== 'Tab'/);
});

test('日志页统一搜索与显示工具条接线完整，服务端输出级别标记', () => {
  const logs = read('views/pages/logs.ejs');
  const content = read('views/partials/log-content.ejs');
  const routes = read('src/routes/logs.js');
  assert.match(logs, /id="log-keyword"/);
  assert.equal(logs.includes('id="grep-keyword"'), false);
  assert.equal(logs.includes('gKeyword'), false);
  assert.match(logs, /onKeywordEnter/);
  assert.match(logs, /searchFull: function \(\)/);
  assert.match(logs, /scanFiles: function \(\)/);
  assert.match(logs, /applyDays: function \(d\)/);
  assert.match(logs, /x-for="d in \[1, 7, 30\]"/);
  assert.match(logs, /id="log-scan-advanced"/);
  assert.match(content, /wra-log-toolbar/);
  assert.match(content, /wra-log-level-issues/);
  assert.match(content, /wra-log-linenos/);
  assert.match(content, /tailLines\.replace\('\{n\}', tailLineCount\)/);
  assert.match(routes, /data-lvl="\$\{level\}"|\$\{level \? ` log-lvl-\$\{level\}` : ''\}/);
  assert.match(routes, /new RegExp\(escapeRegExp\(kw\), 'gi'\)/);
});

test('上传服务端支持 rename / overwrite / skip 三种冲突策略', () => {
  const routes = read('src/routes/files.js');
  assert.match(routes, /app\.post\('\/files\/upload\/conflicts'/);
  assert.match(routes, /policy === 'rename' \|\| policy === 'overwrite' \|\| policy === 'skip'/);
  assert.match(routes, /policy === 'skip'/);
  assert.match(routes, /part\.file\.resume\(\)/);
  assert.match(routes, /skipped: true/);
  assert.match(routes, /const skipCount = results\.filter\(\(r\) => r\.skipped\)\.length/);
});
