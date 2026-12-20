## 反向代理（HTTPS / SSE）

建议置于 Nginx / Caddy 等反代之后终结 HTTPS。**完整加固模板见 `scripts/security/nginx-wra.conf`**（已含：只放行 TLSv1.2/TLSv1.3、禁用会话票据、HSTS 与安全头兜底、登录接口限速、SSE 关闭缓冲、转发 `X-Forwarded-Proto` 以便应用识别 TLS）。

最小可用片段如下（SSE 日志实时监控需要关闭代理缓冲）：