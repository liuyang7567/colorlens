# 镜析 ColorLens · Flow 预览 3

Windows x64 隔离预览工程，版本 `3.0.0-preview.3`，应用标识 `cn.colorlens.desktop.flowpreview3`。本分支只用于本轮非眼镜功能、科研工作台界面优化和跨系统联动验收，正式基线仍为 Windows V2.5.0。

## 本轮交付范围

- 科研工作台真实看板与联动，包含范围筛选、最近记录、7/14/30 天实验与去重样本趋势、冻存盒位与来源实验往返。
- 专项模板、独立模板新建、七类版本化补记、批量观察与事件版本历史。
- 样本与冻存、批量建档、库存与设备预约等本机台账联动。
- 离线照片数字与手写读数识别、逐格人工核对、OD/ELISA/qPCR 填表。
- 原图与逐格记录留痕、归档绑定、重启回读和损坏校验。
- P02/P06 事件专项字段、事件筛选、日期范围复盘及旧预览失效。
- 全应用界面一致性、深色主题、关键弹窗、可访问名称与基础对比度修复。

眼镜采集入口、历史 IPC、媒体运行时和 W04 原有代码继续保留。本轮没有连接真实眼镜、摄像头或真实录像，相关功能只确认离线未连接入口，未做实机验收。

## 数据隔离

- 默认用户目录为 `%APPDATA%\ColorLensFlowPreview3-P3`。
- 默认实验库为 `%APPDATA%\ColorLensFlowPreview3-P3\Lab\workspace.sqlite`。
- 与正式版 V2.5.0 及旧 Flow 预览目录分开保存。不会自动迁移正式库。
- 预览版不连接生产数据库、外部模型或遥测服务。所有测试使用虚构模拟数据。
- 界面和部分输出仍明确标注模拟或开发范围，不能作为临床或真实测量结论使用。

## 构建与验证

```powershell
npm.cmd run ui
npm.cmd test
node --test engine/tests/*.test.mjs
npm.cmd run build:dir
node scripts/verify.mjs > ..\evidence\asar-manifest.json
```

免安装程序输出到 `release-flow-p3/win-unpacked/ColorLens-Flow-P3.exe`。打包文件来自 `package.json` 的静态白名单，`scripts/verify.mjs` 会核对 ASAR 内每个文件与工作树、身份字段及禁用路径。

窗口回归脚本位于 `tests/windows`。Playwright 路径写入 `NODE_PATH`，开发版设置 `CL_FLOW_DEV=1`，成品版设置 `CL_FLOW_DEV=0` 与绝对 `CL_EXE`。脚本只控制自己启动的隔离 Electron 进程，使用临时 profile 和离线开关。

## 当前边界

- 安装包未签名，仅作本机隔离预览。
- 真实眼镜、真实录像、真实仪器导出表和真实照片识别精度尚未验收。
- 模拟手写数字仍有误读样例，界面要求逐格人工复核，不得跳过确认。
- 内部运行时含 FFmpeg 等既有媒体组件，外部分发前需要另行完成许可、源码提供义务和签名审查。
- 本轮未推送 GitHub，未发布，未修改正式源码、正式数据或旧回退包。