# Windows Remote Admin (Node.js 版)

便携式 Windows 远程管理工具：通过浏览器对服务器执行 PowerShell 命令、管理文件、编辑文本、实时监控日志。

技术栈：**Node.js + Fastify v5 + HTMX + Tabler (Bootstrap 5)**，无需数据库、无需注册服务，解压即用。

## 为什么选择本项目

一款面向**企业级 Windows 服务器（访问受限环境）**的自托管远程管理工具。企业服务器往往身处内网隔离区、安全基线严苛：RDP 3389 默认封禁、禁止安装未审批的 C/S 客户端、无法访问公网下载工具，而查日志、改配置、重启服务、排查端口占用这些日常运维却天天要做。本项目把高频运维搬进浏览器——**只需在防火墙放行一个 TCP 端口**：

| 企业受限场景痛点 | 本项目对策 |
|----------------|-----------|
| RDP 3389 被封禁，开远程桌面需层层审批 | 浏览器直访单端口即可运维，可置于 Nginx / Caddy 反代后终结 HTTPS；`/setup` 部署向导内置 Windows 防火墙放行检测与 GCP GCE MIG 防火墙 tag 指引 |
| 禁止安装未审批软件，C/S 工具装不上 | 目录分发、解压即用，无需数据库、无需注册服务（可选 NSSM 注册为系统服务，开机自启、崩溃自拉起） |
| 隔离网络连不上 CDN / 外网 | Tabler / HTMX / 图标字体全部本地化，运行期零外网请求 |
| 运维操作分散在多种工具之间 | PowerShell 控制台、文件管理（上传/下载/压缩/预览）、文本编辑、日志实时监控与 Grep 搜索、服务启停、端口占用排查、事件日志查询、本地用户管理，一站式覆盖 |
| 合规要求操作可追溯 | 所有写操作二次确认（预览将执行的 PowerShell 命令）并逐条审计（操作人 / IP / 参数 / 结果） |
| 多人共用需要权限分级 | 只读账号角色（写操作前后端双重拦截）；`pathWhitelist` 路径白名单、上传/解压上限、命令超时等安全边界按需收紧 |

一句话总结：**为"装不了软件、开不了远程桌面、连不上外网"的 Windows 服务器，提供一个解压即用、单端口可达、操作全审计的浏览器端运维面板。**

