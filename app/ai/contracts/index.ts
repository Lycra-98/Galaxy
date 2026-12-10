/**
 * Agent Runtime 对外合同。
 *
 * 这里只放「跨层共享、且业务/宿主需要认识」的类型：
 *   · 运行结果与步骤（runId / output / steps）—— 字段名锁死
 *   · 模型消息与 provider 接口
 *   · 向量化 provider 接口
 *
 * 不放在这里：
 *   · MAX_ITERATIONS —— 循环上限是配置（ai.runtime.maxIterations），
 *     缺省值在 runtime/internal/load-runtime-config.ts
 *   · 各层内部的配置形状与实现细节
 *
 * 字段是从原文件原样搬过来的，一个都没有改；改字段等于改合同。
 */

/** 计划要做的动作：调技能 / 调工具 / 收尾回答。 */
export type PlanAction = 'skill' | 'tool' | 'final';

/** PlanAction 的别名（施工单与宿主代码里两种叫法都出现过）。 */
export type PlanActionType = PlanAction;

/**
 * 一次计划的产物。
 *
 * response 是模型原始的 assistant 文本 —— 编排要把她原样 push 回 messages
 * （多轮工具调用协议要求），所以它不属于「解析结果」，而是原料。
 */
export interface PlanResult {
  action: PlanAction;
  /** 模型这一轮说的话（可能为空；带 tool_calls 时通常为空） */
  response: string;
  /** action 为 skill / tool 时，要执行的名字 */
  name?: string;
  /** 解析后的入参 */
  input?: unknown;
  /** 上游给的调用 id；push role=tool 时必须回填 */
  toolCallId?: string;
  /** 计划失败原因（例如工具名不认识），仅用于记录 */
  detail?: string;
}

/**
 * 步骤类型：护栏、计划、技能、工具、观察、收尾。
 *
 * guardrail 是入口检查的记录：命中规则时它通常也是唯一的一步 ——
 * 编排在 Planner 之前就返回了，模型根本没有被调用。
 */
export type StepType = 'guardrail' | 'plan' | 'skill' | 'tool' | 'observe' | 'final';

export interface Step {
  /** 从 1 开始，按发生顺序递增。 */
  index: number;
  type: StepType;
  /** ISO 时间串，便于排序与排查。 */
  at: string;
  action?: PlanAction;
  name?: string;
  input?: unknown;
  output?: unknown;
  /**
   * 执行来源：技能步为 'skill'，工具步为 'builtin' | 'mcp'。
   * 前端与 Trace 靠它区分「本地内置」还是「外部 MCP 拉回来的工具」。
   */
  source?: string;
  /** 补充说明（错误信息、模型原话摘要等）。 */
  detail?: string;
}

/** 对外返回的运行结果 —— 字段名固定，不许改。 */
export interface RunResult {
  runId: string;
  output: string;
  steps: Step[];
  /**
   * 本次运行所属的线程。
   *
   * 新增字段（不改动上面三个）：客户端拿到它之后，下一轮带着同一个
   * threadId 再请求，服务端就会把本轮问答作为历史拼进去。
   */
  threadId: string;
}

/** 落盘的完整运行记录（Trace 用）。 */
export interface RunRecord extends RunResult {
  agent: string;
  input: string;
  status: 'running' | 'done' | 'blocked' | 'max-iterations' | 'failed';
  startedAt: string;
  endedAt?: string;
  error?: string;
}

/** 流式端点推送的事件。 */
export type RunEvent =
  | { type: 'delta'; content: string }
  | { type: 'step'; step: Step }
  | { type: 'done'; result: RunResult }
  | { type: 'error'; message: string };

/** RunEvent 的别名（流式事件的另一种叫法）。 */
export type AgentStreamEvent = RunEvent;

/** 一次工具调用（OpenAI 协议里的 tool_calls 元素，字段已拍平）。 */
export interface LlmToolCall {
  /** 调用 id —— 回填 role=tool 消息时**必须**带上，否则上游会拒。 */
  id: string;
  /** 要调用的工具名。 */
  name: string;
  /** 原始参数串（JSON 文本，可能不合法，由上层解析）。 */
  arguments: string;
}

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  /**
   * assistant 消息里携带的工具调用。
   *
   * 为什么必须能带：多轮工具调用要求把上一轮 assistant 的 tool_calls
   * **原样**放回 messages，与后面的 role=tool 消息按 id 配对；
   * 只发文本会让上游认为「模型说要调工具、但没人调」，协议直接不成立。
   */
  toolCalls?: LlmToolCall[];
  /** role=tool 时回填：这条结果对应哪次调用。 */
  toolCallId?: string;
}

export interface LlmChatOptions {
  /** 具体模型名；不填则用配置里的默认模型。 */
  model?: string;
  /** 本次对话可用的工具声明（OpenAI function calling 的 tools 数组）。 */
  tools?: unknown[];
  /** 是否以流式返回。 */
  stream?: boolean;
}

/** 一次模型回复的原始形态：文本 + 工具调用意图。 */
export interface LlmAssistantMessage {
  content: string;
  toolCalls: LlmToolCall[];
}

/**
 * 模型调用合同。
 *
 * chat() 必选：大多数调用方只要一句文本。
 * chatRaw() 可选：需要工具调用的编排器才用它；未实现时退化成纯文本。
 */
export interface LlmProvider {
  /** provider 标识，用于在配置里区分实现。 */
  readonly name: string;

  /** 发起一次对话，返回完整文本。 */
  chat(messages: LlmMessage[], options?: LlmChatOptions): Promise<string>;

  /** 发起一次对话，返回原始 assistant 消息（含 tool_calls）。 */
  chatRaw?(
    messages: LlmMessage[],
    options?: LlmChatOptions,
  ): Promise<LlmAssistantMessage>;
}

/** 向量化合同：入参 n 条文本，出参 n 个向量（顺序一一对应）。 */
export interface EmbeddingProvider {
  /** provider 标识，用于日志与配置区分。 */
  readonly name: string;

  /** 批量向量化。 */
  embed(texts: string[]): Promise<number[][]>;
}
