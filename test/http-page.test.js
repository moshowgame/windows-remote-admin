'use strict';

// API 调试页样式回归：card-header-tabs 的负外边距只适用于 .card-header，
// 放在 card-body 内会冲出卡片边缘并与下方输入框重叠。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ejs = require('ejs');
const { dict } = require('../src/i18n');

const ROOT = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(ROOT, 'views/pages/http.ejs'), 'utf8');

test('API 调试页模板可编译、内联脚本语法有效、文案键完整', () => {
  assert.doesNotThrow(() => ejs.compile(source, { filename: path.join(ROOT, 'views/pages/http.ejs') }));
  const match = source.match(/<script nonce="<%= nonce %>">([\s\S]*?)<\/script>/);
  assert.ok(match);
  assert.doesNotThrow(() => new vm.Script(match[1], { filename: 'http.ejs.inline.js' }));
  for (const m of source.matchAll(/\bt\('([^']+)'\)/g)) {
    assert.ok(m[1] in dict.en, `en 缺少 ${m[1]}`);
    assert.ok(m[1] in dict['zh-CN'], `zh-CN 缺少 ${m[1]}`);
  }
});

test('API 调试页标签栏位于 card-body 内，不使用仅适用于 card-header 的负边距类', () => {
  assert.ok(source.includes('<ul class="nav nav-tabs mt-3" role="tablist">'));
  assert.equal(source.includes('card-header-tabs'), true, '注释中应保留冲突原因说明');
  const markup = source.replace(/<%#[\s\S]*?%>/g, '').replace(/<%[\s\S]*?%>/g, '');
  assert.equal(markup.includes('card-header-tabs'), false, '实际标签元素不能再带 card-header-tabs');
});
