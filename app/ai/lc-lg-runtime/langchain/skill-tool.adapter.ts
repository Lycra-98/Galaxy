import { Logger } from '@nestjs/common';
import { tool } from '@langchain/core/tools';
import type { StructuredToolInterface } from '@langchain/core/tools';
import type { JSONSchema } from '@langchain/core/utils/json_schema';
import { SkillScannerService } from '../../skill/skill-scanner.service';
import { ToolRegistryService } from '../../tool/tool-registry.service';
import type { SkillContext, SkillDefinition } from '../../skill/skill.interface';
import type { ToolDefinition } from '../../tool/tool.interface';

/** 名字 → 类别。LangChain 只回名字，执行时仍要按类别分派。 */
export type ToolKind = 'skill' | 'tool';
export type ToolKinds = Map<string, ToolKind>;

const logger = new Logger('SkillToolAdapter');

/**
 * 把一个 Skill 包成 LangChain 的 StructuredTool。
 *
 * execute 仍转调 SkillScanner 拿到的 SkillDefinition ——
 * 适配层只换「外壳」，不重新实现能力，也不缓存实例。
 */
export function toSkillTool(
  skill: SkillDefinition,
  ctx: SkillContext,
): StructuredToolInterface {
  return tool(
    async (input: unknown) => skill.execute(input, ctx),
    {
      name: skill.name,
      description: skill.description,
      // Skill 的 inputSchema 就是 JSON Schema，LangChain 可直接用它生成
      // function calling 的参数声明，不需要再维护一份 Zod 定义。
      schema: skill.inputSchema as JSONSchema,
    },
  );
}

/**
 * 把一个 Tool（内置 / MCP / 业务登记）包成 StructuredTool。
 *
 * 与 skill 的差别只在执行入口：ToolRegistryService 按名字取实现。
 * MCP 工具在注册表里已经是普通 ToolDefinition，所以这里天然覆盖。
 */
export function toRegistryTool(
  definition: ToolDefinition,
  ctx: SkillContext,
): StructuredToolInterface {
  return tool(
    async (input: unknown) => definition.execute(input, ctx),
    {
      name: definition.name,
      description: definition.description,
      schema: definition.inputSchema as JSONSchema,
    },
  );
}

/**
 * 按 Agent 的声明批量产出 StructuredTool，并记录每个名字的类别。
 *
 * 返回的 kinds 与 T5 PlannerService 的 ToolKinds 同义：
 * plan 节点拿到 tool_call 后，用它决定 action 是 skill 还是 tool。
 *
 * 未注册的名字只 warn 并跳过 —— 与 T5 的 buildTools 行为一致：
 * Agent 声明写错不该让整次运行起不来，但日志必须能看见。
 */
export function buildStructuredTools(params: {
  skillNames: string[];
  toolNames: string[];
  skills: SkillScannerService;
  tools: ToolRegistryService;
  ctx: SkillContext;
}): { tools: StructuredToolInterface[]; kinds: ToolKinds } {
  const tools: StructuredToolInterface[] = [];
  const kinds: ToolKinds = new Map();

  for (const name of params.skillNames) {
    const skill = params.skills.get(name);

    if (!skill) {
      logger.warn(`Agent 声明引用了未注册的 skill: ${name}`);
      continue;
    }

    tools.push(toSkillTool(skill, params.ctx));
    kinds.set(name, 'skill');
  }

  for (const name of params.toolNames) {
    const definition = params.tools.get(name);

    if (!definition) {
      logger.warn(`Agent 声明引用了未注册的 tool: ${name}`);
      continue;
    }

    tools.push(toRegistryTool(definition, params.ctx));
    kinds.set(name, 'tool');
  }

  return { tools, kinds };
}
