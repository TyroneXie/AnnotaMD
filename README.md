<h1 align="center">
  <a href="https://tyronexie.github.io/AnnotaMD/"><img src="docs/assets/annotamd-hero.png" width="100%" alt="AnnotaMD — 像写飞书文档一样，写本地 Markdown。选中原文留评论，让 AI 按意见改稿。" /></a>
</h1>

<p align="center">
  <strong>AnnotaMD 是一款开源的本地 Markdown 编辑器。</strong><br>
  快速打开已有的 .md，直接在正文里写作和批注。无需导入文件，也不必先配置 AI。
</p>

<p align="center">
  <a href="https://github.com/TyroneXie/AnnotaMD/releases/latest"><strong>下载最新版</strong></a> ·
  <a href="https://tyronexie.github.io/AnnotaMD/"><strong>官网互动演示</strong></a> ·
  <a href="#跟着一条评论改完一篇稿">看审阅流程</a> ·
  <a href="docs/assets/annotamd-readme-showcase.md">试用示例文档</a> ·
  <a href="CHANGELOG.md">更新日志</a>
</p>

<p align="center">
  <a href="https://github.com/TyroneXie/AnnotaMD/releases/latest"><img src="https://img.shields.io/github/v/release/TyroneXie/AnnotaMD?label=Release&amp;color=245BE8" alt="最新稳定版本" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-08775B" alt="MIT 开源协议" /></a>
  <br>macOS　/　Windows　/　Linux
</p>

## 为什么用 AnnotaMD？

- **不用搬家。** 打开电脑上的文件或整个项目目录就能写，不用先导入知识库。保存的仍是普通 `.md`，可以用 Git 比较改动，也能换个编辑器继续写。
- **写的时候只看正文。** 像在飞书文档里一样，选中文字改格式，拖动表格列宽，从段落旁的块菜单插入图片、代码或待办。要检查原始标记，切到源码模式即可。
- **长文档也能快速打开。** 在[一次表格密集文档的对比测试](docs/releases/release-notes-v2.10.1.md)中，含 51 张表格、1,513 个单元格的文档，打开阶段从约 **4.06 秒缩短至 0.43 秒**。这是该次优化前后的结果，不是应用冷启动时间；实际速度取决于设备和文档。
- **评论留在原文旁，正文保持干净。** 点击评论就能回到对应段落，跨段落、跨列表也能选。评论与回复单独存放在本机，不会混进 Markdown 或 Git 差异里。

## 跟着一条评论改完一篇稿

打开示例文稿[《沿着海岸，骑到灯塔》](docs/assets/annotamd-readme-showcase.md)。写到「沿海这段路很美」时，想让读者也听见海浪声。怎样改得更具体？

1. **选中原句，留一条评论。** 写下「“很美”有点笼统。能写写在路上听到的声音吗？」也可以给全文留意见，在同一条评论下回复，处理完再标记为已解决。
2. **让 AI 读懂你的意见。** 在侧栏输入「按评论帮我润色这篇手记」。内置 Pi Agent 可以一起读正文、原文引用和线程回复。切回这份文档时，还能继续上次的对话。
3. **看过差异再决定。** 启用「请求批准」控制写入。让 AI 按确认过的建议修改文档，查看改动，保留或回退这一轮修改。

![AnnotaMD 胶囊布局：左边是 AI 给出的两处润色建议，中间是带插画和路线表的骑行手记，右边的两条评论分别对应里程和海边的描写。](docs/assets/annotamd-capsule-workspace-64e885d0.png)

<p align="center"><sub>胶囊布局实拍，使用演示文档和模拟模型。<a href="https://tyronexie.github.io/AnnotaMD/#workspace">查看批注特写和选区问答</a></sub></p>

只想改一句？选中文字，点 **询问 AI**。回答就在原文旁边。明确要求改写时，可以把结果应用到选区，之后也能撤销。

![选区询问 AI：选中「沿海这段路很美」，在原文旁边询问如何写得更有画面感。](docs/assets/annotamd-capsule-ask-ai-5327d969.png)

## 从随手记到技术文档

