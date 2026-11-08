/**
 * 运行时类型 —— 编排循环的公共词汇表。
 *
 * 一次运行（run）由若干步（step）组成；每一步或是「计划」，或是「执行」，
 * 或是「观察」，最后一步是「收尾」。字段名与接口返回的 runId / output / steps
 * 一一对应，**不要改名** —— 前端与 Trace 都按这几个键取数据。
 */

/** 单次运行的循环上限。超过就停，返回已有结果并标记 max-iterations。 */
export const MAX_ITERATIONS = 5;

/** 计划要做的动作：调技能 / 调工具 / 收尾回答。 */
export type PlanAction = 'skill' | 'tool' | 'final';

/**
 * 一次计划的产物。
 *
 * response 是**模型原始的 assistant 文本** —— Orchestrator 要把它原样 push
 * 回 messages（多轮工具调用协议要求），所以它不属于「解析结果」，而是"原料"。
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
   * threadId 再请求，服务端就会把本轮问答作为历史拼进去 ——
   * 「刚才问什么」这类追问因此能答。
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
