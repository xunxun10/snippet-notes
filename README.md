<div align="center">

<img src="res/img/snippet-notes.png" alt="Snippet Notes" width="120" />

<h1>Snippet Notes · 效能笔记</h1>

<p><strong>本地笔记 + Markdown 编辑器，两种模式各自独立</strong></p>
<p>笔记模式专注普通文本速记与正则全文检索；Markdown 模式直接编辑本地 md 文档，支持 Mermaid 流程图。</p>

<p>
  <a href="https://github.com/xunxun10/snippet-notes/releases"><img alt="Version" src="https://img.shields.io/badge/version-0.7.8-blue.svg" /></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/license-MIT-green.svg" /></a>
  <img alt="Platform" src="https://img.shields.io/badge/platform-Windows%20%7C%20Linux%20(UOS%2Fdeepin%20ARM)-lightgrey.svg" />
  <img alt="Electron" src="https://img.shields.io/badge/Electron-22-47848F?logo=electron&logoColor=white" />
  <a href="https://github.com/xunxun10/snippet-notes/stargazers"><img alt="Stars" src="https://img.shields.io/github/stars/xunxun10/snippet-notes?style=social" /></a>
</p>

<p>
  <a href="#-两种使用模式">两种模式</a> ·
  <a href="#-特性">特性</a> ·
  <a href="#-界面预览">界面预览</a> ·
  <a href="#-快速开始">快速开始</a> ·
  <a href="#-使用指南">使用指南</a> ·
  <a href="#-编译">编译</a> ·
  <a href="#-鸣谢">鸣谢</a>
</p>

</div>

***

## 🎯 两种使用模式

Snippet Notes 把“速记笔记”和“Markdown 编辑器”拆成两种独立模式，各自使用独立进程运行，互不干扰。

### 📝 笔记模式

- **普通文本速记**：打开即写，默认按普通文本录入，第一行自动作为笔记名，适合碎片想法、待办清单和资料摘录。
- **正则全文检索**：`Ctrl + F` 唤起搜索，支持空格分词与正则匹配，命中条目逐条展示，双击可查看上下文并跳转编辑。
- **多笔记与历史**：支持创建多条笔记、查看每日历史版本和变更对比，数据保存在本地 SQLite。
- **本地优先**：数据全部保存在本地，开源免费，遵循 MIT 协议。

### 📄 Markdown 编辑器模式

- **直接编辑本地 md**：可直接打开、编辑并保存本地 `.md` 文件，也可以把首行以 `#` 开头的笔记自动切换为 Markdown 模式。
- **所见即所得**：基于 Milkdown/Crepe 的 Markdown 编辑体验，支持标题、列表、表格、代码块、目录（TOC）与 LaTeX 公式。
- **Mermaid 流程图**：标记为 `mermaid`（或 `mmd`）的代码块直接渲染为流程图、时序图等图表，导出 HTML / PDF / Word 时保留图表。
- **独立入口**：Windows 提供 `snippet-notes-md.exe`，Linux 提供独立桌面项 `snippet-notes-md.desktop`，与笔记窗口分属不同进程。

## ✨ 特性

| 能力              | 说明                                       |
| :-------------- | :--------------------------------------- |
| ⚡ **极速速记**      | 打开即写，第一行自动作为笔记名，碎片想法零负担记录                |
| 🔍 **正则全文检索**   | `Ctrl + F` 唤起搜索，正则匹配全文，命中条目逐条展示          |
| 📄 **本地 md 编辑** | 可作为轻量 Markdown 编辑器，直接打开、编辑并保存本地 `.md` 文件 |
| 📊 **Mermaid 流程图** | md 模式中标记为 `mermaid` 的代码块直接渲染为流程图/时序图等图表 |
| 🧩 **多进程隔离**    | 笔记模式与 md 编辑模式各自独立运行，互不干扰                 |
| 🖥 **跨平台**      | 提供 Windows 与 Linux（UOS / deepin ARM）版本   |
| 🔒 **本地优先**     | 数据全部保存在本地，开源免费，遵循 MIT 协议                 |

## 🖼️ 界面预览

<p align="center">
  <img src="help/img/demo.gif" alt="Snippet Notes 演示：普通文本笔记、正则全文检索与 Markdown 编辑器" width="900" />
</p>

## 🚀 快速开始