| 你在做什么 | 可以这样用 |
| --- | --- |
| 读一份长方案 | 用大纲、章节折叠和自动标题编号定位段落，在多个文件夹中全文搜索。可用[跨文档标题链接、源码行号与返回阅读位置](docs/development/markdown-links.md)。 |
| 整理项目进度 | 表头随滚动吸顶，单元格支持换行、图片和链接。粘贴图片后可直接缩放、对齐，设置保存目录。 |
| 写技术设计 | 直接编辑代码块、数学公式和 Mermaid 图表。源码和图形可以并排看，也支持 PlantUML、Vega-Lite、脚注和 YAML Front Matter。 |
| 专心写长文 | 自选字体、留白、主题和快捷键，切换专注或打字机模式。支持自动保存、外部文件变更重载和会话恢复。 |
| 交付文稿 | 导出 PDF、HTML 或直接打印。安装 Pandoc 后还可以导入 Word、HTML 和 LaTeX。 |

## 下载安装

在 **[最新稳定版](https://github.com/TyroneXie/AnnotaMD/releases/latest)** 的 Assets 中，选择与你的电脑匹配的文件。首次安装提示和校验方法见同一页的发布说明。

| 系统 | 下载哪个文件 |
| --- | --- |
| macOS | Apple 芯片选 `mac-arm64`，Intel 选 `mac-x64`。手动安装用 `.dmg`，应用内更新使用 `.zip`。 |
| Windows | 大多数电脑选 `win-x64`，ARM 设备选 `win-arm64`。下载安装请选 `-setup.exe`。 |
| Linux x64 | Ubuntu / Debian 选 `.deb`，Fedora 选 `.rpm`，也可使用 `.AppImage`。 |

打开文件即可写作和评论，**不需要配置 AI**。功能以所安装版本的发布说明为准。

<details>
<summary><strong>如何启用 AI？能用自己的模型吗？</strong></summary>

进入「设置 → Agent」，添加服务商，按需填写 API 密钥，从列表启用模型或手动填写模型 ID。内置 Pi 无需另装。支持 OpenAI 兼容接口和 Anthropic Messages，可选 DeepSeek、OpenAI、Claude、Gemini、Ollama 等预设，也可填写自定义地址。

侧栏支持引用选区、附加文本、查看工具执行过程、停止或重试。要让 Codex 或 Claude Code 等外部工具读取和回复评论，参见 [MCP 接入说明](tools/annotamd-mcp/README.md)。

</details>

<details>
<summary><strong>把 Markdown 发给别人，评论会跟过去吗？</strong></summary>

不会。评论和回复保存在本机的 SQLite 数据库中，不写进 `.md`。这里的飞书式体验指编辑和评论交互，不代表多人实时同步。

使用 AI 时，任务所需的选区、上下文、正文或评论会发送给你配置的模型服务。处理敏感文档前，请确认服务地址和数据使用规则。

</details>

## 开发

需要 Node.js 20.19+ 和 pnpm 10。仓库的 `packageManager` 字段记录了对应的 pnpm 版本。

```bash
pnpm install
pnpm dev
```

### 用指定文档启动开发版

```bash
ANNOTAMD_OPEN_FILE=/absolute/path/to/document.md pnpm dev
```

### 验证与构建

```bash
npm run verify:quick
npm run verify:feature
npm run verify:agent
pnpm build
```

| 目录 | 内容 |
| --- | --- |
| [`packages/desktop/`](packages/desktop/) | Electron 桌面应用、评论存储、Pi 集成 |
| [`packages/muya/`](packages/muya/) | Muya 所见即所得编辑器 |
| [`tools/annotamd-mcp/`](tools/annotamd-mcp/) | 可选的外部 Agent 评论接入 |
| [`docs/`](docs/) | [官网源码](docs/index.html)、开发资料、演示文档和发布说明 |
| [`scripts/`](scripts/) | 验证与构建脚本 |

## 致谢与许可

AnnotaMD 使用 Muya 开源编辑器内核，并集成了 Pi。项目采用 [MIT License](LICENSE)，依赖版权和许可见[第三方声明](THIRD-PARTY-NOTICES.txt)。
