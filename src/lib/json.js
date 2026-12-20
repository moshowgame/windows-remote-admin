'use strict';

// JSON → <script type="application/json"> 的安全序列化
// 背景：EJS 的 <%- %> 不转义，JSON.stringify 也不转义 < > &。
//       攻击者把 </script> 放进查询参数（如 /env?kw=</script><script>…）
//       即可提前闭合 script 标签，其后内容被浏览器当作 HTML 解析 → 反射型 XSS。
// 解法：把 < > & 转成 JSON 的 \u003c \u003e \u0026 —— JSON.parse 结果完全不变，
//       但 HTML 分词器不再遇到 </script>，无法提前结束 script data 状态。
// 适用范围：所有 <script type="application/json"> 数据块（视图经 reply.locals 取用本函数）。
function jsonForScript(value) {
  const json = JSON.stringify(value);
  if (typeof json !== 'string') return 'null';
  return json
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

module.exports = { jsonForScript };