前往 [Releases](https://github.com/xunxun10/snippet-notes/releases) 下载对应平台的发布包：

| 平台 | 文件 |
| --- | --- |
| Windows x64 | `snippet-notes-win32-x64-*.zip` |
| Linux ARM64 | `snippet-notes-linux-arm64-*.zip` |

1. 推荐使用 **绿色版压缩包**，解压即用。
2. 双击运行程序，开始记录你的第一条笔记。

> \[!TIP]
> 使用安装程序安装时，部分安全软件（如 360）可能提示“有程序试图修改应用关键程序及 DLL”。提示中涉及的都是本软件自身的库与文件，忽略即可。

## 📖 使用指南

### 速记

对笔记进行快速记录，**第一行将作为笔记名**。若笔记以 `#` 开头，则默认以 Markdown 格式进行渲染与编辑。

推荐把内容都记录在同一个笔记中，减少记录成本，也支持创建多个笔记。

### 搜索

使用快捷键 <kbd>Ctrl</kbd> + <kbd>F</kbd> 触发搜索，通过**正则**对关键字进行全文检索：

- 同一个笔记中的每一个匹配数据都会单独展示；
- 大部分情况下可直接在搜索界面获得想要的数据；
- **双击搜索结果**进入详情页，**双击详情页**进入内容编辑。

## 📝 本地 md 文档编辑

除管理内置笔记外，软件还支持直接编辑本地 md 文档，可将其当作轻量 Markdown 编辑器使用：

- **直接打开**：双击 `.md` 文件（需设置为默认打开程序），或通过命令行传入 `.md` 路径打开编辑，保存时写回原文件。
- **软件内打开**：在软件界面选择打开本地文件，支持多选 md 文档。
- **自动格式化**：md 文档以 Markdown 编辑器打开时，编辑器会自动格式化内容（如补全末尾换行、统一空白等），可能与原文件存在差异，保存后文件内容会发生相应变更；未保存时界面会以 `*` 标记提示。
- **HTML 渲染**：Markdown 中手写的常见 HTML 会直接渲染显示：支持 `<p>`、`<div>`、`<center>`、`<details>`/`<summary>`、`<h1>`-`<h6>`、`<table>`（含 `tr`/`th`/`td` 等）、`<hr>`、`<img>` 等块级标签，以及 `<kbd>`、`<u>`、`<sub>`、`<sup>`、`<mark>`、`<span>`、`<a>` 等常见行内标签；`<div align="center">`、`<details>` 等容器标签可跨空行包裹后续 Markdown 内容（直到对应闭合标签）。渲染结果为只读，右键或双击可编辑原始 HTML 源码（弹框带行号），保存时仍按原样写回 Markdown。
  - 单个 HTML 块内部允许普通换行，但空行仍会结束该 HTML 块（CommonMark 规范行为）；跨空行的包裹由 `div`/`center`/`details`/`section` 等块级容器标签完成。
  - `<details>` 内的 `<summary>` 需位于块首；脚本、样式、iframe、表单等标签会被过滤，`on*` 事件属性与 `javascript:` 链接会被移除。
- **样式隔离**：编辑器内容会隔离 Bootstrap 等外部全局样式，引用块字号与边框、表头对齐、代码块边框等均按 Markdown 设计渲染，避免软件界面样式串入文档。
- **Mermaid 流程图**：标记为 `mermaid`（或 `mmd`）的 fenced code 代码块会直接渲染为图表，支持流程图、时序图、类图、状态图、甘特图等 Mermaid 语法；图表为只读，双击图表或右键选择“编辑 Mermaid 源码…”可修改代码，保存时仍按 fenced code 原样写回 Markdown。
  - 图表以严格安全级别渲染，图表内的脚本、事件与危险链接会被过滤。
  - 新建 mermaid 代码块后，光标离开代码块时自动转换为图表；导出的 HTML / PDF / Word 会保留已渲染的图表。

## ⚙️ 设置默认打开方式

<details>
<summary><b>Windows</b></summary>

软件支持通过启动参数直接打开 md 文件（双击或命令行传入 `.md` 路径即可）。

右键点击任意 `.md` 文件 → **打开方式** → **选择其它应用** → 选择 `snippet-notes-md.exe`（勾选“始终使用此应用打开 .md 文件”）→ **确定**。

</details>

<details>
<summary><b>Linux（UOS / deepin）</b></summary>

Linux 版产物目录内已附带两个桌面项文件，解压后在程序目录执行一次安装脚本即可（重复执行等于更新）：

```bash
./install-desktop.sh
```

脚本会把 `snippet-notes.desktop`（笔记模式）与 `snippet-notes-md.desktop`（md 编辑模式）按实际解压路径安装到 `~/.local/share/applications`，并将 `.md` 文档的默认打开方式指向后者。

两个桌面项的 `StartupWMClass` 分别为 `snippet-notes` 与 `snippet-notes-md`，与程序在 Linux 下为两种模式上报的窗口标识一致，因此任务栏 / 窗口管理器不会把两种打开方式的窗口汇总到一起。

</details>

## 🛠 编译

```bash
# 安装依赖
npm install

# 本地运行调试
./dev.sh run

# 构建当前平台产物
./dev.sh build

# 构建并打包为 zip（或按 199m 分片压缩）
./dev.sh pack

# 生成增量更新包
./dev.sh incr
```

也可以直接使用 npm 脚本：

```bash
npm run dist        # Windows x64
npm run linux.x86   # Linux x64
npm run arm         # Linux ARM64
```

更多命令（版本号变更、变更日志、清理等）可执行 `./dev.sh` 查看帮助。

## 🙏 鸣谢

本项目的实现离不开以下优秀的开源项目：

- [Electron](https://www.electronjs.org/)
- [sqlite3](https://github.com/TryGhost/node-sqlite3)
- [jQuery](https://jquery.com/)
- [Milkdown (Crepe)](https://milkdown.dev/)

其他使用的开源社区产品参见 `lib` 目录及 `package.json` 中的引用信息。

## 📄 许可证

本项目基于 [MIT License](LICENSE) 开源。

***

<div align="center">

**如果这个项目对你有帮助，欢迎点一个 ⭐ Star！**

</div>
