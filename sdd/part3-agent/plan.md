# Part3 plan · Agent Runtime Harness

## 分层

按「一件事一层」切，每层一个 Nest Module，由 `ElpisModule` 按现有扫描规则装载。

| 层 | 职责 | demo 可替换 |
|---|---|---|
| `llm` | 模型调用（OpenAI 兼容 + 可注册自定义 Provider） | 是（Provider） |
| `embedding` | 文本向量化 | 是 |
| `store` | 追踪 / 记忆 / 向量索引的统一存储接口 | 是（实现与路径） |
| `skill` | 业务能力（扫描注册） | 是（skill 实现） |
| `tool` | 外部能力调用 | 是 |
| `mcp` | MCP 客户端（拉起并调用外部进程） | 否（协议实现） |
| `agent` | Agent 声明与注册 | 是（声明） |
| `runtime` | 编排：轮次、工具调用、checkpoint | 否 |
| `rag` | 切分、检索、拼上下文 | 部分（切分参数） |
| `memory` | 线程记忆 | 否（走 store） |
| `guardrail` | 输入 / 输出护栏 | 是（规则） |
| `trace` | 逐步记录 | 否（走 store） |
| `eval` | 评测运行与报告 | 是（用例） |

目录骨架（T1 的完成标准就是 `ls -R app/ai` 分层完整）：

```
app/ai/
├── llm/          embedding/      store/
├── skill/        tool/           mcp/
├── agent/        runtime/
└── rag/          memory/         guardrail/     trace/     eval/
```

## 三种复用方式

按「业务要不要插手」划分：

1. **扫描注册** —— 框架按约定目录扫编译产物，自动进注册表。
   业务加 skill / tool / agent **不改框架**（与 Part2 业务模块同一套路）。
2. **接口 + 换实现** —— 框架定接口，demo 实现并通过 `config.default.js` 注入。
   典型：`store`、`llm`、`embedding`、`guardrail`。
3. **纯框架逻辑** —— 编排、流式协议、trace 记录、记忆生命周期**不留替换点**，
   保证换业务、换模型都不改变行为。

## 框架无状态

框架自身**不落盘、不建索引、不持有会话**：

- Trace、记忆、向量索引一律通过 `Store` 接口读写；
- 具体实现与存放路径由 demo 在 `config.default.js` 里注入；
- 由此，「重启服务后同 threadId 上下文仍在」才可以被验收 ——
  数据在 demo 的存储里，框架只是不丢上下文。

## 模型接入

不逐家写适配：

- 一份 **OpenAI 兼容 provider** 覆盖大部分厂商（`baseURL` + `apiKey` + `model` 三要素）；
- 选型走 demo 的 `config.default.js → ai.llm`，换厂商只改 `ai.llm.default` 一行；
- 框架覆盖不到的模型形态，由 **demo 实现 `LlmProvider` 注册进来**，不改框架。

## 流式协议

- 一套事件序列，JSON 端点与流式端点共用同一份 run 结构；
- 流式的 `done` 事件与 JSON 响应同构 —— 前端两条路径可以共用渲染逻辑；
- 前端组件（`agent-chat`、`tool-call-card`）只消费事件，不感知传输方式。

## 不做的事

- 不做多租户 / 权限模型（沿用现有登录态）；
- 不做前端工程打包改造（Chat 页走已有 `custom` 扩展位）；
- 不把 Part3 的模型依赖塞进框架的常驻依赖（由 demo 决定用哪个 SDK）。