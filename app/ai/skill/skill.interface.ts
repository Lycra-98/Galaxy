/**
 * 技能定义 —— 字段在本节锁定，T3 起填实现。
 *
 * execute 的 input 由 inputSchema 约束；ctx 是运行时传入的上下文。
 */
export interface SkillDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  execute(input: unknown, ctx: SkillContext): Promise<unknown>;
}

/**
 * 技能执行上下文 —— 运行时在调用 execute 前组装好并传入。
 *
 * 只固定两个所有技能都会用到的字段；其余键由具体场景约定，
 * 业务实现按需读取，框架不感知。
 */
export interface SkillContext {
  /** 本次运行的标识，与 /api/ai/agent/run 返回的 runId 一致。 */
  runId?: string;
  /** 会话线程标识，启用记忆时提供。 */
  threadId?: string;
  /** 其他透传字段。 */
  [key: string]: unknown;
}
