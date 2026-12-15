# 镜析 ColorLens Windows 桌面版 V2.5.0

Windows x64 桌面客户端，应用标识 `cn.colorlens.desktop`。本版从封存的 Windows V2.4.0 继续开发。普通使用只需安装包或完整免安装目录。下文面向维护人员。

## 工程入口

| 路径 | 作用 |
|---|---|
| `shell/main.cjs` | 窗口、菜单、单实例、权限、打包资源、报告、文件另存、整库备份 |
| `shell/preload.cjs` | 受限桌面命令和备份入口 |
| `shell/workspace.mjs` | 本机所有者、请求分发、顺序写入、数据库复制与检查 |
| `engine/migrations/` | 兼容既有记录结构。本机扩展见 `0011_desktop.sql` |
| `engine/scripts/local-db.mjs` | 基于 Node 内置 SQLite 的语句、批处理与迁移 |
| `engine/web/desktop.mjs`、`desktop.css` | 工作区状态、快捷键、备份界面和退出保护 |
| `engine/web/cloud.mjs` | 保留原项目的文件名和界面调用约定，运行时请求只在 `colorlens://local/` 内处理 |
| `engine/web/`、`engine/src/` | 选区测色、记录与结果管理、仪器数据整理及个人台账 |
| `engine/web/components/liquid-glass/` | 沿用组件和相应许可，独立列示 |
| `engine/samples/`、`tests/` | 合成演示素材、基准与验收工具 |

## Windows 构建

本次使用 Windows x64、Node.js 24.21.0、Electron 44.5.1、electron-builder 26.15.3 及 NSIS 工具包 1.2.1。应用运行不依赖系统安装的 Node 或单独的网络服务。维护环境需要 Node 及 npm。首次安装依赖和打包工具通常需要可用网络或预热缓存。在解压后的工程根目录用 PowerShell 运行下列命令。

```powershell
npm.cmd ci
npm.cmd ci --prefix engine
node --test tests/*.test.mjs engine/tests/*.test.mjs
npm.cmd run build
node scripts/verify.mjs
```

`npm.cmd start` 构建界面并启动开发窗口。`npm.cmd run build:dir` 只构建免安装目录。`release/win-unpacked/ColorLens.exe` 需要同目录运行时文件。安装包位于 `release/ColorLens-Setup-2.5.0-win64.exe`。脚本关闭自动发布和签名。`assets/icon.ico` 已由原工作台 `engine/web/favicon.svg` 转换为多尺寸 Windows 图标。

本次实际使用本机预装的开发依赖和已缓存的安装工具，未进行清空缓存后的联网安装。如有现成的官方工具缓存，可将环境变量 `COLORLENS_TOOL_CACHE` 指向同时包含 `nsis-1.2.1/makensis.cmd` 与 `7zip-1.0.0/bin/7za.exe` 的本机目录。默认交由 electron-builder 获取。源码包排除 node_modules、release 和真实实验库。保留 bundle 快照和 runtime 中实际使用的运行组件。重新构建时签名、时间戳和归档压缩可能改变文件哈希。

## 复查交付文件

运行 `node engine/scripts/build.mjs` 后，使用 `node scripts/verify.mjs "完整程序目录\resources\app.asar"` 核对当前源码和本机编译出的资源。校验脚本逐项比对程序资源，另查打包元数据中的名称、版本和入口。`tests/desktop-reference.json` 为五管模拟图预期结果。

桌面交互验收脚本位于 `tests/windows/`。其额外依赖为可由 Node 解析的 Playwright 1.62.1，以及配置 Pillow 的 Python 3.12。用 `CL_PY` 指定 Python 可执行文件，按需用 `CL_EXE` 指定受测的本机 ColorLens.exe。执行 `node tests/windows/acceptance.cjs` 会在该测试目录创建临时用户资料、启动测试窗口、在应用自己的保存对话框中写入样例 ZIP 和 SQLite 副本，并在退出后重开。脚本按中文 Windows 界面和大屏场景编写。它使用独立的本机调试进程，交付应用正常启动不启用调试端口。请勿在测试窗口输入真实科研资料。

## 存储和兼容

正常启动的实验库位于 `%APPDATA%\ColorLensDesktop\Lab\workspace.sqlite`。本机每个 Windows 用户有独立目录。安装版与免安装版在同一 Windows 用户下使用相同的路径。原始数据和备份均未加密。导出前确认有权保存相关文件。ZIP 中的 `colorlens-cloud-1` 是既有文件格式标记，兼容实验记录交换。应用不连接生产数据库。

保留第三方许可。项目继承、版本范围与署名需结合历史工程和贡献记录核实。此工程不含云端密钥和发布证书。

## 眼镜采集与录像

`engine/web/optics.mjs` 和同名 CSS 提供采集界面。`shell/station.mjs` 管理预览、共享帧及导出。`shell/companion.mjs` 处理一次性配对。`shell/media/` 负责视频接收、断流恢复、分段录像与本机语音摘记。启动接收后按所选网卡监听 TCP 1935，显示配对码时使用 TCP 45847。仅在可信的专用局域网使用，应用不修改防火墙。RTMP 段无加密。电脑与手机配对不授予实验库访问权限。

本机录像存放在 `%APPDATA%\ColorLensDesktop\Glasses\videos`，不随实验库备份。请通过应用内录像库导出标准 MP4。FFmpeg 只对可用片段重建容器和索引，保留原有编码。配对使用系统 Windows PowerShell 的证书功能。程序关闭时结束接收，用户还需在眼镜官方 App 停播。

源码压缩包已包含所需 `runtime`，保持路径不变。模型以 `runtime/whisper` 为工作目录读取。使用前请核对 `runtime/licenses`、`bundle/notices.txt`、引擎第三方组件和相关许可证。交付面向本地验收，公开分发前需复核原生依赖来源和分发条件。构建出的安装程序没有 Authenticode 发布签名。
