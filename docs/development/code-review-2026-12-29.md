# AnnotaMD 仓库评审 · 2026-12-29

> 本文保留评审时的现象与行号。后续工作树已处理第 01–11 项，详见[整改与验收记录](code-review-2026-12-29-resolution.md)。VS Code 扩展按要求暂不处理。

**建议先修正文和批注的保存链路，再扩展多端协作。** 这次最值得关注的是编辑器把最新一版标成已保存，却没有发出这版的写入请求。其次是批注遇到并发修改或文件暂时离线时，用户缺少恢复入口。现有的原子写文件、历史标识、批注版本号和 Agent 事务都可以保留，优先修正它们之间传递的结果。

基线为 `main` 的 `9a1d1e22dc14dfcabc220f2200e19ffca8581fcd`，根包和桌面端均为 `2.26.1`。开始时受跟踪文件无本地差异。未跟踪的 `packages/vscode-extension/` 单列，不计入该提交。以下行号以此基线为准。

## 建议排期

| 优先级 | 事项 | 为什么现在做 |
| --- | --- | --- |
| P1 | 01 保存回执、02 关闭、03 改名与格式 | 可能跳过写入、关闭未保存内容，或者写回旧路径 |
| P1 | 04 外部修改 | 快速连续写入时，编辑器可能一直显示旧内容 |
| P1 | 05 批注冲突、06 离线恢复 | 已复现草稿丢失和误清理，涉及用户无法从 Markdown 恢复的数据 |
| P1 | 07 Agent 回退冲突 | 保留了用户文字，但同一编辑器里无法正常开始下一轮 |
| P2 | 08 Markdown 往返、09 批量读取 | 特定输入会改写文档结构，重批注场景会延长主线程占用 |
| P2 | 10 静态检查、11 发布检查 | 本地已有 lint 错误，发布脚本还缺手动安装包完整性检查 |

P1 建议在下一个稳定版本前处理。P2 可独立安排，涉及对应 PR 的 lint 错误应在合入前清掉。下文“复现”指在注明的层级观察到了行为。磁盘写入失败使用可控模拟，没有制造真实磁盘故障或操作个人文档。

## 01 保存成功回执可能把未写入的下一版标成已保存

**已复现 · Pinia、真实保存监听、模拟 IPC 与时钟。** 标签里有 A，执行保存，在成功回执前继续输入 B。随后送达 A 的成功回执，再推进 1.5 秒。标签正文是 B，保存历史号变成 2，`isSaved=true`，但捕获到的保存内容只有 A。关闭标签时会直接走已保存分支。下一次启动也可能用 A 覆盖恢复缓冲里的 B。

另存为也有基线错误。用真实 `SyntheticHistory` 从 A 改成 B，发送另存为请求，模拟新路径保存成功，再撤销回 A。请求保存的是 B，标签却继续拿原文件的历史号 0 比较，A 被判定为已保存。首次保存也走这条路径。

