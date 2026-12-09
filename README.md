# ReadOS BYOK Plugin

在官方 `https://reados.ai` 免费账号上运行的第三方插件，从本地次开发前端 `reados-browser` 中拆出独立成库。插件不改动官方前端代码，通过运行时接管实现三件事：

1. **静默门控**：未登录的落地页、登录页与 `/admin` 路径零注入；登录确认后生效，不要求停留在 `/app` 路径。
2. **自带模型（BYOK）**：默认保持原生 ReadOS，仅在用户主动开启后把 AI 轮次转发到自配模型，并附带本地命令、文件读写、联网检索与子智能体等工具。
3. **资料库加速**：修复上游资料库面板在大规模账号下的二次方复杂度卡顿，并保留与云端资料库的跨接口共享。

同时提供两种产物：Chrome MV3 扩展（`dist/`）与 Tampermonkey 用户脚本 + 安装落地页（`dist-landing/`）。

官方未登录首页：

![reados.ai 未登录首页](docs/screenshots/reados-home.png)

官方工作区（左为资料库，中间打开 PDF，右侧为历史会话）：

![reados.ai 工作区：打开 PDF 与会话](docs/screenshots/reados-upstream-app.png)

两张截图均取自官方站点，未加载本仓库的任何自有界面。

## 设计约束

- **不绕过官方接口**：账号认证仍走官方 `/api/auth/*`，资料库仍读官方 `/api/library`、`/api/files/*`、`/api/storage`，云端文件的写入也回到官方接口。插件只接管「一次对话由哪个模型回答」，以及「在浏览器内提供哪些工具」。
- **不常驻、不预载**：入口脚本默认处于原生模式，零 `/api/library` 拦截、零全局观察器、零内核常驻；开启免费版时才懒加载 `assets/byok-runtime.js`，并可按需再加载 `kernel-runtime.js`。
- **可逆**：设置面板提供「退出免费版，恢复原生 ReadOS」，退出后所有补丁卸载，页面回到官方行为。
- **凭据本地保存**：Chrome 版写扩展私有 `chrome.storage.local`，油猴版写 `GM_getValue`；不经过任何第三方服务器。

## 能力

- **模型接管**：支持多条 `Chat Completions`、`Anthropic`、`Responses` 兼容接口，每条可设自定义显示名；流式 SSE 由 Service Worker（MV3）或 `GM_xmlhttpRequest`（油猴）代发以规避跨域。
- **双执行引擎**：默认 JS Runtime（`just-bash` + Worker），零 Wasm 下载；可选 Kernel Runtime（`unkernel` Linux 7.x Wasm 内核，约 11 MB，按需下载并在 Worker 编译）。
- **模型选择器并列扩展**：在官方 `.chat-ipad-popover` 右侧追加一列「BYOK 自有模型」，与官方目录互不干扰。
- **云端资料库共享**：沙盒内以 `CloudLazyVfsPort` 惰性水合 `/workspace/library/...`，仅在实际读取时拉取单文件字节，避免全量同步上 GB 资料。
- **工具集**：`exec_command`（内置 `pdf`、`km`、`dil check`、`reados-info`）、`read` / `edit` / `write` / `read_pdf`、`web_search` / `web_fetch`、`spawn_subagent`、`generate_image`、`save_artifact`、`save_visualization`、`save_pdf_structure`、`run_js`、`update_memory`、`ask_user`。
- **DIL 渲染补丁**：以 `<iframe srcdoc>` 注入扩展脚本，补齐折线图 / 面积图、`celebration` 动效与扩展图标。

## 上游性能问题报告

以下是 2026-12-06 在官方站点实测到的问题，与本插件无关，属于官方前端缺陷；插件侧加速器只是绕开症状。

### 现象

登录后工作区在资料库规模较大的账号下完全失去响应：首次渲染冻结约 2.3 秒，此后每次点击文件夹、条目菜单、新建对话或打开文件都会卡死 0.9–2.3 秒。

### 触发条件

- 账号资料库规模：`10,097` 个文件、`3,623` 个文件夹，`GET /api/library` 单次返回 `8.66 MB` JSON，共 `13,746` 条 `locations`。
- 小规模账号（数十条）下同一路径的耗时低于 1 ms，因此问题只在真实使用规模的账号上暴露。

### 根因

定位到官方生产包 `index-DIqTJQKW.js` 的资料库面板组件（压缩名 `rD`）内两处线性扫描：

1. `cu(library, entry)` 每次调用都以 `library.locations.find(...)` 线性扫描完整数组，单次成本 `O(N)`，`N = 13,746`。
2. 分组结果 `en = useMemo(...)` 对整个 `locations` 全量调用 `cu()`，约 `1.88 × 10^8` 次比较，对应首次渲染的 2.26 秒冻结。
3. 更关键的是移动目标目录列表 `ot` 未使用 `useMemo`，且在移动弹窗未打开（`pn === null`）时仍于每次 React 渲染无条件执行：对全部 `3,623` 个文件夹逐级回溯父目录，每层都做 `folders.find(...)` 与 `locations.find(...)`，每次渲染约 `2–3 × 10^8` 次数组访问，对应每次交互的 0.9–2.3 秒主线程阻塞。

