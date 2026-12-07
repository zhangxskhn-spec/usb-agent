<div align="center">

# 小张 Agent `v2.0`

**插在 U 盘里的便携 Windows AI 现场助手 · 零依赖重构版**

*插到 A 电脑帮他修系统、写脚本、理文件 → 安全拔盘零残留 → 插到 B 电脑继续干活*

[![Version](https://img.shields.io/badge/version-2.0.0-0ea5e9?style=flat-square)](https://github.com/zhangxskhn-spec/usb-agent/releases/tag/v2.0.0)
[![Platform](https://img.shields.io/badge/platform-Windows%2010%20%2F%2011-2563eb?style=flat-square)]()
[![Runtime](https://img.shields.io/badge/runtime%20node__modules-0-10b981?style=flat-square)]()
[![Footprint](https://img.shields.io/badge/USB%20footprint-~84%20MB-8b5cf6?style=flat-square)]()
[![Models](https://img.shields.io/badge/models-DeepSeek%20%2B%20MiMo-f59e0b?style=flat-square)]()

</div>

---

## 界面预览

### 1. CodePilot Luma 悬浮桌面 + Aqua 流体鲸鱼玻璃（深色 / 浅色）

![小张 Agent v2.0 深色 Aqua 玻璃主题](docs/screenshots/webui-aqua-dark.png)

![小张 Agent v2.0 浅色 Aqua 玻璃主题](docs/screenshots/webui-aqua-light.png)

### 2. 结构化对话、自动折叠工具轨迹、GFM 表格与双余额状态条

![小张 Agent v2.0 对话与系统体检展示](docs/screenshots/webui-chat-demo.png)

### 3. 老旧机房 / 4GB 内存专用：现代 TUI 终端工作台（仅占 ~50 MB 内存）

![小张 Agent v2.0 终端工作台](docs/screenshots/cli-terminal.png)

---

## 为什么升级到 v2.0？（v1.0 → v2.0 核心变化）

v1.0 基于上游 CloudCLI + Claude Code 封装，U 盘体积超过 **1.6 GB** 且存在数万个碎片文件、首次启动往宿主机 C 盘释放大量缓存、老旧浏览器白屏等问题。  
**v2.0 从零重写了后端 Agent 内核、前端界面与终端工作台**，全面面向真实 U 盘拔插与跨机排障场景：

| 对比维度 | v1.0（旧版封装） | **v2.0（小张 Agent 零依赖重构版）** |
|---|---|---|
| **U 盘运行体积** | ~1.6 GB（数万碎片文件，慢速 U 盘拷贝极慢） | **~84 MB（仅 20+ 文件，运行时 0 个 `node_modules`）** |
| **宿主机污染** | 解压缓存至 C 盘，依赖 Git Bash 等组件 | **零安装、零 Git Bash 依赖**，浏览器配置隔离在 `%TEMP%` |
| **模型与识图** | 仅文本或受限通道 | **DeepSeek V4.1 Flash / V4 Pro + MiMo V2.6 Flash / Pro**，均原生支持视觉识图（除纯文本 Pro 外） |
| **余额监控** | 无 | **双官方余额联动条**：随所选模型实时显示 DeepSeek / MiMo 余额、峰谷时段与法定节假日、单会话费用估算 |
| **桌面界面** | 上游默认界面 | 移植 **CodePilot Luma** 悬浮卡片 + **Aqua WebGL2 流体鲸鱼玻璃** + 自定义壁纸 + 一键深浅切换 |
| **老旧机房兼容** | 需新版 Chrome 124+，老机直接白屏 | **三层兜底**：Chrome 87+ 兼容构建 + 便携浏览器支持 + **自动切换现代 TUI 终端工作台**（支持剪贴板识图） |
| **安全拔盘** | 偶尔出现 U 盘句柄占用无法弹出 | 全链路子进程 `cwd=%TEMP%` + 退出自动清理 + 附带 **`安全释放U盘.bat`** 一键兜底 |

---

## 核心特性

### DeepSeek + MiMo 双通道与实时余额联动
- 支持 **DeepSeek V4.1 Flash**（极速 + 识图）、**DeepSeek V4 Pro**（深度推理）、**MiMo V2.6 Flash**（极速 + 识图）、**MiMo V2.6 Pro**（深度推理 + 识图），可选开启主通道失败自动回退。
- 输入框下方实时显示对应服务商余额、当前峰/谷时段倒计时（DeepSeek 自动同步中国法定节假日，MiMo 标注 00:00–08:00 优惠时段）以及当前会话费用估算。
- 粘贴图片时自动校验当前模型视觉能力，不支持时一键提示切换，避免接口 400 报错。

### CodePilot Luma 交互 + Aqua 玻璃主题
- 采用 OKLCH 悬浮圆角卡片视觉体系、Radix UI 交互原语、Phosphor 图标集与流畅动效。
- 内置 **Aqua 玻璃主题插件**（WebGL2 流体色相/明暗 + 2D 粒子鲸鱼 + 自定义静态壁纸上传 + 顶部栏水滴一键开关），在低内存（≤4.5 GB）或软件渲染显卡设备上自动关闭特效保障流畅。
- 支持 `Ctrl+K` 全文秒搜（兼容中文单字）、自动生成会话标题、工具轨迹完成后自动折叠、完整 GFM 表格与代码块一键复制。

### 专为「跨电脑帮人排障」打造的安全与隐私
- **一键隐私模式**：在 B 面前打开时，点一下侧栏「隐私模式」即可隐藏之前在 A 电脑上的会话记录。
- **主机名标识与工作区回退**：每条历史会话自动记录所属主机名；换电脑后旧路径温和回退至「U 盘工作区」不报错，目录选择器支持**在线新建文件夹**与**在资源管理器中打开**。
- **高危命令强制审批**：三档权限（手动确认 / 自动改文件 / 全部允许），审批卡固定停靠在输入框正上方；对 `format`、`diskpart`、`reg delete`、`del /s /q`、`Remove-Item -Recurse`、`shutdown` 等破坏性命令，**无论任何权限档位均强制红框人工确认**。
- **一键「存到桌面」**：把排查结论与步骤导出为 Markdown 留给对方，自己安全拔盘走人。

### 7 个 Windows 原生工具（零 Git Bash 依赖）
| 工具 | 权限类型 | 能力说明 |
|---|---|---|
| `get_system_info` | 只读 | 采集系统版本、主机名、各盘符剩余空间、网络状态与开发/办公工具链 |
| `list_directory` | 只读 | 浏览任意盘符目录（大小、修改时间、类型） |
| `read_file` | 只读 | 带行号读取文件，**自动识别 UTF-8 / GBK** 防止 Windows 中文乱码 |
| `search_files` | 只读 | 递归按文件名或内容搜索（自动跳过 `node_modules` / `.git`） |
| `write_file` / `edit_file` | 写入 | 写入或精准局部修改文件，自动生成可视化 Unified Diff |
| `run_command` | 命令 | 调用原生 PowerShell（强制 UTF-8）或 CMD，支持流式输出、超时保护与高危拦截 |

### 老电脑三层兜底 & 现代 TUI 终端工作台
当插到只有旧版浏览器或 4 GB 内存的机房老电脑时，双击 **`启动小张Agent.bat`** 会自动探测 U 盘内置便携浏览器（`runtime/browser/`）与宿主机 Chromium 内核版本（≥87）；若均不满足，将自动进入 **现代 TUI 终端工作台**（也可直接双击 **`终端模式启动.bat`** 手动开启）：

| 快捷键 / 命令 | 功能说明 |
|---|---|
| `Alt + V` | 直接从 Windows 剪贴板粘贴截图（如 `Win+Shift+S` 截图），支持多图 `[图片 #1]` 标签 |
| `Alt + X` | 移除最后一张已附加图片 |
| `Alt + M` / `Ctrl + T` | 一键循环切换当前模型（DeepSeek / MiMo）并同步刷新余额 |
| `Alt + D` | 打开交互式目录选择器切换工作区（亦支持直接把文件夹拖进终端窗口） |
| `Shift + Tab` | 循环切换权限模式（手动确认 / 自动改文件 / 全部允许） |
| `Tab` | 斜杠命令自动补全（`/cwd` `/mkdir` `/open` `/history` `/balance` `/export` `/help` 等） |
| `Esc` | 立即中断当前生成或工具执行 |

---

## 快速上手（制作你的便携 U 盘）

本仓库已包含预编译好的静态前端（`app/public/`），**无需在 U 盘里执行 `npm install`**，只需放一个单文件 `node.exe` 即可直接运行：

### 第 1 步：获取代码
```powershell
git clone https://github.com/zhangxskhn-spec/usb-agent.git 小张agent
cd 小张agent
```

### 第 2 步：放入单文件便携 Node.js
前往 [Node.js 官网](https://nodejs.org/) 下载 **Windows Binary (.zip)**（推荐 Node v22 LTS 64-bit），只需解压出其中的 **`node.exe`** 一个文件，放到：
```text
小张agent\runtime\node.exe
```
> 详细说明见 [`runtime/README.md`](runtime/README.md)。如需自带便携浏览器应对无浏览器老电脑，也可将便携 Chromium/Edge 放至 `runtime/browser/`。

### 第 3 步：双击启动与配置
1. 将整个 `小张agent` 文件夹复制到 U 盘。
2. 插上任意 Windows 10/11 电脑，双击 **`启动小张Agent.bat`**（自动弹出独立应用窗口；老机自动降级为终端工作台），或双击 **`终端模式启动.bat`** 直接使用命令行工作台。
3. 首次使用点击左下角 **「设置」** 填入 DeepSeek 或 MiMo API Key（若 U 盘同级目录存在 v1.0 旧版 `U盘AI助手`，可直接点 **「一键导入」** 复用原有密钥）。
4. 结束工作后，点击侧栏左下角 **「安全退出并拔盘」** 即可安全弹出 U 盘；若宿主机有异常句柄残留，可双击 **`安全释放U盘.bat`** 一键排查释放。

---

## 仓库目录结构

```text
小张agent/
├── 启动小张Agent.bat          # 主启动器（智能探测浏览器，老机自动进终端工作台）
├── 终端模式启动.bat           # 直接启动零浏览器现代 TUI 终端工作台
├── 安全释放U盘.bat            # 一键关闭相关进程并释放 U 盘句柄
├── server/                    # 零依赖 Node ESM 后端（纯 Node 内置模块）
│   ├── index.mjs              # HTTP + SSE 本地服务与路由
│   ├── agent.mjs              # Agent 循环、工具调度、权限审批与自动标题
│   ├── llm.mjs                # DeepSeek / MiMo 双通道流式适配器
│   ├── balance.mjs            # DeepSeek + MiMo 双官方余额与节假日费率引擎
│   ├── tools.mjs              # 7 个 Windows 原生工具（自动 UTF-8 / GBK）
│   ├── browser.mjs            # 便携浏览器 & 宿主机 Chromium 版本探测与隔离启动
│   ├── cli.mjs                # 现代 TUI 终端工作台（支持 Alt+V 识图与交互切目录）
│   ├── storage.mjs            # 原子化会话持久化、主机名标识与全文搜索
│   └── config.mjs             # 配置与 v1.0 密钥一键导入
├── src/                       # React 19 + TypeScript + Tailwind v4 前端源码
│   ├── components/            # CodePilot Luma 风格组件、BalanceBar、FolderPicker 等
│   └── plugins/aqua/          # Aqua WebGL2 流体着色器与 2D 粒子鲸鱼
├── app/public/                # 预编译静态前端产物（约 850 KB，开箱即用）
├── runtime/                   # 放置单文件 node.exe（已被 .gitignore 忽略）
├── data/                      # 本地密钥与会话数据（仅提交 config.example.json）
├── workspace/                 # 默认 U 盘工作区
├── scripts/smoke-test.mjs     # 6 组端到端冒烟测试脚本
├── DESIGN.md                  # v2.0 架构与设计文档
└── docs/screenshots/          # v2.0 界面展示截图
```

---

## 开发、构建与自检

如果你希望修改前端源码并重新构建到 `app/public/`：

```powershell
# 安装前端开发依赖（仅开发机需要，部署到 U 盘时无需拷贝 node_modules）
npm install

# 开发模式（分别启动后端与前端 Vite 热更新）
npm run dev:server
npm run dev:web

# 构建静态前端到 app/public/（兼容 Chrome 87 / Edge 88 / Firefox 78）
npm run build

# 运行端到端冒烟测试（6 组核心用例）
.\runtime\node.exe .\scripts\smoke-test.mjs
```

---

## 开源致谢

本项目在视觉设计、玻璃特效、余额监控与模型图标方面借鉴或适配了以下优秀开源项目，特此致谢：

- [**op7418/CodePilot**](https://github.com/op7418/CodePilot) — Luma 悬浮圆角卡片视觉体系与现代桌面交互设计灵感
- [**WYH66666666/DSH-Transparent-UI-Plugin**](https://github.com/WYH66666666/DSH-Transparent-UI-Plugin) — Aqua WebGL2 流体背景、粒子鲸鱼与磨砂玻璃特效实现参考
- [**wzy816/dsh-plugin-deepseek-balance**](https://github.com/wzy816/dsh-plugin-deepseek-balance) — DeepSeek 余额查询、峰谷时段与法定节假日费用统计逻辑参考
- [**lobehub/lobe-icons**](https://github.com/lobehub/lobe-icons) — DeepSeek 与 Xiaomi MiMo 官方品牌矢量图标

---

## 安全提醒

- `data/config.json`（含你的 API Key）、`data/sessions/`（本地聊天记录）及 `runtime/node.exe` 均已在 `.gitignore` 中默认排除，提交或分享前请勿手动取消忽略。
- 在他人电脑执行系统修复操作时，建议保持默认的 **「自动改文件」** 或 **「手动确认」** 档位，并对红框高危命令逐条核对后再放行。
