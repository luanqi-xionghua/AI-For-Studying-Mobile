# 阅迁星穹（Android 资料检索独立版）

从桌面端 [AI-For-Studying](https://github.com/luanqi-xionghua/AI-For-Studying) 拆出的极简 Android 资料检索软件，完整保留桌面端「暖色极简」与「铅笔草稿」前端美术与动态数学流形背景，专注手机端极速找资料。

## 下载与安装（Release）

**立即下载**：前往 [GitHub Releases](https://github.com/luanqi-xionghua/AI-For-Studying-Mobile/releases)（或 [最新版 Release](https://github.com/luanqi-xionghua/AI-For-Studying-Mobile/releases/latest)）下载 Android 安装包，支持 Android 8.0 及以上，仅需联网权限，开箱即用。

### 当前最新版本：`v1.1.0`

- **Release 页面**：[阅迁星穹 手机版 1.1.0（v1.1.0）](https://github.com/luanqi-xionghua/AI-For-Studying-Mobile/releases/tag/v1.1.0)
- **直接下载 APK**：[YueqianXingqiong-mobile-1.1.0.apk](https://github.com/luanqi-xionghua/AI-For-Studying-Mobile/releases/download/v1.1.0/YueqianXingqiong-mobile-1.1.0.apk)（约 7.11 MB）
- **校验文件**：[SHA256SUMS.txt](https://github.com/luanqi-xionghua/AI-For-Studying-Mobile/releases/download/v1.1.0/SHA256SUMS.txt)
  - SHA-256：`9f4cb666319bb9a831014877d9898ce50445991fe0fc3eee0eca809d2407e6fd`

#### `v1.1.0` 更新内容

- 修复窄屏手机搜索框占位提示文字末尾截断问题，并适配「暖色极简」与「铅笔草稿」双字体显示。
- 顶栏新增 GitHub 仓库入口按钮，一键查看、打开或复制电脑版与手机版仓库地址及最新版 Release 下载页。
- 在设置与搜索结果页恢复「AI 辅助搜索与排序」：支持精简单配置（DeepSeek / OpenAI / Claude / Kimi / 智谱 GLM / 通义千问 / 自定义 HTTPS 接口与连接测试）、搜索前口语查询改写、以及点击网站后单站前 12 条按需 AI 重排与一句话推荐理由。

> 首次安装打开后，点击「同步资料索引」即可拉取约 195 KB 的加速索引快照（约 1 秒完成，包含 4 个来源共 4,800+ 条公开目录），之后断网也能离线秒搜。

## 核心特性

- **四个公开资料来源**：OpenISE、SYSU-Exam、破壁计划（arxiv.jaison.ink）、SYSU-DOCS（`AI-For-Studying-resourse-index`，含 38 份课程 PDF 与 21 门课程百度网盘索引）。
- **4 网站分站检索**：搜完先陈列 4 个网站卡片及命中条数，点击哪个网站就只显示该网站搜到的资料，结果只给原站安全链接（支持 GitHub、破壁计划、百度网盘）与一键复制。
- **AI 辅助搜索与排序（可选）**：支持口语查询改写与按站前 12 条重排+一句话推荐理由（仅在点击站点后按需触发并带 LRU 缓存），通过原生 HTTPS 直连用户自配模型接口，绝不编造链接。
- **双通道同步（离线秒搜）**：默认拉取 GitHub Actions 每日预构建压缩快照（~195 KB，1 秒同步且不受校园网 GitHub 限流影响）；设置中支持一键切回直连原站同步。索引缓存于本机 IndexedDB，断网也能离线搜索。
- **原汁原味前端美术**：支持「暖色极简」与「铅笔草稿」双风格 × 跟随系统/浅色/深色，并保留竖屏省电版 3D 流形 / 神经网络 / 数学场景动态背景（可开关与选画面）。

## 本地开发与测试

```bash
npm install
npm test          # 运行核心检索引擎、.xlsx 解析、AI 辅助、状态机与安全红线测试
npm run dev       # 浏览器手机竖屏预览
npm run build     # vue-tsc 类型检查 + Vite 构建
npx cap sync android
```

## 云端自动构建与索引刷新

- **每日自动刷新索引**：`.github/workflows/sync-index.yml` 每日自动抓取 4 个来源并更新 `index-data` 分支的 `materials-index.v2.json.gz`。
- **自动构建 Android APK**：`.github/workflows/build-android.yml` 在推送到 `main` 或打 `v*` 标签时自动运行单测并输出可安装的 `.apk`。
