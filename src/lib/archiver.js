'use strict';

// archiver@8 起改为纯 ESM（"type": "module"），且不再导出可调用的默认工厂，
// 旧写法 archiver('zip', opts) 会抛 TypeError: archiver is not a function。
// 本适配层同时兼容两种形态：
//   archiver@7（CJS）：module.exports 即工厂函数 archiver('zip', opts)
//   archiver@8（ESM）：具名导出 ZipArchive 类 new ZipArchive(opts)
// 之所以要兼容 v7：/deploy 部署只替换代码、不执行 npm install，
// 目标机 node_modules 可能仍是 archiver@7 —— 不能因为代码升级就让压缩功能全线报错。
// 其余能力（file / directory / finalize / progress 事件载荷）两个版本一致。
let modPromise = null;

function loadArchiver() {
  if (!modPromise) {
    modPromise = import('archiver').catch((err) => {
      modPromise = null; // 加载失败允许下次重试
      throw err;
    });
  }
  return modPromise;
}

// 从模块命名空间里挑出 zip 归档器的构造方式（导出以便单测）
function pickZipFactory(mod) {
  // archiver@8：具名导出 ZipArchive 类
  if (mod && typeof mod.ZipArchive === 'function') {
    return (options) => new mod.ZipArchive(options);
  }
  // archiver@7：默认导出为工厂函数（动态 import CJS 时 default === module.exports）
  const factory = mod && (mod.default || mod);
  if (typeof factory === 'function') {
    return (options) => factory('zip', options);
  }
  return null;
}

// 创建 zip 归档器：等价于旧版 archiver('zip', options)
async function createZipArchive(options = {}) {
  const mod = await loadArchiver();
  const make = pickZipFactory(mod);
  if (!make) throw new Error('archiver 模块缺少 ZipArchive 导出 / 默认工厂');
  return make(options);
}

module.exports = { loadArchiver, createZipArchive, pickZipFactory };
