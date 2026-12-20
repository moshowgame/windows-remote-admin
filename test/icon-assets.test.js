'use strict';

// 图标字体回归：Tabler Icons 3.x 的 CSS 使用多个 unicode-range 分片字体，
// public/css/fonts 必须包含 CSS 引用的全部 woff2 文件，且与安装包版本一致。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');
const PKG_FONTS = path.join(ROOT, 'node_modules', '@tabler', 'icons-webfont', 'dist', 'fonts');
const css = fs.readFileSync(path.join(PUBLIC, 'css', 'tabler-icons.min.css'), 'utf8');
const refs = [...new Set(
  [...css.matchAll(/url\(\s*["']?\.\/fonts\/([^?"')]+)/g)].map((m) => m[1])
)];

const hash = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

test('图标 CSS 引用的字体分片全部随 public 分发，且与安装包一致', () => {
  assert.ok(refs.length > 0, '应从 tabler-icons.min.css 解析到字体分片引用');
  const missing = [];
  const mismatched = [];
  for (const name of refs) {
    const pubFile = path.join(PUBLIC, 'css', 'fonts', name);
    const pkgFile = path.join(PKG_FONTS, name);
    if (!fs.existsSync(pubFile)) { missing.push(name); continue; }
    if (!fs.existsSync(pkgFile)) { missing.push(`package:${name}`); continue; }
    if (hash(pubFile) !== hash(pkgFile)) mismatched.push(name);
  }
  assert.deepEqual(missing, [], 'public/css/fonts 缺少 CSS 引用的字体分片');
  assert.deepEqual(mismatched, [], '字体分片与当前 Tabler Icons 包版本不一致');
});

test('资源复制脚本按 CSS 引用复制分片字体，不再只复制旧的整包 woff/woff2', () => {
  const script = fs.readFileSync(path.join(ROOT, 'scripts', 'copy-assets.js'), 'utf8');
  assert.match(script, /tabler-icons\.min\.css/);
  assert.match(script, /referencedFonts/);
  assert.ok(script.includes('matchAll(/url\\('), '脚本应从图标 CSS 的 url(...) 引用解析字体文件');
  assert.equal(script.includes("'@tabler/icons-webfont/dist/fonts/tabler-icons.woff2'"), false);
  assert.equal(script.includes("'@tabler/icons-webfont/dist/fonts/tabler-icons.woff'"), false);
});