> **生产验证**：本项目已在 GCP GCE 线上环境以 immutable 方式部署并稳定应用（MIG 滚动替换 + 防火墙 tag 单端口放行，见 [`/setup`](#界面预览) 内置的 GCP 配置指引），实际支撑日常运维。更多实用功能持续更新中，欢迎大家提交 PR 与使用建议（见文末[参与贡献](#参与贡献)）。

## 快速开始

1. 安装 [Node.js](https://nodejs.org/) **22 或更高版本**（LTS 支持线，建议 LTS 22）
2. 双击 `Run.cmd`（首次运行会自动安装依赖并复制静态资源）
3. 浏览器访问 <http://127.0.0.1:12306>

> 也可以用命令行：`npm install` → `npm start`。
> `Build.cmd` 用于构建校验：安装/同步依赖、复制静态资源、全量语法检查。
> `Pack.cmd`（或 `npm run pack:code`）用于生成分发压缩包，见下方"分发打包"。

## 分发打包（code & web only）

面向"源码 + 页面"的轻量分发场景，产物不携带依赖与运行数据：

```bash
npm run pack:code    # 或双击 Pack.cmd
```

- 产物：`dist/windows-remote-admin-code-web-v<版本>.zip`（约 100 KB）
- **包含**：`server.js`、`package.json` / `package-lock.json`、`config.default.json`、`.env.example`、`README.md`、`Run.cmd` / `Build.cmd` / `Pack.cmd`、`src/`、`views/`、`scripts/`、`public/` 本地文件（app.css / app.js）
- **不包含**：`node_modules`、vendor 静态资源（Tabler / HTMX / 图标字体，由 postinstall 自动复制）、`logs/`、`data/`、`screencap/`、`dist/`、本机 `config.json`
- 接收方解压后双击 `Run.cmd` 即可：首次运行自动 `npm install`（postinstall 同步静态资源）并启动服务

**部署包（对接 `/deploy` 简易部署）**：

```bash
npm run pack:deploy    # 产物：dist/wra-deploy-v<版本>.zip
```

- 与 `pack:code` 的区别：仅含部署白名单条目（`package.json` / `server.js` / `src` / `views` / `scripts` / `public`），且 `public/` **全量包含 vendor 静态资源**（原地更新不执行 `npm install`，静态资源必须随包携带）
- 打包完成后打开 `/deploy` 页面上传该文件即可，产物文件名中的版本号即建议的部署版本号

**默认账号：** `admin` / `admin123`（首次登录后请立即修改，见下方"账号管理"）

## 功能列表

| 模块 | 说明 |
|------|------|
| 系统概览 `/dashboard` | OS / CPU / 内存 / 磁盘 / 运行时间 / 进程 Top10，自动轮询刷新 |
| PowerShell 控制台 `/console` | 连续会话（cd / 变量跨命令保留）、命令自动补全（Tab 接受 + ↑↓ 切换）、命令历史（↑↓ 前缀搜索 + 历史面板回填）、超时保护、执行耗时显示，终端 : 任务面板 7:3 布局、高度可拖拽调节（双击恢复自适应）、字号随视口缩放（34" 带鱼屏 ~ 15" 笔记本）；后台长任务（开关内嵌终端卡，勾选后「执行」即提交；SSE 实时输出推送、超时预算 10 分钟~24 小时、脚本模式 .ps1、随时终止） |
| 文件管理 `/files` | 目录浏览（本地盘 + **局域网 UNC 共享**如 `\\nas\share\data`）、多选、上传（带进度，可选**覆盖同名文件**，不勾选时自动改名 `name_时间戳.ext` 保留原文件）、下载/打包下载、zip 压缩/解压、新建/重命名/删除、类型感知预览（文本分页/图片/zip 条目/二进制）、收藏夹；行操作下拉菜单智能防裁剪（首行/末行菜单自动翻转到可视区） |
| 文本编辑器 `/editor` | 在线编辑保存、行号/行列状态、Ctrl+S 保存、自动 `.bak` 时间戳备份 |
| 日志监控 `/logs` | 通配符过滤、关键词高亮、SSE 实时 tail、自动跟踪新文件 |
| 服务管理 `/services` | 服务列表/搜索、单服务与批量启停/重启/禁用（复选框多选，单批上限 20）、启动类型切换，**内置 NSSM 服务注册**（Node.js / Java / PowerShell / 自由模板，可视化填表 + 命令预览，一键把任意程序注册为系统服务并托管自启/重启/日志轮转）与卸载（30+ 受保护系统服务黑名单拦截），全部操作弹确认框（预览将执行的 PowerShell 命令）并逐条审计，只读账号仅可查看 |
| API 调试 `/http` | 简易 HTTP 客户端：粘贴 curl（Postman「Copy as cURL」）一键解析自动填充，GET/POST/PUT/PATCH/DELETE/HEAD/OPTIONS 七种方法，Headers / 查询参数 / Body 三个 Tab 纯文本编辑（自动补默认 Content-Type），服务端 fetch 单次代理——不落盘、不存历史、不携带 Cookie，响应展示状态码/耗时/响应头/响应体（JSON 自动美化，2MB 截断），只读账号不可发送 |
| 任务计划 `/tasks` | 模拟任务计划程序库管理：全量计划任务列表（含程序命令行、上次运行/结果/下次运行），文件夹 + 状态（就绪/运行中/排队/已禁用）+ 名称模糊筛选；admin 可运行/终止/启用/禁用/删除任务（确认框预览命令并审计），XML 全保真编辑（含描述/程序/参数/起始于/权限快速编辑表单，即时写回 XML），结构化新建任务（5 种触发器 + 运行身份，文件夹自动创建）；`\Microsoft\` 系统任务操作时红色警示，只读账号仅可查看 |
| 端口/网络 `/net` | TCP/UDP 连接列表（本地/远程地址、状态、PID、占用进程完整命令行），状态筛选 + 关键字搜索（端口/PID/进程/IP/命令行），admin 可结束占用进程释放端口（确认框预览 `Stop-Process` 命令 + 审计），系统关键进程（PID 0/4/8）拒绝操作，只读账号仅可查看 |
| 进程管理 `/process` | 全量运行进程列表，内存/CPU 占用率（1.5 秒差分采样，小字附累计 CPU 时间）/PID/名称排序，关键字搜索（进程名/PID/路径），admin 可结束进程释放资源（确认框预览 `Stop-Process` 命令 + 审计），系统关键进程（PID 0/4/8）拒绝操作，只读账号仅可查看 |
| 事件查看器 `/events` | Windows 事件日志查询（System/Application/Security），按级别（严重/错误/警告/信息）与起止日期时间筛选，关键字搜索消息/来源/事件 ID，支持屏蔽关键字（逗号分隔，隐藏高频噪音事件），最新在前，单次最多 500 条，只读功能 |
| 本地用户 `/users` | 本地账户列表（启用/锁定状态、上次登录、密码最后设置），admin 可解锁（`Unlock-LocalUser`）、启用已禁用账户（Guest 禁止启用，UI 隐藏 + 后端 403）、重置密码（`net user`，密码 env 注入不落日志），全部操作确认框 + 命令预览（密码打码）+ 独立审计，只读账号仅可查看 |
| 环境变量 `/env` | Machine / User 作用域环境变量管理：列表、搜索、新增/编辑/删除（`SetEnvironmentVariable`，值 env 注入不落日志）；全员可用的「查看」只读弹窗（避免误触编辑，只读账号仅此操作）；Path 等分号分隔值支持 Windows 风格列表编辑器（拆分行编辑后一键回写）；30 个系统关键变量（Path/ComSpec/OS 等）禁止删除（UI 置灰 + 后端 400 双重拦截）；敏感变量（含 pass/token/key 等）值自动打码，查看走 `/env/reveal`（admin + 审计），编辑打开时按需回填 |
| 证书管理 `/certs` | LocalMachine 常用存储区（My/WebHosting/Root/CA/TrustedPeople/TrustedPublisher）证书浏览：主题/颁发者/指纹/有效期（过期红 / 30 天内橙 / 正常绿）/SAN/私钥标识，状态筛选 + 关键字搜索；详情弹窗（算法/密钥位长/EKU/序列号）；admin 可上传证书（.cer/.crt/.pem 公钥免密码、.pfx/.p12 需导入密码，密码 env 注入不落日志）、导出 .cer/.pem/.pfx（pfx 走一次性下载 token + 随机密码仅展示一次）与删除证书（确认框预览 `Remove-Item` 命令 + 审计），只读账号仅可查看 |
| SMB 共享 `/smb` | 三 Tab 浏览：共享目录（本地路径/描述/活动连接数/访问权限徽章）、客户端会话（计算机/SMB 版本/用户/打开文件数/空闲时长/接入时间）、打开的文件（路径/共享内相对路径/打开者/锁定数/加密与签名标记）；**NTFS 权限联动**：共享列表每行可查看底层目录的 NTFS ACL（所有者/账户/允许或拒绝/权限/是否继承，NTFS 层 Everyone 暴露红色标记），新建共享与权限变更自动镜像到 NTFS ACL（icacls：Read→RX、Change→Modify、Full→FullControl，继承到子目录/文件）；admin 可新建共享、编辑权限（分组行编辑器：Read/Change 级别 + Full 锁定行（**Everyone 例外可删除**），diff 应用为 revoke + grant，不断开现有连接）、取消共享（活动用户警告）与断开会话/关闭文件，全部确认框预览命令 + 审计；系统管理共享（ADMIN$/C$/IPC$ 等）禁止取消；只读账号可查看（含 NTFS 权限） |
| 防火墙 `/firewall` | Windows 防火墙管理：Domain/Private/Public 三配置文件状态卡（启用状态 + 默认入站/出站动作，禁用前红色警示确认）；全量规则列表（PortFilter 批量映射免逐条查询）、方向/动作/配置文件/状态四维筛选 + 名称/组/端口/描述搜索；admin 可启用/禁用规则、新建规则（方向/动作/协议/端口/配置文件/描述，端口支持逗号多段与范围）与删除规则（确认框），全部操作审计，动态值 env 注入不落日志，只读账号仅可查看 |
| Hosts/DNS缓存 `/dns` | hosts 文件在线编辑（路径固定 `C:\Windows\System32\drivers\etc\hosts`，整文件替换，保存前自动生成时间戳备份 `hosts.bak-…` 并保留最近 20 份，备份列表可载入编辑框回看）；DNS 客户端缓存查看（`Get-DnsClientCache`：记录/数据/类型/TTL，关键字搜索）与一键清空（`Clear-DnsClientCache`）；hosts 编辑与清缓存非只读可用 + 审计，缓存查看全员可用 |
| 已装更新 `/updates` | 已安装 Windows 更新查看（只读，`Get-HotFix`）：更新类型/补丁编号/安装日期（降序）/安装者，前端关键字实时过滤 + 刷新；仅查看安装了什么，不做安装/卸载，全员可用 |
| 重启/关机 `/power` | 本机与远程重启/关机管理：本机延迟计划（shutdown.exe，0~600 秒延迟窗口内可随时取消，双重确认框含面板自身中断红色警示）；远程操作（IP + 账号密码 + 理由），DCOM/WMI 通道零预装（New-CimSession + Win32ShutdownTracker）可选 WinRM，连通性预检（TCP 135 / Test-WSMan）；理由写入系统事件日志 1074 并在页面展示近 24h 关机/重启事件，全部操作审计、密码 env 注入不落日志，admin 专属，只读账号仅可查看事件 |
| 临时授权 `/tpam` | Self-TPAM 临时特权账号（release 场景）：admin 输入 CR/IN 编号 + Staff ID 一键生成 `<StaffID>_tpam` 临时账号（admin 权限，同名重新生成即续期换密码），有效期 4 小时；随机密码仅在生成时展示一次（落盘仅 bcrypt 哈希），支持一键复制；生效账号列表（创建/到期时间 + 剩余时长）与吊销（确认框）；过期或吊销后立即无法登录，已登录会话在下一次请求时被强制登出，生成/吊销均审计 |
| 企业认证 `/login` | 可选 LDAP / AD 企业目录认证：`auth.mode` 三模式（local / ldap / both，both 登录页提供方式选择器）；AD 走 PrincipalContext 校验、通用 LDAP 走 LdapConnection + bindTemplate（ldaps 支持），密码仅经环境变量注入不落命令与日志；登录用 Staff ID，角色映射读 `data/auth-map.csv`（staffid,role，改完即生效）或组映射 `auth.ldap.groupRoleMap`，**未映射默认拒绝登录**；LDAP 不可达时可按 `allowLocalFallback` 回退本地账号（审计记「LDAP 回退登录」，输错密码绝不兜底）；TPAM 临时账号等本地账号不受影响 |
| 设置 `/settings` | 快速访问目录配置（即时生效） |
| 部署向导 `/setup` | NSSM 服务安装说明 + 本机环境检测（Node/NSSM/服务状态）、Windows 防火墙配置文件与端口放行规则检测、防火墙放行命令与 GCP GCE MIG VPC 防火墙 tag 配置指引，命令一键复制 |
| 简易部署 `/deploy` | 上传 zip 压缩包原地更新程序：预检（结构白名单校验 + 自动剥离 node_modules + 拒绝 data/logs/backups/.env）、确认后自动备份当前版本到 `backups/`（保留最近 5 份）再覆盖解压；重启后若首次启动失败，启动门卫自动回滚到部署前版本；备份列表一键手动回滚（确认框 + 审计）；页面明示压缩包规范与「先在 low environment 多次验证再上 production」风险提示，admin 专属 |
| 全局 | 登录限流、CSRF 防护、会话认证、审计日志、错误兜底页、多语言（英文/简体中文） |

## 更新日志

当前版本：**v2.0**（Node.js 版）。完整变更见 [提交历史](https://github.com/moshowgame/windows-remote-admin/commits/main)。

### 2026-Q4 —— 生产就绪，持续迭代，实用性提升📈

- **2026-12-21**：文件管理与日志查看交互体验优化（第一批）：① 文件多选收敛为当前目录语义，切换目录、删除/重命名后自动剔除失效选择；过滤后全选只作用于可见条目；含文件夹的批量删除必须输入 `DELETE`。② 确认框重排——下载/编辑/查看日志/压缩/解压/打包下载直接执行，删除使用专用对话框；新增常驻任务中心（自动展开、进度角标、在文件夹中显示、复制路径、手动移除；完成后持续保留，每用户最多 50 条）。③ 日志选中文件与高亮关键词统一状态并同步 URL；Grep 结果块绑定各自文件，切换文件不再串结果；补齐扫描中/已暂停/已达命中上限/出错重试等明确状态。④ 实时日志改为智能跟随：上滚阅读历史时暂停滚底并提示新日志条数，可暂停/恢复跟随；加载更早历史保持视口锚点；SSE 断线重连后自动补拉；服务端立即 flush SSE 响应头。⑤ 文件浏览增加局部 loading，路径输入失败恢复实际目录，路径/收藏/最近访问跳转保留排序。

- **2026-12-21**：文件管理与日志页交互形态升级（第二批）：① 文件行改为「主操作 + 更多菜单」，文件夹也支持重命名/删除；新增方向键、`Shift` 连选、`Home/End`、`Enter`、`Space`、`F2`、`Delete`、`Ctrl/⌘+F`、`Ctrl/⌘+A` 等键盘操作；批量操作条仅在选中后出现；行菜单固定定位、支持键盘导航、`Esc` 关闭并恢复焦点。② 预览查看器升级：预览先以 loading 态立即打开；文本支持行号、换行、字号、当前页查找/命中定位、跳转页码、复制本页；图片支持缩放/旋转/适应窗口；ZIP 支持条目过滤；增加下载/编辑/定位按钮，统一模态焦点陷阱与关闭后焦点恢复。③ 日志页统一为一个搜索入口（回车高亮、`Ctrl/⌘+Enter` 搜索全文）；扫描范围改为「近 1/7/30 天」快捷按钮 + 可折叠高级筛选，文件栏桌面端吸顶；查看器新增级别筛选/着色、换行、行号、字号、时间定位，高亮改为不区分大小写。④ 上传前检查同名文件，冲突时可选「保留两者（自动改名）/覆盖/跳过」，结果分别统计；移除工具栏常驻覆盖复选框。⑤ 新增配套回归测试，覆盖交互接线、预览页码、上传冲突策略与日志工具条。

- **2026-12-21**：修复图标与页面样式问题：① 补齐 Tabler Icons 3.59 的 49 个 woff2 字体分片，更新 `copy-assets.js` 按图标 CSS 引用自动复制/清理分片字体并校验完整性，解决全站图标显示为方框；② 修复 API 调试页在 `card-body` 内误用 `card-header-tabs` 造成标签栏负边距溢出、与输入框重叠；③ 修复 Hosts / DNS Cache 侧栏与标题使用不存在的 `ti-dns` 图标类的问题，并批量替换其它失效的填充/旧版图标类。

- **2026-12-06 ~ 2026-12-18**：**HTMX + Alpine 全站交互改造**：① 一期（12-06）将服务、进程、环境变量、防火墙、任务计划、证书、控制台、部署、编辑器、任务、TPAM、更新、设置、网络等管理页的交互统一迁移为「EJS 服务端渲染 + Alpine `x-data`/`x-model` 页面状态 + HTMX `hx-get`/`hx-post`/`htmx.ajax` 局部刷新」，淘汰各页零散的手写 DOM 操作与字符串拼接 HTML；② 二期（12-13）完成文件管理与登录页的 HTMX 化，并同步做 UI 打磨：侧栏分组与菜单搜索、亮/暗主题 store 切换、`theme.css` 设计令牌与统一组件样式；③ 收尾（12-18）：页面初始状态/文案改由 JSON script 注入，新增 `jsonForScript` 安全序列化防止脚本注入；日志 Grep 改为 `indexOf` 驱动并增加单批 256MB / 8s 时间预算、字节级游标、单行与输出上限，GB 级日志可多批续扫且不卡死；补齐 HTMX 请求被取消/重复提交时的按钮解锁与访问日志 query 脱敏、`trustProxy` 收紧等配套加固。

- **2026-11-21**：新增 **Hosts/DNS缓存 `/dns`** 与 **已装更新 `/updates`** 两个查看/编辑模块：① hosts 文件在线编辑——路径固定不开放自定义，整文件替换保存，保存前自动时间戳备份（保留最近 20 份自动清理最旧），备份列表可一键载入编辑框回看，临时文件 + rename 原子替换防半写；② DNS 客户端缓存查看（`Get-DnsClientCache`，记录/数据/类型（RFC 类型号转名称）/TTL，关键字搜索）与一键清空（`Clear-DnsClientCache`）；③ 已安装 Windows 更新只读查看（`Get-HotFix`：类型/编号/安装日期降序/安装者，前端关键字实时过滤），明确不做安装/卸载；写操作（保存 hosts / 清缓存）非只读账号可用 + 审计，缓存与更新查看全员可用

- **2026-11-21**：文件管理 / SMB 共享四项实用性优化：① 上传支持**覆盖同名文件**（勾选后强制写入直接覆盖，结果逐条提示「已覆盖」；不勾选保持旧行为自动改名 `name_时间戳.ext`）；② 文件浏览器支持**局域网 UNC 共享路径**（`\\nas\share\data` 直达浏览，`pathWhitelist` 白名单兼容 UNC 条目，设备路径 `\\.\` `\\?\` 与裸服务器名仍拒绝）；③ SMB 共享 **NTFS 权限联动**——共享列表每行可查看底层目录 NTFS ACL（所有者/账户/允许或拒绝/权限/继承，NTFS 层 Everyone 暴露红色角标），新建共享与权限变更自动镜像到 NTFS ACL（icacls，失败不回滚、警告提示），**Everyone 可删除**（Full 锁定行例外放开，前端解锁 + 服务端不再强制回填）；④ 全局修复行操作下拉菜单被滚动容器裁剪问题（文件少的目录首行 / 文件多的目录末行菜单自动翻转到视口内，表格类页面统一受益）

- **2026-11-08**：新增企业认证（LDAP / AD）：`auth.mode` 三模式（**local** 默认本地 entitlement.csv / **ldap** 企业目录 / **both** 登录页提供「本地账号 / LDAP」方式选择器）；AD 用 PrincipalContext `ValidateCredentials`，通用 LDAP 用 LdapConnection + bindTemplate（如 `CORP\{username}` 或 `uid={username},ou=people,dc=corp`），支持 ldaps；登录凭 Staff ID，角色映射读 `data/auth-map.csv`（staffid,role 两列 + # 注释，每次登录读盘改完即生效）或 AD 组映射 `auth.ldap.groupRoleMap`，**staffid 未映射默认拒绝登录**（零信任：不会因目录里有账号就能进）；错误码精细化：49 凭据错直接拒绝、81 服务不可达才可按 `allowLocalFallback` 回退本地账号（审计记「LDAP 回退登录」），密码仅经 spawn 环境变量注入不落命令串与日志；LDAP 组查询经 RFC 4515 过滤器转义防注入；TPAM 临时账号走本地认证不受影响（both 模式登录页选「本地」即可）

- **2026-11-08**：新增 API 调试 `/http`（简易 HTTP 客户端）：粘贴 curl 一键解析自动填充（bash 风格 tokenizer，支持单双引号/反斜杠转义/续行符/`-u` Basic Auth/多段 `-d` 合并/`-d` 缺省推断 POST），GET/POST/PUT/PATCH/DELETE/HEAD/OPTIONS 七种方法 + Headers/查询参数/Body 纯文本 Tab 编辑（有 Body 未指定 Content-Type 时默认 application/json）；服务端 fetch 单次代理，无状态不落盘、不存历史、不带 Cookie，方法白名单 + http(s) URL 校验、响应 2MB 截断 + 60s 超时，响应展示状态码徽章/耗时/响应头/JSON 自动美化；审计仅记 method/url/结果（header 与 body 不落日志防敏感 payload 泄漏），只读账号不可发送

- **2026-11-08**：服务管理新增**内置 NSSM 服务注册/卸载**：可视化填表 + 实时命令预览，一键把任意程序注册为 Windows 系统服务（开机自启、崩溃 5 秒后自动拉起、stdout/stderr 日志 10MB 轮转），相当于把 NSSM 助手内嵌进面板——不用记命令、不用写脚本，快速 setup 服务资源。内置四种模板：**Node.js**（JS 入口脚本）、**Java**（JAR 包，自动 `-jar`）、**PowerShell**（PS1 脚本，自动 `-NoProfile -ExecutionPolicy Bypass -File`）与**自由模板**（任意可执行文件）；三种语言模板可执行文件留空自动探测（node.exe / java.exe / powershell.exe 经 Get-Command）。公共配置：服务名/显示名/描述、启动类型（自动/手动）、附加参数、工作目录、日志目录、安装后立即启动；**卸载**走操作下拉（`sc.exe delete`，30+ 受保护系统服务黑名单拦截误删）。动态值全部 env 注入不经 PowerShell 解析器，注册/卸载均审计，失败时模态框保持打开便于修改（需要服务器 PATH 中已提供 nssm.exe）

- **2026-11-08**：新增 Self-TPAM 临时授权 `/tpam`（release 场景临时特权账号）：admin 输入 CR/IN 编号 + Staff ID，生成 `<StaffID>_tpam` 临时账号（admin 权限，用于 release 窗口期授权），有效期 4 小时；随机 16 位密码（去除易混淆字符）仅在生成响应中展示一次，落盘仅存 bcrypt 哈希（`data/tpam.json`），支持一键复制；生效账号列表（创建/到期/剩余时长）+ 吊销确认框；账号过期或吊销后立即无法登录，已登录会话在认证钩子中强制登出；对同一 Staff ID 重新生成即续期（换新密码、TTL 重置）；生成/吊销均审计（不记密码），只读账号无此入口

- **2026-11-02**：新增环境变量 `/env`、证书管理 `/certs`、SMB 共享 `/smb`、防火墙 `/firewall`、重启/关机 `/power` 五大系统管理模块（写操作全部确认框预览命令 + 逐条审计，动态值 env 注入不落日志）：
  - **环境变量 `/env`**：Machine / User 双作用域增删改；30 个关键系统变量禁删（UI 置灰 + 后端 400 双拦截）；敏感值打码 + 按需 reveal（admin + 审计）；作用域筛选 + 已有变量作用域锁定；Path 等分号分隔值支持 Windows 风格列表编辑器；全员可用的只读「查看」弹窗防误触编辑
  - **证书管理 `/certs`**：LocalMachine 六大存储区浏览（有效期三色预警、指纹列、SAN/EKU 详情）；上传证书（.cer/.crt/.pem 免密码、.pfx/.p12 需导入密码）；导出 .cer/.pem/.pfx（pfx 走一次性 token，随机密码仅展示一次）与删除
  - **SMB 共享 `/smb`**：共享目录 / 客户端会话 / 打开的文件三 Tab 浏览；共享新建、权限 diff 编辑（revoke + grant 不断开连接）、取消共享（活动用户警告）、断会话 / 关文件；Everyone 暴露检测（列表红色警示徽章 + 「仅看 Everyone 暴露」筛选开关 + 新建默认不授予 Everyone + 编辑器实时警示建议移除）
  - **防火墙 `/firewall`**：Domain / Private / Public 三配置文件状态卡（禁用前红色警示确认）；全量规则浏览（PortFilter 批量映射免逐条查询）、方向 / 动作 / 配置文件 / 状态筛选 + 关键字搜索；规则启停、新建（端口支持多段与范围）与删除（确认框）
  - **重启/关机 `/power`**：本机延迟关机 / 重启（shutdown.exe，双重确认框含面板中断红色警示，延迟窗口内可随时取消）；远程操作（IP + 账号密码 + 理由）：DCOM/WMI 零预装通道（New-CimSession + Win32ShutdownTracker）可选 WinRM，连通性预检（TCP 135 / Test-WSMan）；理由写入事件日志 1074 并展示近 24h 关机 / 重启事件；密码 env 注入不落日志
  - 顺带修复 PowerShell 子进程 PSModulePath 被父进程（PS7）污染导致 `Cert:` 驱动器缺失的底层问题（惠及全部 PS 命令）
- **2026-11-01**：PowerShell 控制台交互升级：内嵌终端式多行输入（Enter 执行 / Shift+Enter 换行，中文输入法友好）、经典 PowerShell 深蓝配色；新增命令自动补全（服务端 Get-Command 全集，Tab 接受 / ↑↓ 切换 / Esc 关闭）与历史前缀搜索（历史面板点击回填）
- **2026-11-01**：新增后台长任务：命令/脚本提交为独立 Job（与交互会话解耦、每用户并发 ≤3），SSE 实时推送输出、超时预算（10 分钟~24 小时）、随时终止，任务历史保留 24 小时；终端 : 任务面板 7:3 布局，终端高度可拖拽调节（localStorage 记忆、双击恢复），任务提交开关（后台任务 / 脚本模式）内嵌终端底部，提示随状态三态切换
- **2026-11-01**：新增简易部署 `/deploy`：上传 zip 原地更新（结构白名单预检 + 自动剥离 node_modules + 拒绝运行时目录）、自动备份（保留 5 份）与一键手动回滚；启动门卫在首次启动失败时自动回滚到部署前版本（端口占用等环境性错误不误判），启动结果落盘并在页面展示（含补写审计），未确认上传包 24h 自动清理，全程审计，admin 专属；配套 `npm run pack:deploy` 一键生成符合规范的部署包（含 vendor 静态资源）

- **2026-10-31**：易用性改进，编辑器新增"返回文件管理"快捷按钮（跳回最后浏览目录）；文件列表单文件目录保持一致最小高度；
- **2026-10-31**：审计日志精简：目录浏览 / 日志查看等纯查看操作与未登录的页面访问不再写审计（仅上传 / 下载 / 保存 / 删除等写类与下载类行为保留），访问日志仍全量记录保证可追溯
- **2026-10-31**：新增任务计划管理 `/tasks`：全量计划任务列表（程序命令行、上次运行/结果/下次运行），文件夹 + 状态 + 名称模糊筛选；运行/终止/启用/禁用/删除（确认框预览命令 + 审计）；XML 全保真编辑 + 快速编辑表单（描述/程序/参数/起始于/权限，即时写回 XML）；结构化新建任务（once/daily/hourly/boot/logon 触发器，任务文件夹 COM 自动创建）；`\Microsoft\` 系统任务操作红色软警示；只读账号仅可查看
- **2026-10-28**：新增进程管理 `/process`：全量进程列表（200+ 进程单次拉取），内存/CPU 占用率/PID/名称排序，关键字搜索（进程名/PID/路径）；CPU 占用率为 1.5 秒差分采样（贴近任务管理器口径），小字附累计 CPU 时间；admin 可结束进程释放资源（确认框预览 `Stop-Process` 命令 + 审计，系统关键进程 PID 0/4/8 保护）
- **2026-10-24**：压缩/打包操作增加二次确认框（条目数 + 文件名预览），避免误触发；新增 NSSM 服务管理脚本（`Service.cmd` 双击菜单 + `scripts/service.ps1`）与 `.env` 自动加载（程序目录基准，不覆盖已有环境变量）；新增部署向导 `/setup`（环境检测、Windows 防火墙放行检测、GCP GCE MIG 防火墙 tag 指引、命令一键复制）；UI 流畅性优化（页面过渡动画、局部刷新加载指示、长列表 sticky 表头、滚动条美化、按钮微交互）；README 界面预览覆盖全部页面截图
- **2026-10-22**：新增本地用户管理 `/users`：账户列表、解锁/启用（Guest 保护）、密码重置（admin 专属，确认框 + 命令预览 + 独立审计）
- **2026-10-21**：新增事件查看器 `/events`（级别/起止时间筛选、关键字搜索、屏蔽关键字）；新增端口/网络视图 `/net`（TCP/UDP 连接 + 占用进程完整命令行，admin 可结束进程释放端口）；明确 Node.js 20+ 版本要求
- **2026-10-20**：多语言支持（英文/简体中文，右上角一键切换）；新增只读账号角色（readonly，写操作前后端双重拦截）
- **2026-10-11**：以 Node.js（Fastify v5 + HTMX）完整重构并发布 2.0；新增系统服务管理 `/services`（单/批量启停、重启、禁用，确认框预览命令、逐条审计）；日志监控新增 GREP 全文件扫描模式；界面视觉升级 2.0

### 2025-03 ~ 2025-04 —— Java&Spring Boot 初版，探索者号

- **2025-04-06**：文件管理器支持自定义路径；执行器新增编码选择与常用命令快速输入；日志浏览器新增查询范围天数限制；审计日志精简（列表/读取类操作不计入）
- **2025-03-27**：日志组件切换 log4j2
- **2025-03-09 ~ 03-11**：新增日志浏览器 LogViewer（文件名通配匹配 + 内容查找）、编辑器更换 CodeMirror5、Shell 修复历史命令/路径问题并新增防抖与可定制审计日志配置、文件管理器文本浏览区域下移
- **2025-03-03 ~ 03-09**：实现文件目录浏览与文本预览、文件下载、TextViewer 优化、登录页与 Landing Page（静态资源本地化）
- **2025-03-02**：项目初始化

## 界面预览

> 界面支持英文 / 简体中文一键切换，以下截图为中文界面。

**登录页**（默认账号 `admin / admin123`）

![登录页](screencap/login.png)

**系统概览** —— OS / CPU / 内存 / 磁盘 / 运行时间 / 进程 Top10，自动轮询刷新

![系统概览](screencap/dashboard.png)

**PowerShell 控制台** —— 连续会话、命令自动补全、历史前缀搜索与历史面板、超时保护、执行耗时显示

![PowerShell 控制台](screencap/console.png)

**文件资源管理器** —— 目录浏览、多选批量操作、上传/下载、收藏夹与快速访问

![文件资源管理器](screencap/files.png)

**类型感知文件预览** —— 文本分页 / 图片 / zip 条目 / 二进制元数据，超限与失败直接提示

![文件预览](screencap/files-modal-preview.png)

**文本编辑器** —— 行号与行列状态、Ctrl+S 保存、自动 `.bak` 时间戳备份

![文本编辑器](screencap/editor.png)

**日志监控** —— 通配符过滤、关键词高亮、Grep 全文件搜索、SSE 实时 tail

![日志监控](screencap/logs.png)

**服务管理** —— 启停 / 重启 / 启动类型切换 / 批量操作，确认框预览命令、操作即审计

![服务管理](screencap/services.png)

**任务计划** —— 任务计划程序库管理：文件夹/状态/名称筛选、运行/终止/启用/禁用/删除、XML 全保真编辑 + 快速编辑、结构化新建

![任务计划](screencap/tasks.png)

**端口/网络** —— TCP/UDP 连接与占用进程完整命令行、结束进程释放端口，确认框 + 审计

![端口/网络](screencap/net.png)

**进程管理** —— 全量进程列表、CPU 占用率（差分采样）/内存排序、结束进程释放资源，确认框 + 审计

![进程管理](screencap/process.png)

![进程管理确认框](screencap/process-confirm.png)

**事件查看器** —— 按日志源/级别/时间范围/关键字查询 Windows 事件日志，支持屏蔽关键字

![事件查看器](screencap/events.png)

**本地用户** —— 账户状态一览，解锁 / 启用 / 重置密码（admin 专属，确认框 + 审计）

![本地用户](screencap/users.png)

**部署向导** —— 环境检测、NSSM 服务安装说明、Windows 防火墙放行检测、GCP GCE MIG 防火墙 tag 指引，命令一键复制

![部署向导](screencap/setup.png)

**设置** —— 快速访问目录配置，保存即时生效

![设置](screencap/settings.png)

**错误兜底页** —— 404 / 500 / 403 / 429 语义化提示

![错误兜底页](screencap/error-404.png)

## 功能详细说明

### 系统概览 `/dashboard`

- 卡片直出：操作系统版本、CPU 使用率与型号、内存占用（已用/总量）、开机运行时间
- 本地磁盘：所有盘符容量与使用率进度条
- 内存占用 Top 10 进程表，右上角"刷新进程"手动刷新，整页自动轮询

### PowerShell 控制台 `/console`

- **连续会话**：命令在同一 PowerShell 会话中依次执行，`cd`、变量、函数、已加载模块跨命令保留；按用户名隔离会话，空闲 10 分钟自动回收，命令超时强杀后自动重建（状态重置）
- **后台长任务独占右侧面板**（自动补全已覆盖原快捷命令场景）：右侧面板仅任务列表（每条附「详情」按钮）；终端 : 任务面板 = **7:3** 布局，大屏页面容器放宽至 99%；任务列表与终端输出等高、内部滚动；终端高度/字号随视口自适应（34" 带鱼屏 ~ 15" 笔记本），并可**拖拽调节高度**（页面标题下拖拽条，localStorage 记忆，双击恢复自适应）
- 输入框支持 Enter 执行、↑↓ 翻阅命令历史，可一键清屏；输入行为内嵌终端的 textarea，**支持多行命令**（Enter 执行 / Shift+Enter 换行，自动增高，↑↓ 仅在首/末行接管历史），回显按行渲染 `PS>` / `>>` 提示符
- **命令自动补全**：输入 ≥2 个字符即弹出候选下拉（服务端提供真实 `Get-Command` 全集，进程级缓存 + 静态种子兜底），↑↓ 循环选择、Tab 接受、Esc 关闭；候选同时按前缀与包含匹配排序
- **命令历史增强**：↑↓ 按**当前输入前缀**过滤历史（↑ 逐条回溯、↓ 返回草稿）；卡片头「历史」按钮展开历史面板（最新在前），点击条目回填输入框；历史保留最近 100 条（localStorage）
- 终端采用经典 PowerShell 深蓝配色（#012456），输出区与输入行连成一体，更贴近真实控制台观感
- 超时保护：命令超过 `psTimeoutMs`（默认 60s）强制终止进程树
- 输出上限 2MB，超出自动截断并提示；显示退出码与执行耗时（毫秒）
- 命令以 Base64(UTF8) 传递并 Invoke-Expression 执行，避免中文与特殊字符乱码
- **后台长任务**：终端输出卡**底部选项条**（输入行下方：作为后台长任务运行 / 超时预算 / 脚本模式），右侧提示随状态切换——未勾选显示「直连模式：响应直接输出到终端」，勾选后显示「后台任务：点击执行提交」，脚本模式再切为「后台 .ps1 任务（无直接输出）」；勾选后点击「执行」即把**终端输入框**内容作为独立 Job 提交（每用户并发 ≤3），不占用交互会话与串行队列；输出经 SSE 实时推送到任务面板与详情窗口，运行中可随时终止（确认框 + taskkill /T /F + 审计）；超时预算默认 30 分钟，可选 10 分钟~24 小时
- **脚本模式**：勾选后终端**输出框变为约 10 行高的深色脚本编辑区**（与终端同配色，可纵向拉伸），多行 `.ps1` 内容（支持 `param()` 与多行语法）在此编辑，点「执行」以临时脚本文件方式运行（UTF-8 BOM，兼容 PS 5.1 中文），结束后自动删除；取消勾选恢复输出框
- 任务历史保留 24 小时并持久化，服务重启后遗留运行任务自动标记失败；提交/终止写审计日志，只读账号仅可查看

### 文件管理 `/files`

- **浏览**：面包屑导航 + 路径栏直达；表头可按 名称 / 大小 / 修改时间 排序；**支持局域网共享 UNC 路径**（路径栏直接输入 `\\nas\share\data` 即可浏览，白名单 `pathWhitelist` 同样可用 UNC 条目收敛范围）
- **多选**：支持跨目录勾选（切换目录不丢选择），批量 压缩 / 打包下载
- **上传**：单文件上限 `uploadMaxMb`（默认 100MB）、单次最多 20 个文件，实时进度条；同名文件默认自动改名 `name_时间戳.ext` 保存（原文件不动），勾选「覆盖同名文件」则强制写入直接覆盖，结果逐条提示「已覆盖 / 另存为」
- **行操作下拉**：菜单被滚动容器裁剪时自动翻转到视口内（首行 / 末行均可完整可见）
- **预览**：类型感知 —— 文本分页（每页 `previewPageLines` 行）、图片、zip 条目列表、二进制仅元数据；文本 >10MB、其他 >50MB 在服务端直接拒绝并 toast 提示
- **压缩 / 解压**：zip 打包与解压受 `extractMaxMb` / `extractMaxFiles` 上限约束，解压强制 Zip Slip 路径校验
- **收藏与快速访问**：任意目录可收藏；侧栏"快速访问"由设置页配置，"最近访问"自动记录跳转足迹
- **长任务**：压缩 / 解压 / 打包下载走按用户串行队列，SSE 实时推送任务进度，避免资源耗尽

### 文本编辑器 `/editor`

- 从文件管理"编辑"进入，或直接访问 `/editor?path=文件路径`；未带 path 显示引导空态
- 行号同步滚动、行列状态实时显示；Ctrl+S 或按钮保存
- 保存前自动生成时间戳备份（`原文件.时间戳.bak`）；支持只读模式防误改
- 仅支持文本文件，可读上限 `readMaxMb`（默认 10MB）

### 日志监控 `/logs`

- **大日志优化**：尾部读取与历史翻页均为固定 512KB 窗口按需读取（100MB / 1GB 文件内存占用恒定）；SSE 增量追加读单次 2MB、最多 4 连读自适应追赶，高频写入不滞后
- **向上翻页**："加载更早 500 行"按字节游标回溯，可一直翻到文件开头，不整读文件
- **Grep 搜索**：全文件流式扫描（单批最多 32MB，游标精确到字节，无重复无遗漏），支持匹配行前后 N 行上下文（组重叠自动合并、省略行数提示）；结果块可固定，固定后可继续搜其他关键字对照
- 扫描指定目录，按通配符（默认 `*.log*`）过滤日志文件，兼容轮转产生的 `.1` `.2` 后缀
- 关键词过滤：输入后回车刷新，匹配内容高亮标记（作用于当前展示行）
- 默认展示最后 500 行；SSE 实时追加新日志，自动跟踪新产生的文件

### 服务管理 `/services`

- **列表**：一次 CIM 查询（`Win32_Service`）展示 名称/显示名、状态、启动类型、PID、登录账户、可执行路径（悬停显示）；顶部统计徽章（总数 / 运行中 / 已停止 / 自动启动未运行）
- **搜索**：按 名称 / 显示名 / 登录账户 实时过滤（400ms 防抖）
- **操作**：启动 / 停止 / 重启 / 启动类型切换（自动 / 手动 / 禁用），操作后列表自动刷新
- **服务注册**（内置 NSSM 助手）：页面右上角「注册服务」打开模板化表单——**Node.js / Java / PowerShell / 自由模板** 四种，前三种可执行文件留空自动探测（Get-Command），入口脚本按模板自动组装参数（Java 加 `-jar`、PowerShell 加 `-NoProfile -ExecutionPolicy Bypass -File`）；公共配置含 显示名/描述、启动类型（自动/手动）、附加参数、工作目录、日志目录（10MB 轮转）、安装后立即启动；表单实时预览将执行的 nssm 命令，确认后一键安装为系统服务（开机自启 + 崩溃 5 秒自动拉起 + 日志重定向），注册失败模态框保持打开便于修改
- **服务卸载**：操作下拉新增「卸载服务」（`Stop-Service` + `sc.exe delete` 标记删除），30+ 受保护系统服务（rpcss / winmgmt / eventlog / mpssvc 等内核与安全关键项）黑名单拦截，UI 与后端双重校验
- **安全**：服务名白名单校验；注册路径/参数正则校验（绝对路径、禁引号与换行）；动态值经 spawn env 注入（不拼接命令串）；所有写操作记录审计日志（操作人 / IP / 服务名 / 动作 / 结果）；注册/卸载需服务器 PATH 中已提供 nssm.exe（卸载走内置 sc.exe 无此依赖）

### 企业认证（LDAP / AD）

面向企业受限环境（如汇丰这类有目录服务的机构），登录账号改用 **Staff ID** 经企业目录校验，角色由本地映射表决定——**目录里有账号不代表能登录**，未映射 Staff ID 默认拒绝（零信任）。

**三种模式**（`config.json` → `auth.mode`）：

| 模式 | 行为 |
|------|------|
| `local`（默认） | 仅本地账号（`data/entitlement.csv` / TPAM 临时账号），行为与旧版一致 |
| `ldap` | 仅企业目录认证；本地账号（含 TPAM）无法登录 |
| `both` | 登录页出现「本地账号 / 企业目录 (LDAP/AD)」方式选择器，任选其一 |

**目录连接**（`auth.ldap`）：

```json
{
  "auth": {
    "mode": "both",
    "ldap": {
      "url": "ldaps://dc01.corp.local:636",   // ldaps 636 或 ldap 389
      "type": "ad",                            // ad（Windows AD）或 ldap（通用目录）
      "bindTemplate": "CORP\\{username}",      // ldap 类型必填：CORP\{username} 或 uid={username},ou=people,dc=corp
      "baseDN": "dc=corp,dc=local",
      "groupFilter": "(&(objectClass=group)(member={username}))", // ldap 类型的组成员查询模板
      "groupRoleMap": [ { "group": "Corp-Admins", "role": "admin" } ],
      "allowLocalFallback": true               // LDAP 不可达（81）时允许回退本地账号
    }
  }
}
```

- `type: "ad"`：走 `PrincipalContext.ValidateCredentials`，组经 memberOf 自动查询（无需 groupFilter）
- `type: "ldap"`：走 `LdapConnection` 绑定 bindTemplate 展开后的 DN，组按 groupFilter 模板查询
- 密码仅经 spawn 环境变量注入（`WRA_LDAP_PASS`），不进命令串、不落日志；组查询用户名经 RFC 4515 转义防注入

**角色映射**：两种方式，优先级 staffid 精确匹配 > 组匹配 > **默认拒绝**

1. `data/auth-map.csv`（推荐，每次登录读盘，改完即生效，可直接用内置编辑器 `/editor` 修改）：

   ```
   # staffid,role（admin / readonly）
   staffid,role
   ZH0001,admin
   zh0002,readonly
   ```

2. 组映射 `auth.ldap.groupRoleMap`：登录用户所在组命中 `group`（大小写不敏感）即赋予 `role`

**错误码语义**：49 = 凭据错误（直接拒绝，**绝不回退**）；81 = 服务不可达（按 `allowLocalFallback` 可回退本地账号，审计记「LDAP 回退登录」）；53 等 = 服务端明确拒绝。登录成功 / 失败 / 映射拒绝 / 回退均写入审计日志（不含密码）。

### 设置 `/settings`

- 快速访问目录的增删改，保存写入 `config.json` 并即时生效（无需重启）

### 简易部署 `/deploy`

面向小版本 / 小功能更新的原地更新：上传 zip 压缩包 → 预检 → 自动备份 → 覆盖解压 → 重启即生效，admin 专属。

- **压缩包规范**（页面同步展示，不满足预检直接拒绝；一键生成请用 `npm run pack:deploy`）：
  - **必须包含**：`package.json`、`server.js`，以及代码目录 `src/` / `views/` / `public/` / `scripts/` 中至少一个
  - **可选包含**：代码目录按需携带，包内出现的目录将整体替换现有同名目录
  - **禁止包含**：`data/`、`logs/`、`backups/`、`.env*`，以及上述白名单之外的任何条目（如 `package-lock.json`、`README.md`、`*.cmd`——预检一律拒绝）
  - **不建议**：`node_modules/`（体积大且易覆盖出错，自动剥离 + 预检警告；依赖变更通过 `package.json` 对比提示，部署后手动 `npm install`）
  - 支持单层包裹目录（如 zip 内全部条目位于同一个顶层目录下，自动剥离）
  - 注意：`public/` 整体替换，vendor 静态资源（Tabler / HTMX / 图标字体）必须随包携带，否则部署后页面样式丢失（`pack:deploy` 已自动处理）
- **预检**：结构白名单校验、文件数（≤20000）与总解压体积（≤500MB）上限、Zip Slip 路径穿越防护、`package.json` 依赖对比（deps 变更需勾选确认）、node_modules 剥离警告
- **部署流程**：上传表单可填写**部署版本号**（默认取最近一次部署版本 +1，仅数字与点），确认后自动备份当前版本到 `backups/deploy-<版本号>-<自动时间戳>/`（保留最近 5 份），再移除包内携带的旧代码目录并覆盖解压
- **启动门卫自动回滚**（`src/boot-gate.js`）：部署写入 `data/deploy-pending.json` 标记，下次重启经门卫启动——启动成功清除标记转正；**首次启动失败（require 报错 / 插件注册失败 / 端口监听失败，60 秒超时未就绪同样视为失败）自动回滚到部署前备份**并退出，由 NSSM / `--watch` / 人工重新拉起旧版本；端口被占用 / 无权限（EADDRINUSE / EACCES）判定为环境问题而非版本问题，不回滚、保留部署与备份交人工处理；最多重试 2 次防循环
- **启动结果持久化**：门卫的每次裁决（转正 / 自动回滚 / 环境错误 / 放弃）落盘 `data/deploy-last-result.json`，`/deploy` 页右栏展示「上次启动结果」卡片，首次被查看时补写审计——进程外发生的自动回滚同样可追溯
- **staging 自动清理**：上传后一直未确认的部署包（`data/deploy-staging/`）超过 24 小时自动清理（启动时 + 每次打开 /deploy 页时）
- **手动回滚**：备份列表一键回滚到任一历史版本（确认框 + 审计）
- **审计**：上传部署包 / 执行部署 / 回滚全部记录审计日志
- ⚠️ **风险提示**（页面常驻横幅）：部署有风险，请先在 low environment 进行多次验证再上 production

### 环境变量管理 `/env`

Machine / User 两个作用域的系统环境变量管理（读写走 `[Environment]::SetEnvironmentVariable`，变量名与值均经 spawn env 注入，绝不拼接进命令串）。

- **浏览**：作用域 Tab 切换、关键字搜索（名称即搜即显）、值长度列；新进程级生效（已运行进程需重启感知）
- **新增 / 编辑**：变量名正则校验（`[A-Za-z0-9_.\-\s()]`），值上限 32000 字符；编辑敏感变量时按需调 `/env/reveal` 回填原值
- **关键变量保护**：30 个系统关键变量（Path / PathExt / ComSpec / OS / SystemRoot / windir 等）禁止删除——UI 删除按钮置灰（换锁形图标）+ 后端 400 双重拦截
- **敏感值打码**：名称含 pass / pwd / token / secret / key / credential / apikey 的变量值默认显示 `••••••••`，查看走 `/env/reveal`（admin 专属 + 审计「查看敏感环境变量」）
- **审计**：保存 / 删除 / reveal 全部审计

### 证书管理 `/certs`

LocalMachine 计算机证书存储区浏览与导出（仅 LocalMachine，不涉 CurrentUser）。

- **浏览**：六大常用存储区切换（My / WebHosting / Root / CA / TrustedPeople / TrustedPublisher）、状态筛选（已过期 / 30 天内到期 / 正常，色块徽章）+ 关键字搜索（主题 / 颁发者 / SAN / 指纹）
- **列表信息**：主题 / 颁发者（CN 提取）、指纹（SHA-1，悬停显示完整值）、有效期与剩余天数、SAN（截断显示）、私钥标识
- **详情弹窗**：完整主题 / 颁发者、有效期、指纹、序列号、签名算法、密钥位长、EKU 用途、SAN 全量
- **上传证书**（admin + 审计）：`.cer/.crt/.pem` 导入公钥（PEM 文本自动转 DER，无需密码）；`.pfx/.p12` 含私钥需填写导入密码（密码 env 注入不落日志）；文件落临时目录导入后即删
- **导出**（admin + 审计）：`.cer` DER 公钥、`.pem` PEM 公钥文本直接下载；`.pfx` 走一次性下载 token（5 分钟 TTL）+ 随机密码，密码仅通过响应头 / Toast 展示一次，不落日志不落审计
- **删除**（admin + 审计）：确认框预览 `Remove-Item Cert:\LocalMachine\<存储区>\<指纹>` 命令
- 动态值（指纹 / 密码 / 存储区）全部 spawn env 注入；列表与详情全员只读可见

### SMB 共享管理 `/smb`

SMB 服务端（LanmanServer）视角的共享管理：谁连进来、开了哪些文件、共享了哪些目录。

- **三 Tab 浏览**（全员可看，刷新 / 关键字搜索）：共享目录（名称 / 本地路径 / 描述 / 活动连接数>0 橙色 / 访问权限徽章组，Full 红 / Change 橙 / Read 绿）；客户端会话（计算机 / 用户 / 连接数 / 空闲 / 接入时间）；打开的文件（路径 / 打开者 / 打开数 / 锁定数>0 红色）
- **NTFS 权限查看**（全员可看，只读信息）：共享列表每行 NTFS 列盾牌按钮打开详情弹窗——所有者、全部 ACL 条目（账户 / 允许或拒绝 / 权限 / 是否继承，显式条目橙色标注）；NTFS 层 Everyone 暴露在行内显示红色 `!` 角标
- **NTFS 权限联动**：新建共享与权限变更（revoke / grant）自动同步镜像到底层目录的 NTFS ACL（`icacls`：Read→ReadAndExecute、Change→Modify、Full→FullControl，`(OI)(CI)` 继承到子目录与文件；账户 env 注入）；NTFS 侧失败不回滚共享权限，以警告 Toast 提示并写入审计
- **新建共享**（admin + 审计）：分组权限行编辑器——账户名 datalist 预置常用组（Everyone / Administrators / Authenticated Users 等）且支持自由输入 `DOMAIN\user`，级别 Read / Change / Full；Full 行默认锁定（防误降权），新建默认预置 `Everyone=Read` + `Administrators=Full`；映射为 `New-SmbShare -ReadAccess/-ChangeAccess/-FullAccess`，共享名 / 本地路径（盘符开头、拒 UNC）白名单校验
- **权限编辑**（admin + 审计，「重新共享」）：预填该共享当前 `Get-SmbShareAccess` 全部条目，保存时与服务端现状做 diff——移除 = `Revoke-SmbShareAccess`、新增/改级别 = `Grant-SmbShareAccess`（改级别自动先收后授），**不中断现有连接**；既有 Full 权限服务端强制保留兜底（**Everyone 例外：允许删除**，安全基线 Everyone 暴露应可一键移除，前端解锁删除按钮 + 服务端不强制回填）
- **取消共享**（admin + 审计）：确认框显示命令与本地路径，`CurrentUsers > 0` 时红色警告仍有用户连接；系统管理共享（`ADMIN$`/`C$`/`IPC$`/`PRINT$`/SYSVOL/NETLOGON 等 `$` 结尾隐藏共享）UI 置灰 + 后端 400 双重拦截
- **断开会话 / 关闭文件**（admin + 审计）：确认框预览受影响客户端用户 / 文件路径与 `Close-SmbSession` / `Close-SmbOpenFile` 命令
- 动态值（共享名 / 路径 / 账户列表 / FileId / SessionId）全部 spawn env 注入；Server 服务未运行时列表降级为友好提示不 500；multipart 表单字段手动流式收集（`request.parts()`）

### Hosts / DNS 缓存 `/dns`

hosts 文件在线编辑与 DNS 客户端缓存查看、清空。

- **hosts 编辑**（非只读 + 审计）：路径固定 `C:\Windows\System32\drivers\etc\hosts` 不开放自定义；等宽字体编辑框整文件替换保存（512KB 上限），保存前在同目录自动生成时间戳备份 `hosts.bak-yyyyMMdd-HHmmss`（保留最近 20 份，超出自动清理最旧），写临时文件后 rename 原子替换防半写；保存成功 Toast 显示备份文件名
- **备份回看**：hosts 卡片头部展示备份数量与下拉列表（名称/大小/修改时间），点击将备份内容载入编辑框（确认框提示会替换未保存修改）
- **DNS 缓存查看**（全员可用）：`Get-DnsClientCache` 列出记录（Entry）/数据（Data）/类型（RFC 类型号转名称，A/CNAME/MX 等）/TTL（秒），关键字搜索 + 刷新按钮
- **清空缓存**（非只读 + 审计）：确认框后执行 `Clear-DnsClientCache`，返回并展示清空后的缓存片段
- 只读账号：hosts 编辑框置为只读、保存 / 清缓存按钮隐藏，缓存查看不受限

### 已装更新 `/updates`

已安装 Windows 更新的只读查看（`Get-HotFix`），仅回答「这台机器装了哪些补丁」，不做安装/卸载/下载。

- 列表字段：更新类型（Security Update / Update / Hotfix 等徽章）、补丁编号（KB……）、安装日期（服务端降序）、安装者（NT AUTHORITY\SYSTEM 等）
- 前端关键字实时过滤（描述 / 编号 / 安装者，输入即筛不请求服务端）+ 刷新按钮（重新拉取 `Get-HotFix`）；更新量数百条无分页压力
- 全员可看，无写接口

### 全局

- 登录按 IP 限流（5 次/分钟）；全站 CSRF 校验；会话 Cookie HttpOnly + SameSite=Lax（24 小时）
- 所有写操作记录审计日志（操作人 / IP / 参数 / 结果）
- 顶栏支持亮 / 暗主题切换（记忆偏好、无闪烁初始化）
- **多语言**：默认英文，支持简体中文，通过侧栏"语言"菜单或登录页链接切换（`/lang/en`、`/lang/zh-CN`），偏好写入 Cookie `wra_lang` 保留 1 年；覆盖全部页面 UI 文案、确认框、Toast 与服务端固定提示（PowerShell 命令、路径等动态数据不翻译；审计日志保持中文记录）
- 错误兜底页覆盖 404 / 500 / 403 / 429，HTMX 请求弹 Toast、浏览器导航渲染整页（含多语言）

## 配置说明

默认配置在 `config.default.json`，可在同目录创建 `config.json` 覆盖（设置页保存的快速访问会自动写入 `config.json`）：

| 配置项 | 默认值 | 说明 |
|--------|--------|------|
| `port` | `12306` | 服务监听端口 |
| `psTimeoutMs` | `60000` | PowerShell 命令超时（毫秒） |
| `uploadMaxMb` | `100` | 单文件上传上限（MB） |
| `readMaxMb` | `10` | 编辑器可读文件上限（MB） |
| `previewPageLines` | `500` | 文本预览每页行数 |
| `extractMaxMb` | `2048` | zip 解压总解压上限（MB） |
| `extractMaxFiles` | `20000` | zip 解压条目数上限 |
| `enableServerOpen` | `false` | 是否允许"服务器打开"（Start-Process），默认禁用 |
| `pathWhitelist` | `[]` | 文件操作路径白名单；为空表示不限制 |
| `quickAccess` | 内置 3 项 | 侧栏快速访问目录 |
| `logRetentionDays` | `30` | 日志保留天数 |
| `auth.mode` | `local` | 登录认证方式：`local`（本地账号）/ `ldap`（企业目录）/ `both`（登录页方式选择器），详见下方[企业认证](#企业认证ldap--ad) |
| `auth.ldap.allowLocalFallback` | `true` | LDAP 服务不可达（81）时是否回退本地账号；凭据错误（49）绝不回退 |

环境变量同样支持写在程序根目录的 `.env` 文件中（参考 `.env.example`，复制为 `.env` 即生效）：`npm start`、`Run.cmd`、`npm run dev` 与 NSSM 服务启动时都会自动加载程序目录下的 `.env`，与启动时所在目录无关；`.env` 中已存在的同名系统环境变量不会被覆盖（外部注入优先）。也可用环境变量直接覆盖：`WRA_PORT`、`WRA_PS_TIMEOUT`、`WRA_UPLOAD_MAX_MB`、`WRA_PATH_WHITELIST`（`;` 分隔）、`WRA_SESSION_SECRET` 等。

### 账号管理

账号存于 `data/entitlement.csv`（`username,password_hash[,role]`）。新账号可先写入一行明文密码 `user,123456`，服务启动时自动哈希迁移。忘记密码时删除对应用户行重启即可，或恢复为明文格式让系统重新哈希。

**只读账号**：第三列写 `readonly` 即创建（如 `viewer,123456,readonly`），登录后不可执行 PowerShell、不可上传，文件页只保留浏览 / 预览 / 下载 / 收藏，服务管理与设置仅可查看，文本编辑器强制只读模式；所有写接口服务端双重拦截（403）。第三列缺省或写其他值均为管理员。

**企业目录账号（LDAP / AD）**：`auth.mode` 设为 `ldap` / `both` 后，登录可改用 Staff ID 经企业目录校验，角色由 `data/auth-map.csv` 映射表或组映射决定，**未映射 Staff ID 默认拒绝登录**；详见[企业认证（LDAP / AD）](#企业认证ldap--ad)。

## 目录结构

```
windows-remote-admin/
├─ Run.cmd / Build.cmd / Pack.cmd  启动 / 构建 / 打包脚本
├─ Service.cmd             NSSM 服务管理（双击菜单，安装/卸载/启停/状态）
├─ server.js               入口
├─ config.default.json     默认配置
├─ config.json             本机覆盖配置（可选，自动生成）
├─ src/
│  ├─ app.js               Fastify 应用工厂（插件/钩子/错误处理）
│  ├─ config.js            配置加载与会话密钥
│  ├─ logging.js           pino 三流日志（app/audit/access）
│  ├─ routes/              auth/pages/dashboard/console/files/editor/logs/settings
│  ├─ services/            entitlement/powershell/filesystem/archive/systeminfo
│  └─ hooks/               认证、审计
├─ views/                  EJS 模板（layouts/pages/partials）
├─ public/                 本地 CSS/JS（静态资源由 copy-assets.js 从 node_modules 复制）
├─ scripts/                copy-assets.js 静态资源复制、pack.js 分发打包
├─ screencap/              功能截图（README"界面预览"引用）
├─ dist/                   npm run pack:code 产物输出（不入版本库）
├─ data/                   entitlement.csv、auth-map.csv（LDAP 角色映射，可选）、.session-key（勿入版本库）
└─ logs/                   app.log / audit.log / access.log（按天轮转，保留 30 天）
```

## 安全注意事项

- **务必修改默认密码**，并将服务部署在可信网络中；本工具可执行任意 PowerShell 命令，暴露公网风险极高
- 所有写操作均记录审计日志（`logs/audit.log`），可追溯操作人、IP、参数
- 登录接口按 IP 限流（5 次/分钟）；全站启用 CSRF 校验；会话 Cookie 为 HttpOnly + SameSite=Lax
- 建议配置 `pathWhitelist` 限制文件操作范围；保持 `enableServerOpen` 关闭除非确有需要
- 密码使用 bcrypt 哈希存储，不保留明文

## 安全审查（Security Review）建议与结果

以下为项目自查的安全审查清单：左侧为已落地并实测验证的机制（结果），供部署前对照；随后给出上线加固建议，也欢迎社区补充更多审查视角。

### 已落地并验证的安全机制（结果）

| 审查项 | 结果 |
|--------|------|
| 认证与会话 | 全站路由强制登录；会话 Cookie HttpOnly + SameSite=Lax（24 小时），会话密钥支持 `WRA_SESSION_SECRET` 环境变量注入 |
| 登录防爆破 | 登录接口按 IP 限流（5 次/分钟），超出返回 429 语义化错误页 |
| CSRF 防护 | 全部写请求校验 CSRF Token（`@fastify/csrf-protection`），HTMX 请求统一携带 `X-CSRF-Token` 头 |
| 命令注入 | 动态值一律经 spawn env 注入 PowerShell（`$env:WRA_*` 引用），从不拼接进命令串；服务名/任务名/PID 等另加白名单正则校验 |
| 路径穿越 | `resolveUserPath` 加固：长度上限 1000、禁控制字符 / 设备路径（`\\.\`、`\\?\`）/ NTFS ADS（第二个冒号）/ Windows 非法字符 / 保留设备名；UNC 局域网共享路径已支持（必须带共享名，`\\server\share` 形式，设备路径与裸服务器名拒绝），可叠加 `pathWhitelist` 白名单（UNC 条目同样生效） |
| 恶意压缩包 | zip 解压强制 Zip Slip 路径校验 + 总解压量 / 条目数上限；长任务按用户串行队列防资源耗尽 |
| 权限分级 | readonly 角色写操作前后端双重拦截（UI 隐藏 + 服务端 403）；系统关键进程（PID 0/4/8）与内置 Guest 账户禁止操作 |
| 审计追溯 | 仅非只读行为写审计日志（上传 / 下载 / 保存 / 删除 / 各类管理操作，操作人 / IP / 参数 / 结果），敏感值（密码等）打码不落日志；目录浏览、日志查看等纯查看操作与未登录的页面访问不写审计（访问日志仍全量记录），避免审计噪音 |
| 密码存储 | bcrypt 哈希存储，历史明文启动时自动迁移哈希；重置密码经 env 注入执行，不进命令串与日志 |
| 输入 / 输出边界 | PowerShell 输出 2MB 截断 + 超时强杀进程树；上传 / 预览 / 编辑均有大小与类型限制（服务端先行拒绝） |
| 供应链与外带 | Tabler / HTMX / 图标字体全部本地化，运行期零外网请求，收窄供应链攻击与数据外带面 |
| 传输安全（TLS） | 应用可选择自身终结 HTTPS（`WRA_HTTPS_*`），TLS 下限**硬编码为 TLSv1.2**（代码常量，无任何配置入口可调低，TLS 1.0/1.1 因此无法被协商），仅保留 ECDHE + AEAD 强套件；反代侧模板 `scripts/security/nginx-wra.conf` 同样只放行 TLSv1.2 / TLSv1.3 |
| HSTS 与 Secure Cookie | 判定「本次请求经 TLS 到达」（应用自身 HTTPS，或受信任反代转发的 `X-Forwarded-Proto`）时，自动下发 `Strict-Transport-Security: max-age=31536000; includeSubDomains` 并给会话 Cookie 追加 `Secure`；明文部署行为与加固前完全一致，不会锁死现有 HTTP 环境 |
| XSS 防护 | 严格 CSP：`script-src 'self' 'nonce-<每请求随机>'`（**不含 unsafe-inline**），24 处内联脚本逐个携带 nonce；数据块经 `jsonForScript()` 转义 `< > &`，杜绝 `</script>` 提前闭合造成的反射型 XSS |
| 安全响应头 | `X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy: no-referrer`、`Permissions-Policy`、`Cross-Origin-Opener-Policy/Resource-Policy`、`base-uri 'self'`、`form-action 'self'`、`frame-ancestors 'none'`、`object-src 'none'` |
| 前端执行面收敛 | htmx 的 eval 通道关闭（`htmx.config.allowEval=false`，`hx-on` / `js:` 前缀误用即报错）；内联 `onclick` 改为事件委托（严格 CSP 会拦截内联事件属性）；CSP 的 `unsafe-eval` 仅保留给 Alpine 标准版构建的表达式求值 |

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
### 上线加固建议（建议）

- **网络层**：切勿直接暴露公网。置于 Nginx / Caddy 反代后终结 HTTPS，并在代理或防火墙做来源 IP 白名单；GCP 建议 MIG 网络 tag + 防火墙规则仅放行可信网段（健康检查网段除外）
- **凭证**：首次登录立即修改默认密码；生产显式设置 `WRA_SESSION_SECRET`（不依赖自动生成）并定期轮换
- **最小权限**：配置 `pathWhitelist` 收敛文件操作范围；保持 `enableServerOpen=false`；日常查看类工作分配 readonly 账号，写操作留 admin 专人使用
- **审计运营**：定期备份并巡检 `logs/audit.log`，可配合事件查看器 `/events` 交叉核账；日志目录纳入备份与保留策略
- **依赖与运行时**：使用 Node.js LTS 并定期 `npm audit` 升级依赖，关注 Fastify 安全公告
- **纵深防御**：NSSM 服务以专用低权限账户运行（`nssm set WRA ObjectName`）而非 LocalSystem；主机保持 Windows 更新与安全基线

## 参与贡献

项目已在 GCP 线上环境长期运行，更多实用功能持续更新中。欢迎通过 Issue 提出使用建议与新功能需求，或直接提交 PR：

- 提交前请运行 `Build.cmd`（依赖同步 + 全量语法检查）确保通过
- 新增写操作请遵循项目惯例：**二次确认框（预览将执行的 PowerShell 命令）+ 独立审计日志 + readonly 角色拦截**，三者缺一不可
- 动态值一律 spawn env 注入（`$env:WRA_*`），禁止拼接命令串；文件操作必须经 `resolveUserPath` 校验
- UI 文案需补充中英双语（`src/i18n-parts/`），涉及界面效果请附截图；README 更新日志请同步一行

## 以 Windows 服务运行（NSSM，可选）

用 [NSSM](https://nssm.cc/)（Non-Sucking Service Manager）把服务注册为系统服务，实现开机自启、崩溃自动拉起。首次部署先运行一次 `Build.cmd`（安装依赖并复制静态资源），把 `nssm.exe` 放入 PATH 或程序目录，然后**以管理员身份**运行 `Service.cmd` 选菜单操作，或执行：

> **提示**：除命令行方式外，面板 `/services` 页已**内嵌同等能力的 NSSM 服务注册助手**——Node.js / Java / PowerShell / 自由模板四种模板，可视化填表 + 命令预览，一键注册/卸载任意程序为系统服务（自启/崩溃拉起/日志轮转参数与下述脚本行为一致），无需记命令即可快速 setup 服务资源，见[服务管理](#服务管理-services)。本节命令行方式适合批量脚本化部署场景。

```bat
rem 安装（默认服务名 WRA；-Port 可选，写入服务环境变量覆盖端口）
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\service.ps1 install -Port 12306

rem 卸载 / 启停 / 状态
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\service.ps1 uninstall
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\service.ps1 status
```

安装脚本自动完成：`SERVICE_AUTO_START` 开机自启、进程意外退出 5 秒后自动重启、stdout/stderr 重定向到 `logs\service-*.log`（10MB 轮转，仅兜底启动崩溃输出——应用日志已由 pino-roll 写入 `logs\`）。运行参数也可用 `-ExtraEnv "K=V"` 追加。

手工命令方式（等价）：

```bat
rem 安装服务：nssm install <服务名> <node.exe 路径> <server.js 路径>
nssm install WRA "C:\Program Files\nodejs\node.exe" "D:\app\windows-remote-admin\server.js"

nssm set WRA AppDirectory "D:\app\windows-remote-admin"
nssm set WRA Description "Windows Remote Admin (Node.js)"
nssm set WRA Start SERVICE_AUTO_START

rem 进程意外退出时自动重启（可选：设置重启延迟毫秒数）
nssm set WRA AppExit Default Restart
nssm set WRA AppRestartDelay 5000

rem 兜底日志：仅捕获启动崩溃等进程级输出
rem 应用自身日志已由 pino-roll 写入 logs\ 并按天轮转，两者互不影响
nssm set WRA AppStdout "D:\app\windows-remote-admin\logs\service-out.log"
nssm set WRA AppStderr "D:\app\windows-remote-admin\logs\service-err.log"
nssm set WRA AppRotateFiles 1
nssm set WRA AppRotateOnline 1
nssm set WRA AppRotateBytes 10485760

rem 可选：用环境变量覆盖配置（变量名见"配置说明"）
nssm set WRA AppEnvironmentExtra WRA_PORT=12306 WRA_PS_TIMEOUT=60000

nssm start WRA
```

常用管理命令（同样以管理员身份）：

```bat
nssm status WRA
nssm restart WRA
nssm stop WRA
nssm remove WRA confirm
```

> 提示：`node.exe` 与程序目录路径含空格时务必带引号；服务默认以 LocalSystem 运行，文件操作权限继承该账户，如需限定可 `nssm set WRA ObjectName <域\用户> <密码>`。

## 反向代理（HTTPS / SSE）

建议置于 Nginx / Caddy 等反代之后终结 HTTPS。**完整加固模板见 `scripts/security/nginx-wra.conf`**（已含：只放行 TLSv1.2/TLSv1.3、禁用会话票据、HSTS 与安全头兜底、登录接口限速、SSE 关闭缓冲、转发 `X-Forwarded-Proto` 以便应用识别 TLS）。

最小可用片段如下（SSE 日志实时监控需要关闭代理缓冲）：

```nginx
location / {
    proxy_pass http://127.0.0.1:12306;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_buffering off;          # SSE 必需
    proxy_read_timeout 3600s;     # 长连接
}
```
