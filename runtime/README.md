# 运行时目录说明 (`runtime/`)

为保持 GitHub 仓库轻量，二进制文件不随源码入库。克隆本仓库部署到 U 盘时，只需放入以下单文件即可零依赖启动：

1. **必备：`runtime/node.exe`**
   - 从 [Node.js 官网](https://nodejs.org/) 下载 Windows 64 位 `.zip` 便携包（推荐 Node 20 / 22 LTS），只需解压出其中的 **`node.exe`** 单文件放到本目录即可（约 80 MB，运行时不需要任何 `node_modules`）。
2. **可选：`runtime/browser/chrome.exe`**
   - 如果经常在只有 Chrome 49 / 旧版 EdgeHTML 的极老电脑上也需要完整图形界面，可放入一份便携版 Chromium 到 `runtime/browser/`，启动器会自动优先调用；不放则自动降级为内置终端工作台（仅占 ~50 MB 内存）。
3. **可选：`runtime/node-win7.exe`**
   - 仅当需要兼容 Windows 7 64 位时放入 Win7 兼容版 Node 单文件，启动器会自动回退识别。
