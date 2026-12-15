# 镜析移动科研工作台软件 V2.1.0

Android 工程根目录含 `app`、Gradle Wrapper、`engine` 和 `bundle`。应用 ID 为 `cn.colorlens.field`，版本代码 20100。引擎版本 2.1.0，安装版本以 `app/build.gradle` 为准。`app/src/main/java` 是容器、SQLite 与原移动测色，`engine/web` 是页面与触控，`engine/src` 是业务与计算，`engine/migrations` 保存数据库变更。`bundle` 是本次安装包使用的本地资源快照。

## 从资源快照构建

建议解压到短英文路径，使用 JDK 17、Android SDK 36、Build Tools 35.0.0 和 Gradle 8.13。配置 JAVA_HOME 和 ANDROID_HOME。Windows 下在根目录执行以下命令。首次下载 Gradle 和依赖需要联网或相应缓存。

```powershell
.\gradlew.bat :app:testDebugUnitTest :app:assembleTrial :app:assembleRelease
```

其他平台可用 `sh gradlew`。试用包位于 `app/build/outputs/apk/trial/`。这是使用当前构建机测试证书签名的非调试构建。发布目录中的 release 包未签名。归档不含任何签名私钥。在另一台计算机重建会产生不同签名时，不要卸载有数据的旧版来强行安装。请使用独立测试设备。

## 修改前端后重建

使用 Node.js 24.10 或更高的兼容版本。以根目录为起点按顺序执行。npm 依赖不在源码包内，版本由锁文件约束。

```powershell
npm --prefix engine ci
node engine/scripts/build.mjs
node --test engine/tests/*.test.mjs
.\gradlew.bat :app:testDebugUnitTest :app:assembleTrial
```

构建脚本写入工程根目录的 bundle，并从迁移文件生成 schema.json。修改迁移后应先在独立测试库验证新建、升级与恢复。删除或改名过资源时，请另用空的 bundle 目录重建，以免旧资源残留。保留第三方许可文件，见 `bundle/notices.txt` 及组件目录内 LICENSE。

## 核对数据

使用内置五管示例，保留默认内缩 10% 和对照 R1。R3 与 R4 的色差在简表显示 0.85，完整结果是 0.8485。快照复核后原快照应保留。SQLite 仅包含工作台数据，移动测色的旧记录单独保存。请使用虚构记录验收。

## 眼镜连接和本机取帧

`LensLink.java` 负责原生配对、网络请求、扫码、权限与官方 App 交接。`MovieReader.java` 通过系统文档选择器按需读取本机录像。`engine/web/optics.mjs` 和 `optics.css` 负责工作区。Android 10 及以上，使用支持现代网页功能的系统 WebView。首次构建需解析 ZXing Android Embedded 等依赖，见 `app/build.gradle`。本地试用包供个人验收，公开分发前需核对第三方许可和发布签名。

仅手机主动请求本次配对电脑的局域网服务，端口为 45847。实时画面、共享定格和电脑录像控制需配合 Windows V2.5.0。小米眼镜 App 负责眼镜绑定和开播。相机供扫码及拍摄，附近设备权限供读取已配对设备名称。可以拒绝并使用手动配对与系统设置。手机本机分析、实验笔记和录像取帧不依赖连接。手机端从本机录像取相邻可解码帧，长边上限 1920 px。
