# XinShell

轻量级本地运维终端工具（Go + Wails v2 + React + TypeScript + xterm.js），开箱即用、无云同步、无账号系统。

## 下载与使用前须知

当前提供 [Windows x64 预发布版](https://github.com/1640204757/XinShell/releases/tag/build-2026-12-03)。在下载页的 Assets 中选择 `XinShell.exe`，可对照页面上的 SHA-256 校验文件。首次使用建议先用测试主机验证自己的连接方式，修改重要文件前保留备份。

### 可能遇到的问题

| 现象 | 原因与处理办法 |
| --- | --- |
| 启动后窗口空白，或刚启动就关闭时没有响应 | 界面依赖 Microsoft Edge WebView2 Runtime。若持续白屏，请检查运行时是否已安装。冷启动测试中，窗口刚创建时的关闭请求偶尔未生效，等界面显示后再关闭即可。 |
| 下载新版本后仍看到旧主机 | 同一 Windows 用户默认共用 `%APPDATA%\XinShell`。需要独立配置时，在新目录放入程序并在首次启动前创建空的 `data` 文件夹。 |
| 换电脑后需要重新输入密码 | 保存的凭据受 Windows DPAPI 保护。主机导出会省略密码和私钥，迁移后需重新配置认证。导出文件仍可能包含主机地址、用户名和备注，分享前请检查。 |
| 取消记住密码后，远程桌面仍使用旧账号 | Windows 凭据管理器可能仍保留对应的 `TERMSRV` 条目。请核对目标地址，按需更新该条目。 |
| SFTP 文件打不开或保存失败 | 在线编辑限 2 MiB 以内的 UTF-8 普通文本。大文件、二进制或其他编码请下载处理。若提示远端版本冲突，先另存草稿并比较差异，再决定是否覆盖。 |
| 断线后草稿还在，却无法保存 | 先把草稿复制到本地，重新连接并打开远端最新文件，再合并修改。关闭程序前请先保存。 |
| 保存后出现大量换行差异 | 混用 LF 和 CRLF 的文件经编辑保存后会统一换行。编辑器底栏会提示目标格式，需要逐行保留时建议下载处理。 |
| 上传、改名或删除耗时较长 | 网络延迟和目录大小会影响完成时间。已提交的删除无法撤销，删除目录会包含子目录和文件。断线后先刷新并核对远端结果，再决定是否重试。 |
| 部分监控指标为空 | 监控主要面向 Linux，结果取决于远端系统、可用命令和账号权限。 |

本版通过了构建、Go 静态检查、竞态测试和部分界面回归。不同外部服务器、原生 RDP、物理串口、长时间转发及大文件传输仍需更多实机验证。反馈问题时请附 Windows 版本、程序版本、操作步骤和脱敏后的报错，遮挡主机地址、账号、密钥和令牌。

## 核心能力

- **统一连接管理**：支持 **SSH 终端**、**Windows 原生 RDP 一键拉起**、**Serial 串口直连**，树形分组、实时搜索。
- **完整安全认证**：
  - 密码登录（勾选「记住密码」通过 Windows DPAPI 加密存盘，不勾选则连接时交互询问）
  - SSH 私钥登录（支持本地文件或粘贴内容，以及加密私钥 Passphrase 弹窗与记住）
  - Keyboard-Interactive 键盘交互验证（兼容 PAM / 2FA / 堡垒机）
  - 主机公钥指纹校验（首次信任 / 变更安全告警 / `known_hosts` 管理）
- **多标签终端 (`xterm.js`)**：透明背景、窗口自适应 Resize、Ctrl+Shift+F 页内搜索、右键选中复制/空选粘贴、断线重连。
- **SFTP 文件管理**：复用同一条 SSH 连接，支持目录导航、多文件上传、下载进度与取消、新建目录、重命名、修改权限、删除，以及双击打开 **CodeMirror 6** 在线编辑远程配置文件（Ctrl+S 直接写回）。
- **实时系统监控（无 Agent）**：复用 SSH 连接每 2.5s 采集 CPU、内存、挂载磁盘、实时上下行网速、系统负载与 Top 进程。
- **自定义背景图片与外观**：本地选图托管、遮罩暗度 / 背景模糊度 / 面板透明度 / 终端字号实时调节。
- **内置轻量 MCP 服务**：仅监听 `127.0.0.1`，Bearer Token 鉴权 + 默认只读安全锁 + 高危命令拦截，方便外部 AI 客户端接入排查服务器问题。

## 便携模式

默认配置和背景图保存在 `%APPDATA%\XinShell\`。如果在 `XinShell.exe` 同级目录新建一个名为 `data` 的空文件夹，程序将自动切换为便携模式，把所有配置和背景图存放在 `./data/` 中。

## 模块结构（方便后续修改扩展）

```text
XinShell/
├── main.go                  # Wails 窗口与本地背景图 AssetServer 入口
├── app.go                   # 统一绑定门面（Wails 自动生成 frontend/wailsjs 类型）
├── internal/
│   ├── model/               # 唯一数据结构定义（前后端共用）
│   ├── crypto/              # Windows DPAPI 加解密
│   ├── store/               # 本地加密配置、known_hosts、背景图托管
│   ├── session/             # 统一终端会话抽象（SSH + Serial + AuthBroker）
│   ├── sftp/                # SFTP 文件操作与流式传输进度
│   ├── monitor/             # 无 Agent Linux 指标采集
│   ├── rdp/                 # Windows 原生 mstsc 启动器
│   └── mcp/                 # 本地 MCP JSON-RPC 2.0 服务端
└── frontend/src/
    ├── components/ui/       # 6 个全站复用通用组件（Modal/ContextMenu/SplitPane/Button/Field/Toast）
    ├── services/            # 统一后端调用与工具函数
    ├── store/               # Zustand 轻量状态管理
    └── features/            # 独立解耦业务模块（hosts/terminal/sftp/monitor/editor/commands/auth/settings/mcp）
```

## 开发与打包

```powershell
# 开发模式（热重载）
wails dev

# 生产打包（输出 build/bin/XinShell.exe）
wails build -clean
```
