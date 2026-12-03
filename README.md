# XinShell

轻量级本地运维终端工具（Go + Wails v2 + React + TypeScript + xterm.js），开箱即用、无云同步、无账号系统。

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
