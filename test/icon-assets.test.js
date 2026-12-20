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

test('模板与源码使用的图标类都存在于当前 Tabler Icons 版本', () => {
  const available = new Set([...css.matchAll(/\.ti-([a-z0-9-]+):before/g)].map((m) => m[1]));
  const files = [];
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const abs = path.join(dir, name);
      const stat = fs.statSync(abs);
      if (stat.isDirectory()) {
        if (name !== 'node_modules' && name !== '.git') walk(abs);
      } else if (/\.(ejs|js)$/.test(abs)) files.push(abs);
    }
  };
  walk(path.join(ROOT, 'views'));
  walk(path.join(ROOT, 'src'));
  const used = new Map();
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    for (const m of text.matchAll(/\bti-([a-z0-9-]+)\b/g)) {
      const name = m[1];
      if (name === 'icons' || available.has(name)) continue;
      if (!used.has(name)) used.set(name, new Set());
      used.get(name).add(path.relative(ROOT, file));
    }
  }
  const missing = [...used.entries()].map(([name, where]) => `${name} (${[...where].join(', ')})`);
  assert.deepEqual(missing, [], '发现当前图标字体中不存在的 ti-* 类，会显示为空白图标');
});

test('Hosts / DNS Cache 导航与页面标题使用存在的图标类', () => {
  const layout = fs.readFileSync(path.join(ROOT, 'views/layouts/layout-top.ejs'), 'utf8');
  const page = fs.readFileSync(path.join(ROOT, 'views/pages/dns.ejs'), 'utf8');
  assert.equal(layout.includes("id: 'dns', icon: 'ti-world-www'"), true);
  assert.equal(page.includes('<i class="ti ti-world-www me-2"></i>'), true);
  assert.equal(layout.includes('ti-dns'), false);
  assert.equal(page.includes('ti-dns'), false);
});
