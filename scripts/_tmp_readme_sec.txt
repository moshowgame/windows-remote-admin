### 安全加固配置（传输安全 / CSP）

**A. 让面板自身走 HTTPS（可选，TLS 1.0/1.1 自动不可用）**

在程序目录的 `.env` 中写入（证书用文件路径指定，避免在 .env 里放多行 PEM）：

```
WRA_HTTPS_ENABLED=true
WRA_HTTPS_KEY_FILE=D:/wra-tls/server.key
WRA_HTTPS_CERT_FILE=D:/wra-tls/server.crt
WRA_HTTPS_PORT=443
```

- TLS 下限固定为 **TLSv1.2**（`src/lib/security.js` 的 `TLS_MIN_VERSION`），证书缺失时**启动直接失败**，绝不带明文回落。
- 启用后自动生效：HSTS 响应头 + 会话 Cookie 的 `Secure` 标志。
- 也可以继续用前置反代终结 TLS：把 `scripts/security/nginx-wra.conf` 并入 Nginx 配置即可（该模板同样只放行 TLSv1.2/1.3，并已带 SSE 必需的 `proxy_buffering off` 与 `X-Forwarded-Proto` 转发）。

**B. 禁用被管主机上的 TLS 1.0 / TLS 1.1（Schannel）**

```powershell
powershell -ExecutionPolicy Bypass -File scripts/security/harden-tls.ps1 -StatusOnly   # 仅查看
powershell -ExecutionPolicy Bypass -File scripts/security/harden-tls.ps1              # 执行禁用
```

- 写 Schannel 注册表（TLS 1.0 / 1.1 的 Client 与 Server 双侧 `Disabled=1`，并显式启用 TLS 1.2），幂等可重复执行，需管理员权限。
- 可在本面板的「控制台」页远程执行；变更对新连接立即生效，已运行的 IIS / 反代服务建议重启一次。
- 禁用后仅支持旧协议的老客户端将无法连接，执行前请确认业务兼容性；用 `-EnableLegacy` 可回滚。

**C. CSP 说明**

- 页面内联脚本通过 `reply.locals.nonce` 拿到与响应头一致的 nonce；CSP 头与 HTML 由同一请求生成，因此始终匹配。
- `style-src` 保留 `unsafe-inline`（视图存在 `style="..."` 行内样式属性）；`script-src` 保留 `unsafe-eval` 仅因 Alpine 为标准版构建（内部用 AsyncFunction 编译 `x-` 表达式）。若要彻底去掉它，需把 Alpine 换成 `@alpinejs/csp` 并把依赖高级表达式的指令（如 `revealed[$el.dataset.envKey] || ''`）改写为数据域函数调用。
