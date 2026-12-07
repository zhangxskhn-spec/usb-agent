# 小张 Agent v2.0 — 架构与设计文档

## 1. 产品定位与核心场景

**核心场景**：把软件装在 U 盘里，插到 A 电脑快速帮他排查故障、处理办公文件、写脚本或改代码；解决完安全拔盘，再插到 B 电脑继续帮 B 解决问题——同时兼容老旧机房电脑（低内存 / 旧浏览器 / 无独立 GPU）。

由此推导出 6 条不可妥协的设计原则：
1. **极速插拔、零污染宿主机**：不往他人电脑 C 盘解压 GB 级运行缓存，不把浏览器配置目录建在 U 盘里；运行时 **0 个 `node_modules` 碎片文件**，单文件 `runtime/node.exe` + 静态前端即可直接从 U 盘运行；所有子进程与批处理启动器均切换工作目录至 `%TEMP%`，关闭即彻底释放 U 盘句柄。
2. **多机隔离、防社死**：每次打开默认进入干净新对话；支持一键「隐私模式」隐藏历史记录；每条会话自动记录创建时的主机名（`hostname`），换电脑后旧路径温和回退到「U 盘工作区」不报错。
3. **DeepSeek + MiMo 双通道内核与双余额联动**：
   - `deepseek-flash`（DeepSeek V4.1 Flash，极速 + 识图）、`deepseek-v4-pro`（深度推理，仅文本）。
   - `mimo-v2.6-flash`（极速 + 识图）、`mimo-v2.6-pro`（深度推理 + 识图）。
   - 贴图防呆：在不支持识图的模型（`deepseek-v4-pro`）下粘贴图片时，界面提示一键切换到支持识图的模型。
   - 双官方余额条：实时随所选模型自动切换 DeepSeek 余额/时段（含法定节假日）或 MiMo 余额/时段（含 00:00–08:00 优惠时段）。
4. **帮别人操作电脑的安全护栏**：三档权限（手动确认 / 自动改文件 / 全部允许），权限审批卡固定停靠在底部输入框正上方；对破坏性高危命令（`format`、`diskpart`、`reg delete`、`del /s /q`、`Remove-Item -Recurse -Force`、`shutdown` 等）**无论任何档位都强制弹出红色人工审批**。
5. **老电脑三层兜底 + 现代 TUI 终端工作台**：
   - 前端构建目标降级至 Chrome 87 / Edge 88 / Firefox 78，CSS 提供完整 HEX/RGBA 降级与 ES5 白屏自检，低内存/软件渲染自动关闭 WebGL 特效。
   - 浏览器探测优先查找 U 盘内置便携浏览器（`runtime/browser/`），其次校验宿主机真实 Chromium 内核版本（≥87）；若均不满足，自动切换至零依赖现代 TUI 终端工作台（支持 `Alt+V` 剪贴板识图、`Alt+M`/`Ctrl+T` 切换模型、`Alt+D` 交互式目录选择、底部实时状态栏与余额显示）。
6. **结构化单一数据源**：实时 SSE 事件与磁盘持久化 JSON 使用同一套数据结构，实时对话和历史回看 100% 一致，工具轨迹完成后自动折叠，支持完整 GFM 表格与代码高亮复制。

## 2. 技术架构

- **运行时**：零依赖 Node.js ESM 后端（`server/*.mjs`，仅使用 Node 内置模块）+ 单文件便携 `runtime/node.exe`（Node v22+，整包运行态约 84 MB，0 个运行时 `node_modules` 文件）。
- **前端**：React 19 + TypeScript + Vite + Tailwind CSS v4 + Radix UI + Phosphor Icons + `motion/react`，移植自 `op7418/CodePilot` 的 Luma OKLCH 悬浮圆角卡片视觉体系，并集成 Aqua WebGL2 流体/鲸鱼玻璃插件与自定义壁纸，静态构建产物输出到 `app/public/`（约 850 KB）。
- **桌面窗口**：优先以 `--app=http://127.0.0.1:<port>` 无地址栏独立窗口打开，且强制 `--user-data-dir=%TEMP%\xiaozhang-agent-browser-*` + `--disable-background-mode` + `cwd: os.tmpdir()`，退出时自动清理临时目录并终止残留窗口进程，彻底避免拔盘占用。
- **数据存储**：`data/config.json`（密钥与设置，被 `.gitignore` 忽略）、`data/rules.md`（自定义指令）、`data/index.json`（会话索引）、`data/sessions/<id>.json`（会话完整内容），全部使用相对路径 + 临时文件原子替换写入。

## 3. Windows 原生现场工具集（零 Git Bash 依赖）

| 工具名 | 类型 | 说明 |
|---|---|---|
| `get_system_info` | 只读 | 获取系统版本、主机名、盘符剩余空间、网络与常用开发/办公环境 |
| `list_directory` | 只读 | 浏览任意盘符目录（大小、修改时间、类型） |
| `read_file` | 只读 | 带行号读取文本文件，自动识别 UTF-8 / GBK 避免中文乱码 |
| `search_files` | 只读 | 递归按文件名或内容关键字搜索（自动跳过 `node_modules`/`.git`） |
| `write_file` | 写入 | 创建或覆写文件，自动生成统一 Diff 供前端可视化展示 |
| `edit_file` | 写入 | 精确局部替换并生成统一 Diff |
| `run_command` | 命令 | 执行原生 PowerShell（强制 UTF-8）或 CMD，支持流式输出、超时保护与高危命令检测 |
