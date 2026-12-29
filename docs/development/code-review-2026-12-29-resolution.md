# AnnotaMD 评审整改与验收 · 2026-12-29

范围为[评审报告](code-review-2026-12-29.md)第 01–11 项。在 `main` 的 `9a1d1e2` 基础上修改，以下结果来自本次工作树。未提交、未打包、未发布。未跟踪的 VS Code 扩展保留原状。

## 逐项结果

| 项目 | 改动与验收 |
| --- | --- |
| 01 保存回执 | 保存携带请求 ID 和历史号。回执核对实际正文、格式和路径，旧回执不会把下一版标成已保存。Agent 只等待自己的请求。覆盖连续编辑、另存为后撤销、源码输入和保存状态。 |
| 02 关闭 | 读取关闭快照前刷新编辑器。恢复缓冲未确认写入时，未保存内容进入保存对话框。取消或写入失败终止关窗，全部成功后再次检查。临时 Electron 窗口验证取消后保留正文，再次保存成功。 |
| 03 路径与格式 | 自动保存执行时读取当前标签和目标路径。改名、移动不清除未保存状态。编码、行尾和文末换行变化纳入保存，普通保存保留原文档 URI。 |
| 04 外部修改 | 取消基于时间的自写事件过滤。已有保存基线时，自动写入前比对磁盘正文。双方都有修改时暂停自动保存，可展开差异，选择加载磁盘版或继续本地编辑并手动保存。真实文件验证连续写、并发改写、原子替换和重载后撤销。 |
| 05 批注并发 | 在同一 SQLite 写事务中核对版本和写入。以确认过的版本为基线，按 ID 合并独立新增及回复，重试一次。冲突保留本地内容并提示，存储异常可重试。Electron 临时库模拟拒写，重试后只落库一条。 |
| 06 批注恢复 | 清理前再次检查文件设备号和 inode，同一文件恢复关联。不同身份的同名文件不接收旧评论。临时库覆盖恢复后跨过七天，以及持续缺失后正常清理。 |
| 07 Agent 审阅 | 冲突维持待审阅状态和操作按钮。真实 Pi 配合本地模拟模型验证手工覆盖同一区域、回退被拒绝、保留当前内容、下一轮发送、重启续聊和未命名文档跨目录首次保存。 |
| 08 Markdown | 保留图表信息串、围栏字符及长度，普通代码与图表共用定界符选择。四个新增样例检查第一次和第二次保存的全文。 |
| 09 批量评论 | 每批只刷新一次路径，集中查询文档、指定评论和回复，再按请求顺序组装。覆盖缺失、重复 ID、跨文档拒绝和回复归属。 |
| 10 lint | 根目录和 Muya 的 87 个错误全部消除，仍有 419 和 19 个警告。手动触发的 Linux 预检执行两套 lint。 |
| 11 发布检查 | 预检与发布逐平台核对安装和更新文件，发布汇总核对版本、非空文件、三份清单及 SHA-256 覆盖和内容。临时样本中 9 个安装与更新文件、3 个清单通过，移走 x64 DMG 后明确失败。 |

## 验证与复测

- `npm run verify:feature`、`npm --prefix packages/desktop run typecheck`、`npm --prefix packages/muya run lint:types`、`node scripts/generateIpcChannels.mjs --check` 和 `git diff --check` 通过。10 份本地化 JSON 均可解析。
- `./node_modules/.bin/eslint .` 和 `npm --prefix packages/muya run lint` 零错误。`npm --prefix packages/muya run test:spec` 通过 1,347 项，包含已有的预期偏差断言。
- `npm --prefix packages/desktop run build` 生成当前 Electron 验证输出。隔离用户目录和评论库，使用迁移后的真实长文档副本，原件校验值未改变。主回归 41 项、关窗重试 1 项、`test:e2e:editor-layout` 4 项，共 46 项通过。
- 在 `packages/desktop` 下可复跑主要场景。将 `ANNOTAMD_QA_DOCUMENT` 设为可读取的长 Markdown 副本路径，使用 `ANNOTAMD_TEST_BACKGROUND=1` 可在 macOS 后台执行。

```sh
./node_modules/.bin/playwright test --config test/e2e/playwright.config.ts --workers=1 \
  auto-save-modes.spec.ts external-reload-undo.spec.ts issue-1861-filechange.spec.ts \
  watcher-native-events.spec.ts parity-source-undo-saved.spec.ts comment-anchor-lifecycle.spec.ts \
  agent-document-checkpoint.spec.ts agent-context-compaction.spec.ts
```

## MCP 评论批量读取

macOS arm64、Node 26.7.0，单一临时 SQLite 库的一篇文档，每线程一条短回复。每档预热一次后取五次全量读取的中位数，逐次检查返回数量。仅计服务方法耗时。

| 线程数 | 10 | 50 | 100 | 200 |
| --- | ---: | ---: | ---: | ---: |
| 修改前（毫秒） | 0.7 | 9.5 | 33.7 | 131.8 |
| 修改后（毫秒） | 0.1 | 0.2 | 0.3 | 0.6 |

## 使用边界

- 写入失败的评论草稿保留在当前窗口内。请在关窗前重试或复制。发生同一消息的冲突时，放弃本地更改会重新加载数据库版本。
- 自动保存的磁盘比对降低覆盖风险。比对和原子替换之间仍有时间间隔，其他进程不受排他锁约束。明确手动保存会写入本地版本。
- 验证覆盖本地定向测试、桌面构建及真实 Electron 回归。两份工作流已解析并核对五平台矩阵。未跑两个包的全部测试、远端五平台构建、真实安装升级或 Release。