### 实测对比

同一账号、同一组 7 项操作（展开 / 收起文件夹、进入与返回目录、打开条目菜单、新建对话、打开 `.png`）：

| 指标 | 无插件 | 装插件·原生模式 | 装插件·BYOK 激活 |
|---|---:|---:|---:|
| 首次加载 LongTask | 2,263 ms | 123 ms | 111 ms |
| 展开文件夹 | 911 ms | 41 ms | 45 ms |
| 收起文件夹 | 887 ms | 31 ms | 19 ms |
| 进入子目录 | 957 ms | 25 ms | 22 ms |
| 返回根目录 | 1,818 ms | 27 ms | 26 ms |
| 打开条目菜单 | 1,028 ms | 28 ms | 33 ms |
| 新建对话 | 1,117 ms | 33 ms | 17 ms |
| 打开文件 | 2,288 ms | 47 ms | 37 ms |
| 7 项操作合计 | 9,006 ms | 232 ms | 199 ms |
| 主线程 LongTask 合计 | 8,735 ms（9 次） | 0 ms | 0 ms |

### 插件侧处理方式

在 `/api/library` 响应解析完成时（约 2 ms）为 `locations`、`folders`、`files` 挂载不可枚举的提示优先索引方法，命中提示后仍以调用方原始谓词严格校验，未命中回退原生实现，语义与官方一致。该加速器在上游不改一行代码的前提下消除全部 LongTask，缓存命中率 `locations` 99.95%、`folders` 99.9997%。

### 建议上游修复

1. `cu()` 改为以 `(kind, id)` 为键的 `Map` 索引，构建一次、查询 `O(1)`。
2. 分组结果与移动目标目录列表统一放进 `useMemo`，依赖限定为 `library`。
3. 移动弹窗关闭时短路 `ot` 的计算，或改为弹窗打开时惰性求值。

## 安装与构建

前置依赖：`@chuqing/jsa-core` 与 `unkernel` 目前在 `package.json` 中以本地路径引用（前者为私有 SDK，后者取自已构建的 `reados-browser`），构建前需保证这两条路径存在。这是本仓库暂未发布依赖包时的临时约定。

```bash
./install.sh
```

脚本执行 `npm install`、`tsc --noEmit` 与 `node build.mjs`，一次生成：

- `dist/`：Chrome MV3 扩展。
- `dist-landing/`：Tampermonkey 用户脚本 `reados-byok.user.js` 与安装引导页。

### Chrome MV3 扩展

1. 打开 `chrome://extensions`，启用右上角「开发者模式」。
2. 点击「加载已解压的扩展程序」，选择本仓库的 `dist/`。

### Tampermonkey 用户脚本

1. 启动本地静态服务：`python3 -m http.server 4173 -d dist-landing`。
2. 打开 `http://127.0.0.1:4173/`，点击「一键安装油猴脚本」；或直接把 `dist-landing/reados-byok.user.js` 拖入 Tampermonkey。
3. Chrome 138+ 需在 `chrome://extensions` 的 Tampermonkey 详情页开启「允许用户脚本」。
4. 从落地页安装时脚本会记录来源地址并同源加载 `assets/agent-sdk/*` 与 `vendor/reados/*`；手动粘贴源码安装时，需在设置面板的「油猴扩展资源目录」填入托管 `dist-landing` 的地址。

登录 `https://reados.ai` 后点击顶部 `BYOK` 胶囊按钮，填入 Endpoint、Key 与模型名并测试连通即可。

## 目录结构

```
manifest.json              MV3 清单，匹配 https://reados.ai/* 与 www，document_start
build.mjs                  扩展与油猴产物的统一构建脚本
src/main/                  认证静默门控、页面 API 路由、云端 VFS 桥、Agent Runtime、
                           内置命令、资料库加速器、Shadow DOM 设置面板
src/background.ts          MV3 Service Worker
src/isolated-bridge.ts     ISOLATED 与 MAIN 世界通信桥
src/userscript/            油猴入口与 GM_* 适配层
src/popup/                 扩展工具栏弹窗
src/landing/               安装引导页源码
src/shared/                两种形态共享的网络与请求引擎
src/contracts/ src/prompts/  与官方前端对齐的类型与提示词
public/vendor/reados/      DIL 扩展脚本
docs/screenshots/          README 配图
```

## 待办

- [ ] UI 优化：设置面板当前为手写 Shadow DOM，信息层级与分组需要重排；模型选择器新增列的字体、间距与官方暗色主题对齐；安装引导页移动端排版收敛。

## 说明

本项目为非官方第三方插件，仅用于个人账号与个人使用场景，不分发官方任何付费能力、账号或密钥。云端资料与账号归属 `reados.ai`，使用前请自行确认符合其服务条款。
