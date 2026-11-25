# 上下文压缩：现状记录与后续优化

> 状态：**现状记录 + 待优化**（当前版本没有任何自动压缩能力）
> 形成日期：2026-11-25
> 适用基线：AnnotaMD 2.22.1 工作树
> 目标：把「上下文超限」从静默失败/答非所问，变成可预期、可解释、可回收的行为。

## 1. 结论

AnnotaMD 目前**不做上下文压缩**：既没有摘要，也没有按预算裁剪，也没有 token 计量。
两处使用上下文的地方行为不同，风险也不同：

| 位置 | 当前做法 | 超限时的表现 |
| --- | --- | --- |
| 选区问答卡片 | 每次提问是**一次独立的 Pi 运行**，只带本轮指令 + 选区上下文 + 卡片内最近若干轮 | 一次性输入过大时请求失败 |
| Agent 面板会话 | 发送**该会话的全部历史消息** + 系统提示 | 会话越长越容易失败；失败由服务商文案决定 |

是否压缩最终取决于 Pi 运行时；**AnnotaMD 侧没有触发压缩、也没有兜底裁剪**。

## 2. 现状（代码事实）

### 2.1 选区问答

- 入口：渲染进程卡片 `AgentSelectionPrompt.vue` → IPC `annotamd::ai::selection:run`。
- 主进程：`AiWorkspaceService.runSelection()` 每个请求新建一次 Pi 运行
  （`conversationId = runId`），只发送一条 user 消息；本次运行结束即销毁，
  因此**跨请求不会自动累积**。
- 追问上下文由卡片自己维护：`selectionPrompt()` 会把本卡片更早的问答拼进提示词，
  上限是 `HISTORY_MAX_TURNS = 6` 轮、`HISTORY_MAX_CHARS = 8000` 字符；
  超出部分**静默丢弃**，界面没有提示。

### 2.2 Agent 面板会话

- `AiWorkspaceService.send()` 通过 `hostMessages()` 拼装请求：系统提示（来自会话模板）+
  `store.listMessages(conversationId)` 的**全部** user/assistant 消息（连续的 assistant 消息会合并成一条）。
- 没有截断、没有摘要、没有按 token 预算挑选；历史有多长就发多长。

### 2.3 Pi 运行时

- `PiAgentHost` 只做两件事：把消息拼成一次 `runtime.prompt(...)`，以及处理文档/审批桥接。
- 仓库内不存在 `compact` / `summarize` / `truncateHistory` / `maxContext` 之类的实现
  （全仓检索无匹配），所以压缩**一旦需要，就必须由我们显式实现**。

## 3. 风险与症状

1. 长会话或大选区超过模型上下文后，请求直接失败；不同服务商报错文案不一致，用户难以判断该怎么办。
2. 选区卡片会悄悄丢掉最早几轮问答，模型可能答非所问，而界面看起来一切正常。
3. 没有 token 预估，用户无法提前知道「再问一句会不会炸」。
4. 若直接套用 Pi 自带的 session 机制，可能与 AnnotaMD 的会话存储（`AiStore`）产生两份历史，需要先确认边界。

## 4. 后续优化建议

按优先级排列，每项都可独立合入：

**P0 · 发送前按预算裁剪（兜底）**

- 保留系统提示 + 最近 N 轮 + 当前输入，其余丢弃；被丢弃的部分打标记。
- 选区卡片与 Agent 面板共用同一个裁剪函数，避免两套规则。

**P1 · 早期轮次增量摘要**

- 把被裁剪的历史压成一段结构化摘要（目标、已确认结论、待办、涉及文件），随会话滚动更新并持久化。
- 摘要必须幂等：同一段历史重复摘要不叠加；模型失败时保留上一版摘要，不阻塞发送。

**P1 · 超限可读化与自恢复**

- 捕获上下文超限错误，翻译成中文提示，并给出「新建会话继续」「压缩后重发」入口。
- 卡片中被省略的轮次要显式提示（例如「已省略前 3 轮」），不能静默。

**P2 · 用量可见**

- 发送前展示本次请求的大致 token 占用与剩余预算；预算可配置。

## 5. 实施前必须先确认

1. Pi 运行时（`PiAgentHost` 背后的 runtime）是否自带 session 压缩或自动裁剪；
   若自带，需要确认它的触发阈值与我们的兜底逻辑不冲突，避免双重压缩。
2. 摘要与 Pi 原生 session 恢复同时存在时，谁是权威历史来源（建议以 `AiStore` 为准）。

## 6. 验收标准

- 单测：预算裁剪顺序（系统提示必留、最近轮次优先）、摘要幂等与去重、极限输入不越预算。
- E2E：构造超长历史后发送，断言请求体已被裁剪且最近轮次完整；界面出现省略提示；
  超限错误被翻译并可一键新建会话。
- 真实长文档：用多轮长问答复测，确认追问仍然答得准、失败时可恢复。

## 7. 相关代码

| 文件 | 作用 |
| --- | --- |
| `packages/desktop/src/main/ai/AiWorkspaceService.ts` | `runSelection()`（选区问答）、`send()`（会话发送） |
| `packages/desktop/src/main/ai/selectionPrompt.ts` | 选区提示词与卡片历史上限 |
| `packages/desktop/src/main/ai/PiAgentHost.ts` | 拼装 `runtime.prompt()`、会话/文档桥接 |
| `packages/desktop/src/main/ai/AiStore.ts` | 会话与消息持久化 |
| `packages/desktop/src/renderer/src/components/agent/AgentSelectionPrompt.vue` | 选区卡片（多轮展示与历史收集） |
| `packages/desktop/src/shared/types/aiSelection.ts` | 选区请求类型（含 `history`） |
