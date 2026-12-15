# 镜析 ColorLens 版本归档

源码来自 2026 年 12 月 15 日封存的交付工程和同期保存的历史版本。下载分支 ZIP 后，进入对应版本的目录构建。

| 版本 | 功能 | 工程 |
| --- | --- | --- |
| Windows V2.5.0 | 桌面科研工作台、眼镜接收、同帧测色、录像和本地听写 | [源码](windows/v2.5.0) · [构建说明](windows/v2.5.0/README.md) |
| Android V2.1.0 | 移动科研工作台、眼镜配对、同帧测色、录像取帧 | [源码](android/v2.1.0) · [构建说明](android/v2.1.0/BUILD.md) |
| Android V2.0.0 | 独立移动科研工作台，含显色分析、实验笔记和实验室管理 | [源码](android/v2.0.0) · [构建说明](android/v2.0.0/BUILD.md) |
| Windows V2.4.0 | 桌面显色分析与实验室管理 | [源码](windows/v2.4.0) · [构建说明](windows/v2.4.0/README.md) |
| Android V1.0.0 | 手机拍照测色和本机记录 | [源码](android/v1.0.0) |
| Web 2.4.0-g2 | 浏览器版显色分析及科研工作台 | [源码](web/v2.4.0-g2) |

Android V1.0.0 以 Android 10（API 29）为最低版本，项目使用 JDK 17 和 Android SDK 36。配好 JDK 与 Android SDK 后，可在版本目录运行 `gradlew.bat :app:assembleTrial`。

Windows V2.5.0 的完整安装包构建及眼镜媒体功能依赖 FFmpeg、MediaMTX、whisper.cpp 和相应模型。可执行文件、动态库和模型来自线下交付包的 `runtime/`。归档保留原路径下的[许可文件](windows/v2.5.0/runtime/licenses)，构建前请按该版本的 `package.json` 与构建脚本补齐运行依赖。

眼镜版已用模拟画面和合成音频联调，实体眼镜和长时推流待现场验收。
