import type { ModuleRef } from '@nestjs/core';

/**
 * 工具定义 —— 「可被 Agent 调用的一个能力」。
 *
 * 与 Skill 的区别（别把两者混在一起）：
 *   Skill 是**业务写的一次能力调用**（读某个 model、查某个表），声明与实现在业务仓；
 *   Tool 是**框架能反射执行的通用动作**（调 Service 方法、检索、外部进程调用），
 *   声明与 execute 必须写在同一个文件里 —— 不另建配置入口。
 *
 * 所以 `source` 用来区分来源：
 *   'builtin'   框架内置（见 builtin/*.tool.ts）
 *   'mcp'       从外部进程拉回来的（T8）
 *   其它        业务自行登记的（retrieve 之类，T9）
 */
export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  execute(input: unknown, ctx?: ToolContext): Promise<unknown>;
  /**
   * 来源标记：'builtin' 框架内置 / 'mcp' 外部 MCP 拉回。
   * 收紧成联合类型，避免有人随手写个自定义值让列表与 Trace 失去区分度。
   */
  source?: 'builtin' | 'mcp';
}

/** 工具执行上下文（与 SkillContext 同形，运行时决定填什么）。 */
export interface ToolContext {
  runId?: string;
  threadId?: string;
  [key: string]: unknown;
}

/**
 * 内置工具的工厂签名。
 *
 * 为什么是「工厂」而不是直接的对象：
 *   内置工具要反射调用 Nest 容器里的 Service，而容器只能通过注入拿到
 *   （ModuleRef）。工具模块在启动时把 ModuleRef 交给工厂，工厂再把它
 *   闭包进 execute —— 这样声明与 execute 仍然在同一个文件，且无需全局变量。
 */
export type BuiltinToolFactory = (deps: { moduleRef: ModuleRef }) => ToolDefinition;
