'use strict';

// 数据目录解析：默认 <项目根>/data。
// 设置环境变量 DATA_DIR 可把全部持久化文件重定向到别处，
// 用于本地验证、演示或并行实例，避免污染真实数据。
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

function dataDir() {
  const custom = process.env.DATA_DIR;
  if (custom && String(custom).trim()) return path.resolve(String(custom).trim());
  return path.join(ROOT, 'data');
}

module.exports = { ROOT, dataDir };
