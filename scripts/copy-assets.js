'use strict';

// postinstall：从 node_modules 复制 Tabler / Tabler Icons / HTMX 静态资源到 public/
// 保持全离线特性，不依赖 CDN
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const PUB = path.join(ROOT, 'public');

// [源（相对 node_modules）, 目标（相对 public）]
const tasks = [
  ['@tabler/core/dist/css/tabler.min.css', 'css/tabler.min.css'],
  ['@tabler/core/dist/js/tabler.min.js', 'js/tabler.min.js'],
  ['@tabler/icons-webfont/dist/tabler-icons.min.css', 'css/tabler-icons.min.css'],
  ['htmx.org/dist/htmx.min.js', 'js/htmx.min.js'],
  ['htmx-ext-sse/dist/sse.min.js', 'js/ext/sse.js'],
];

let ok = 0;
let total = tasks.length;
for (const [src, dest] of tasks) {
  const from = path.join(ROOT, 'node_modules', src);
  const to = path.join(PUB, dest);
  try {
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
    ok += 1;
    console.log(`[copy-assets] ${src} -> public/${dest}`);
  } catch (err) {
    console.warn(`[copy-assets] 跳过 ${src}: ${err.message}`);
  }
}

// Tabler Icons 3.x 使用 unicode-range 把图标字体拆成多个 woff2 分片，
// CSS 里的 ./fonts/*.woff2 必须逐个按引用复制；只复制旧的整包 woff/woff2 会导致全站图标显示为方框。
const ICONS_DIST = path.join(ROOT, 'node_modules', '@tabler', 'icons-webfont', 'dist');
const ICONS_CSS = path.join(ICONS_DIST, 'tabler-icons.min.css');
const ICONS_FONTS_FROM = path.join(ICONS_DIST, 'fonts');
const ICONS_FONTS_TO = path.join(PUB, 'css', 'fonts');
let referencedFonts = [];
try {
  const css = fs.readFileSync(ICONS_CSS, 'utf8');
  referencedFonts = [...new Set(
    [...css.matchAll(/url\(\s*["']?\.\/fonts\/([^?"')]+)/g)].map((m) => m[1])
  )];
  fs.mkdirSync(ICONS_FONTS_TO, { recursive: true });
  total += referencedFonts.length;
  for (const font of referencedFonts) {
    try {
      fs.copyFileSync(path.join(ICONS_FONTS_FROM, font), path.join(ICONS_FONTS_TO, font));
      ok += 1;
    } catch (err) {
      console.warn(`[copy-assets] 跳过图标字体 ${font}: ${err.message}`);
    }
  }

  // 清理旧版本遗留、当前 CSS 已不再引用的字体，避免继续分发无用的大文件
  const wanted = new Set(referencedFonts);
  for (const name of fs.readdirSync(ICONS_FONTS_TO)) {
    if (name.startsWith('tabler-icons') && !wanted.has(name)) {
      fs.rmSync(path.join(ICONS_FONTS_TO, name), { force: true });
      console.log(`[copy-assets] 移除过期图标字体 public/css/fonts/${name}`);
    }
  }

  const missing = referencedFonts.filter((font) => !fs.existsSync(path.join(ICONS_FONTS_TO, font)));
  if (missing.length) {
    console.error(`[copy-assets] 图标字体缺失 ${missing.length} 个：${missing.slice(0, 5).join(', ')}`);
    process.exitCode = 1;
  }
} catch (err) {
  console.error(`[copy-assets] 复制图标字体失败：${err.message}`);
  process.exitCode = 1;
}
console.log(`[copy-assets] 完成，共 ${ok}/${total} 项（图标字体分片 ${referencedFonts.length} 个）`);