- [主进程保存](../../packages/desktop/src/main/menu/actions/file.ts#L213) 仅回传标签 ID，首次保存和另存为换路径发送 `set-pathname`。
- [编辑器状态](../../packages/desktop/src/renderer/src/store/editor.ts#L699) 第 699–746 行从回执时刻的历史取值，换路径分支直接设为已保存。[定时器](../../packages/desktop/src/renderer/src/store/editor.ts#L1647) 看到已保存就跳过。第 625–655 行 Agent 等待保存也只匹配标签 ID。[启动恢复](../../packages/desktop/src/main/windows/editor.ts#L661) 信任 `isSaved`。
- **建议** 每次写入绑定请求 ID、目标路径、正文版本和序列化选项。回执只确认实际写入的那份快照。当前版本已前进时保持未保存，并确保新版本仍有写入计划。源码模式没有同形历史，不能只靠 Muya 历史号。
- **验收** 普通保存、自动保存、首次保存、另存为、Agent 发消息前保存都跑“提交 A → 输入 B → A 返回”。检查真实写入字节、标签标记、重开内容，并加一条另存为后撤销的回归。

## 02 关窗时，取消保存、写入失败和恢复失败都可能放行

**已复现 · 注册的主进程处理器和渲染端关闭监听，模拟对话框、文件写入或缓冲返回值。**

| 操作 | 实测结果 | 影响边界 |
| --- | --- | --- |
| 启动设置为打开空白页等非恢复模式，关窗选保存，再取消未命名文件的路径对话框 | 仍发出 `window-close-by-id` | 用户取消了第二个对话框。第一个确认框直接取消已有保护 |
| 同一流程中已命名文件写入失败 | 发出 `tab-save-failure`，仍发出关闭事件 | 混合多标签时只要有一个失败就不能认定全部保存成功 |
| 默认 `restoreAll`，最后一次恢复缓冲写入返回 false 或抛错 | 两种情况均发出 `annotamd::close-window` | 上一次缓冲可能仍在，最后一段编辑没有恢复保证 |
| 当前脏标签有一笔待提交的编辑，直接关闭标签 | 模拟的刷新监听未触发，关闭保存请求携带旧正文 | 已验证未刷新。真实键盘输入能否撞上同一帧取决于调度 |

[保存处理](../../packages/desktop/src/main/menu/actions/file.ts#L199) 第 199–232 行把取消和写失败都变成正常完成的空结果。第 334–336 行关闭标签会过滤空结果，但[窗口关闭](../../packages/desktop/src/main/menu/actions/file.ts#L429) 第 443–444 行忽略整组结果。[渲染端关闭](../../packages/desktop/src/renderer/src/store/editor.ts#L773) 捕获异常后继续，未检查布尔值。[恢复写入](../../packages/desktop/src/main/editorBufferStore/index.ts#L187) 确实有返回 false 的路径。单标签关闭第 1093、1190 行也没有复用第 607 行的刷新。

**建议与验收** 在读快照前统一刷新当前编辑器。明确区分保存成功、用户取消、写入失败。用户选保存后，只有本次全部成功才关闭窗口。默认恢复模式必须确认当前缓冲写入成功，否则保留窗口，提供重试和另存为。沿用现有 `window-close-cancelled`，同时检查重启更新被取消。保留用户明确选择“不保存”的行为。

## 03 改名、移动和格式切换会破坏保存状态

**已复现 · 渲染端实际状态和发出的 IPC。** 下列三个入口需要分开验证。

| 路径 | 实测 | 建议 |
| --- | --- | --- |
| 正文从 A 改成 B，自动保存前移动文件，收到路径更新 | 只发送了移动请求，B 变为已保存。文件菜单改名共用同一回执 | 仅移动路径时保留未保存状态，将定时器改投新路径 |
| 侧栏改名，随后等自动保存 | 标签已指向新路径，保存请求仍带旧路径和 B | 更新路径时废弃旧请求，写入前核对当前路径。是否实际重建旧文件取决于授权和磁盘状态 |
| 有未保存编辑时切换 LF → CRLF | 只更新菜单，标签变为已保存，定时器跳过。编码、文末换行存在相同赋值 | 格式变化参与待保存判定。只在写入确认后清除标记 |

[菜单路径操作](../../packages/desktop/src/main/menu/actions/file.ts#L508) 第 518、567 行调用 `fsRename`，没有写正文。[编辑器](../../packages/desktop/src/renderer/src/store/editor.ts#L724) 第 724 行统一设为已保存。[侧栏](../../packages/desktop/src/renderer/src/store/project.ts#L410) 走另一条第 932 行附近的路径更新，自动保存捕获了旧参数。[格式命令](../../packages/desktop/src/renderer/src/store/editor.ts#L1766) 第 1772、1794、1806 行直接覆写保存标记。编码和文末换行是源码核对，未另外模拟。

**验收** 开关自动保存各测一次，在一秒内改名或移动后重开，确认新路径是 B，旧文件没有复活。切换格式后检查字节、BOM、行尾及关闭提示。

## 04 保存后紧接着发生的外部写入可能被忽略

**已复现 · 本机临时文件、真实原子写入与 Chokidar，模拟窗口发送与编码探测。** 监听一个已存在的 Markdown 文件，原子保存后按应用逻辑登记自写事件，55 毫秒后由另一写入覆盖为 `external-early`。等待 1.7 秒后，磁盘是外部版本，底层收到一次 change，窗口收到零条更新。再写入 `external-late` 并等待，第二次 change 正常送达。两次运行均观察到同样结果。这里验证到漏通知，尚未实测后续用户再次保存导致覆盖。

[窗口管理](../../packages/desktop/src/main/app/windowManager.ts#L474) 设定约 1.3 秒的忽略期。[文件监听](../../packages/desktop/src/main/filesystem/watcher.ts#L447) 在稳定等待后按路径、时间和 mtime 判断来源，无法区分合并事件里的最后一次写入。[编辑器重载](../../packages/desktop/src/renderer/src/store/editor.ts#L1838) 收到不同内容又会取消待保存并重载。两边都需要知道上次确认写入的内容。

**建议与验收** 用上次实际写入内容比对稳定后的磁盘快照，只忽略一致的自写。若本地、磁盘都偏离保存基线，保留两份并展示差异。测试自写、紧跟外部写、同大小改写、后台标签有未保存内容四条路径，保留现有干净标签自动重载和撤销行为。

## 05 批注写入冲突后本地修改消失，调用方仍收到正常完成

**已复现 · 真实 Pinia 和临时 SQLite，用内存调用代替 IPC 传输。** 从版本 1 开始，先由另一写入方给已有线程回复，数据库进入版本 2。本地尚未刷新，连续新增两条评论。第一次提交因旧版本被拒绝，第二次提交只带重载后的原评论。最终数据库版本 3，远端回复保留，两条本地新增在内存和数据库中均不存在，等待写入的 Promise 正常完成。

[批注队列](../../packages/desktop/src/renderer/src/store/annotamdComments.ts#L322) 第 345–355 行捕获所有错误后直接覆盖本地数组，队列只记录“还有写入”，没有保存要重放的操作。[批注侧栏](../../packages/desktop/src/renderer/src/components/annotamd/CommentPane.vue#L1320) 和[文末回复](../../packages/desktop/src/renderer/src/components/annotamd/DocumentCommentFooter.vue#L374) 都在提交后立即清空输入。[MCP 回复](../../packages/desktop/src/main/comments/AgentBridgeServer.ts#L145) 会推进同一文档版本并广播，存在真实并发来源。

**建议与验收** 区分版本冲突与存储异常。对新增评论、回复使用稳定 ID 重放，编辑同一条消息发生冲突则保留草稿并让用户比对。写入失败必须对界面可见。以两个提交者覆盖“外部回复 + 本地连续新增”，验证重开后每条只出现一次。再测试磁盘不可写时草稿可复制、可重试。

## 06 文件临时离线，恢复后仍可能被当作已删除

**已复现 · 临时文件和真实 SQLite，注入时钟推进八天。** 创建带评论的文件，临时改名，查询旧路径触发缺失标记。随即改回原名，文件身份不变，查询原路径仍返回 null。期间没有在编辑器里重新加载该文件。八天后第一次 `load` 得到零条评论。

[清理代码](../../packages/desktop/src/main/comments/CommentService.ts#L244) 第 259–270 行只检查未标记缺失的记录，第 251 行删除超期记录前不复核文件。第 85–88 行和第 329 行在恢复身份前先清理。表的级联删除会一并移除回复。七天内通过正常编辑器加载同一文件有机会恢复，因此这不是每次改名都会触发的缺陷。

**建议与验收** 清理时先重新核验到期候选，文件身份一致就恢复。原路径被另一个文件占用时保留供人工重新关联，避免直接挂错。测试暂时卸载、原样恢复、同名新文件和真实持续删除，保留现有七天删除规则。

## 07 Agent 回退冲突后，界面与编辑器对本轮是否结束的判断不一致

**控制器已复现，界面及主进程按调用链核对。** 初始第二行为 `beta`，Agent 改为 `BETA`，用户继续改为 `BE-user-TA`。回退返回 `agent-user-edits-overlap`，用户文本受到保护。但同一控制器、同一文档的新一轮 begin 返回 `document-turn-busy`。

[回退处理](../../packages/desktop/src/renderer/src/components/editorWithTabs/agentDocumentTransaction.ts#L548) 在冲突时直接返回，只有回退成功或保留才释放文档占用。第 459 行阻止下一轮。[主进程](../../packages/desktop/src/main/ai/AiWorkspaceService.ts#L443) 却把冲突、过期、失败都记为带结束时间的 `conflicted`，且只允许处理 `applied-unreviewed`。[变更卡片](../../packages/desktop/src/renderer/src/components/agent/AgentChangeSetCard.vue#L43) 也只给待处理状态展示按钮。

**建议与验收** 让冲突保留“保留当前内容并结束本轮”的操作，确认后同步释放占用。切错文档等可恢复失败应允许回到目标文档重试。沿用 [已有重叠编辑用例](../../packages/desktop/test/unit/specs/annotamd-agent-document-transaction.spec.ts#L274)，把断言延长到处理冲突、再次发送、重新打开会话。另查运行中删除文件的分支，第 1350–1360 行读盘失败直接返回，需验证零修改事务能否释放。

## 08 Markdown 往返可能丢图表属性或改变代码块结构

**已复现 · 实际 MarkdownToState → StateToMarkdown，连续转换两次。**

| 输入 | 第一次输出 | 再次解析的影响 |
| --- | --- | --- |
| Mermaid 围栏首行 <code>&#96;&#96;&#96;mermaid {#fig-a}</code> | 只保留 <code>&#96;&#96;&#96;mermaid</code> | 附加 ID 无法恢复 |
| 外层四个反引号的 Mermaid 块，正文三行分别为 A、三个反引号、B | 外层缩成三个反引号 | B 跑到图表块外，末尾多出空代码块 |
| 首行 <code>~~~js title=&#96;sample&#96;</code>，正文为一行 JS | 外层变成反引号，信息串也含反引号 | 第二次序列化新增空行和围栏，结构不稳定 |

[图表导入](../../packages/muya/src/state/markdownToState.ts#L481) 只保存类型及高亮语言。[导出](../../packages/muya/src/state/stateToMarkdown.ts#L358) 的普通代码路径只处理反引号长度，第 424 行图表路径固定输出三个反引号。桌面端在[正文编辑事件](../../packages/desktop/src/renderer/src/components/editorWithTabs/editor.vue#L2468) 序列化整份文档，改别的段落也可能带出这些差异。没有验证单纯打开文档就写盘。

**建议与验收** 保存完整信息串和围栏字符，让代码和图表复用安全围栏选择。样例应检查首轮属性、块数量和第二轮稳定性。对照样例中带转义竖线的表格、从 3 开始的列表、硬换行、YAML、普通 Python 属性和引用链接均未出现上述现象。

## 09 MCP 批量读取评论时重复加载整篇文档的线程

[批量入口](../../packages/desktop/src/main/comments/CommentService.ts#L143) 对每个 ID 调一次 `getComment`。每次重新检查库中路径，再通过[完整加载](../../packages/desktop/src/main/comments/CommentService.ts#L544)枚举该文档所有评论，逐条查回复，最后筛出目标。同文档取 N 条、总计 C 条线程时，单是回复查询就有 N × C 次。[桥接层](../../packages/desktop/src/main/comments/AgentBridgeServer.ts#L142) 直接同步调用此方法。此测量针对 MCP 批量读取，内置 Pi 直接读取一次文档的路径不同。

| 同一文档线程数，全部读取 | 10 | 50 | 100 | 200 |
| --- | ---: | ---: | ---: | ---: |
| 单次读取中位耗时 | 0.7 ms | 9.5 ms | 33.7 ms | 131.8 ms |

本机 macOS arm64，Node 26.7.0，单个临时 SQLite 库，仅一篇文档，每线程一条短回复。每档预热一次，再读五次取中位数，每次核对返回数量。时间只含服务方法，未测 Electron 帧率和跨进程开销。

**建议与验收** 每批只刷新一次缺失状态，批量取目标线程和回复，保持输入顺序、缺失 ID 和跨文档拒绝语义。用查询次数做回归断言，避免同一批查询随线程总数平方增长。

## 10 两套 lint 均失败，功能检查未覆盖这项门槛

- 根目录 `./node_modules/.bin/eslint .` 返回 51 个错误、423 个警告，涉及 10 个有错误的文件。50 条可自动修复，另有一个空对象模式。主要集中在 Agent 代码及测试，例如 [AiWorkspaceService.ts](../../packages/desktop/src/main/ai/AiWorkspaceService.ts#L664)。
- `npm --prefix packages/muya run lint` 返回 36 个错误、19 个警告。错误全部在 [codeBlockLineNumbers.ts](../../packages/muya/src/utils/codeBlockLineNumbers.ts#L128)，其中 20 个缩进、3 个箭头函数括号、13 个命名问题。
- [桌面 lint](../../.github/workflows/lint.yml#L3) 和 [Muya lint](../../.github/workflows/muya-lint.yml#L3) 按 PR 条件触发。本次仅验证本地命令，未查询或推断某次远端 CI 状态。建议按包独立修整，避免全仓格式重写。发布候选预检应明确展示两套检查结果。

## 11 更新清单通过，仍可能缺少手动安装包

[清单生成器](../../scripts/generateUpdateManifests.mjs#L13) 要求两个 Mac ZIP、两个 Windows 安装 EXE 和 Linux AppImage。直接传入仅含这五个文件名的样本，`validateUpdateArtifacts` 正常返回。[发布流程](../../.github/workflows/release.yml#L150) 合并各平台产物后生成清单和校验文件，再用通配符发布。[下载说明](../../README.md#L57) 另有两种架构的 DMG、DEB 和 RPM。

**建议** 保持更新器的校验职责，发布前另验面向用户的必需文件、架构、版本、非空大小和校验清单覆盖。缺一个安装包就停止发布。未检查在线 Release，也没有证据说明该版本实际缺包。

## 未跟踪的 VS Code 扩展

按本地 30 个未跟踪文件独立评审。下列位置相对 `packages/vscode-extension/`，未运行真实 VS Code 宿主。

1. **共享评论库时，Resolve 后可能无法 Reopen。** `src/sidebar.ts:93` 显示两种操作，`src/commentStore.ts:261–282` 标记 resolved 后整组替换。桌面 [CommentService.replace](../../packages/desktop/src/main/comments/CommentService.ts#L199) 删除旧集合，只重新插入未解决项，回复也随级联删除。若连接桌面库，先明确产品语义，按当前桌面约定告诉用户操作后不可恢复，或在两端共同支持归档后再开放重开。用临时库验证，避免拿正式库试验。
2. **切换标签会混淆目标。** `src/commentStore.ts:53–73,218–257` 按最后附加的文件设置活动路径，目录跳转却取第一个 Webview。回复只按评论 ID 取线程。选区也全局共享，`src/webview/editor.ts:194–207` 折叠时直接返回。建议按活动面板 URI 路由，失焦清空选区，提交前校验线程归属。回归 A、B 同开后反复切换、跳标题、回复和发送选区。
3. **编辑失败后仍安排数据库快照。** `src/annotamdEditorProvider.ts:133–138,224–233` 全文替换未检查 `applyEdit` 返回值，也没有串行化同一文档的请求。应基于成功应用后的文档版本更新快照，处理失败时保留未提交编辑。模拟返回 false 和先后两笔编辑交错。
4. **测试入口和安装可复现性。** 本机 Node 26.7.0 执行 `npm --prefix packages/vscode-extension test` 报 `MODULE_NOT_FOUND`，目录参数被当模块加载。显式运行 `node --test packages/vscode-extension/test/*.test.mjs` 显示 2 项通过，但 `commentAnchor.test.mjs` 仅加载既有 bundle、检查导出，没有锚点断言。构建脚本写死 pnpm 内部 esbuild 版本路径，根锁文件没有该扩展的 importer。建议先决定是否纳入工作区，再声明构建依赖并增加从干净检出到双文档读写的验证。

## 工程和产品想法

1. **用一条保存记录串起界面、磁盘和恢复。** 先统一普通保存和自动保存，再接入另存为和路径操作。保留现有原子写，不必重写编辑器。用户只需看到“尚未保存、正在保存、已保存、外部有新版本、写入失败”中当前相关的状态。错误时提供可直接复制或另存最新正文的入口。
2. **以“改完一篇稿”作为跨模块回归。** 在临时文档上添加评论、让本地模拟 Agent 改正文、用户继续改同一行、尝试回退、处理冲突、保存并重开。最后检查磁盘字节、评论和回复、差异状态、能否继续下一轮。优先补在已有测试上，再把关键文件登记到 [验证脚本](../../scripts/verifyAnnotaMD.mjs#L172)。
3. **为协作增加可恢复性。** 先让未提交评论可重试，再给离线文档提供重新关联预览。多端共同写库前，把 [replace 和 reply 的版本检查](../../packages/desktop/src/main/comments/CommentService.ts#L164) 纳入同一写事务。当前检查发生在 `BEGIN IMMEDIATE` 之前，这属于多进程风险，未复现同时提交。桌面单进程的同步调用和独立宿主共享数据库应分开测试。
4. **用真实文稿样本扩充往返测试。** 常用样例选技术设计文档中的图表、表格、脚注和引用。分别检查“改一个段落，其他块不丢语义”和“再次保存不再变化”。这比仅看测试总数更贴近用户在 Git 中审稿的体验。

## 覆盖与边界

全仓清点 1,692 个受跟踪文件，Desktop 751、Muya 812、MCP 14、脚本 14、GitHub 配置 14、文档与站点 69、其他 18。按模块入口追踪高风险读写路径，抽查导出、站点、配置与发布约定。图标、字体、生成数据、历史日志等没有逐行审阅。参考[上轮整改记录](code-review-2026-11-21-resolution.md)选择复核点，所有本次结果均取自当前工作树。

| 本次检查 | 结果 |
| --- | --- |
| `npm run verify:feature` | 通过，覆盖菜单、表格、批注、Agent、标题、编辑器、MCP 等定向检查。脚本在 comments 和 agent 下重复调用同一 MCP 测试，未重复累计 |
| `npm --prefix packages/desktop run typecheck`、`npm --prefix packages/muya run lint:types` | 均通过 |
| `npm --prefix packages/muya run test:spec` | 1,347 项通过。包含对已知偏差的锁定，CommonMark 652 个例子中 78 个预期不匹配，GFM 672 个中 90 个预期不匹配。两套样例有重叠，不能相加当独立缺陷数 |
| `node scripts/generateIpcChannels.mjs --check`、本地化 JSON、Git 差异空白 | 通过，10 份本地化文件均可解析 |
| 根目录和 Muya lint | 失败，见第 10 节 |
| 额外诊断 | 14 个临时用例复核关窗、保存、路径、监听、批注与回退。断言针对现有异常行为，不能作为修复通过的证据。另跑 10 组 Markdown 往返样本、批注计时和清单缺件样本 |
| 未跟踪扩展 | npm 测试入口失败，显式文件方式仅完成有限检查 |

本次没有改动产品代码或既有用例。未运行两个包的全部单测、真实 Electron 或 VS Code 界面、完整构建、打包及远端流水线。临时用例在隔离环境或临时目录执行，未留在仓库的测试目录中。报告中的界面影响根据调用链推断，修复后仍需实际应用验收。
