# Part3 spec · Agent Runtime Harness

在已有的 Vite + Nest 之上，给 elpis 加一层**可上线的 Agent Runtime Harness**。

边界一句话：框架提供能力与契约，业务仓提供实现与数据。

## 目标

给 elpis 加一层可上线的 Agent Runtime Harness。

- 模型调用、技能 / 工具注册、编排、检索、记忆、护栏、追踪、评测都在**框架**里；
- 具体业务（查项目、查人员）与模型配置留在 **elpis-demo**。

## 稳定面（合同）

以下五条是已对外承诺的合同，Part3 全周期不得变更：

- `serverStart()` / `frontendBuild()` 不变（签名与语义都不动）；
- `POST /api/ai/agent/run` → `{ runId, output, steps }`，**字段名锁死**；
- 流式端点的 `done` 事件与 JSON 端点**同构**（同样给出 runId / output / steps）；
- `/api/ai/*` 走登录 + 验签，**不进白名单**；
- 前端全部在 `elpis-demo`；页面走已有的 `custom` 扩展位，框架**不新增** `moduleType`。

## 禁止

- 在 demo 里自写 `runAgent()` —— 编排必须留在框架；
- 把「查项目」这类业务写进框架；
- 为 Chat 另起 `index.html` 或独立前端工程；
- 改 `runId` / `output` / `steps` 字段名；
- 为演示关掉鉴权。

## 验收（Part 结束）

以 `tasks.md` 的 14 条为准：每条都给出可复现的完成标准，一节课只执行一条。

整体判定：**稳定面未破、鉴权未关、框架无业务、框架不新增 `moduleType`**，即为通过。