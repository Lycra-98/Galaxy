import { Injectable } from '@nestjs/common';
import { SkillScannerService } from '../skill/skill-scanner.service';
import { ToolRegistryService } from '../tool/tool-registry.service';
import type { SkillContext } from '../skill/skill.interface';

/**
 * 一次执行的结局。
 *
 * 为什么用「结果对象」而不是直接抛异常：
 *   编排循环要把失败也**当作信息**喂回模型（observe 步骤），
 *   让模型有机会换个参数或换条路重试。
 *   抛异常会终止整轮运行，等于把可恢复的错误变成死局。
 */
export interface ExecuteOutcome {
  ok: boolean;
  output?: unknown;
  error?: string;
  /**
   * 执行来源：'skill' 用于技能，'builtin' | 'mcp' 用于工具。
   * 编排器把它写进 step，Trace 与 SSE 的 step 事件就能看出
   * 「这一调用是本地的还是外部进程的」。
   */
  source?: string;
}

/**
 * ExecutorService —— 按名字执行单个动作。
 *
 * 只做三件事：按类别取实现 → 调用 → 把结果或错误包成统一形态。
 * 它不认识任何具体技能/工具，全部通过两个注册表按名字查。
 */
@Injectable()
export class ExecutorService {
  constructor(
    private readonly skillScanner: SkillScannerService,
    private readonly toolRegistry: ToolRegistryService,
  ) {}

  async execute(params: {
    action: 'skill' | 'tool';
    name: string;
    input: unknown;
    ctx: SkillContext;
  }): Promise<ExecuteOutcome> {
    if (params.action === 'skill') {
      const skill = this.skillScanner.get(params.name);

      if (!skill) {
        const available = this.skillScanner.names();
        return {
          ok: false,
          error: `未知 skill: ${params.name}。已注册：${
            available.length ? available.join(', ') : '(无)'
          }`,
        };
      }

      try {
        return {
          ok: true,
          output: await skill.execute(params.input, params.ctx),
          source: 'skill',
        };
      } catch (error) {
        return { ok: false, error: toMessage(error), source: 'skill' };
      }
    }

    const tool = this.toolRegistry.get(params.name);

    if (!tool) {
      const available = this.toolRegistry.listNames();
      return {
        ok: false,
        error: `未知 tool: ${params.name}。已注册：${
          available.length ? available.join(', ') : '(无)'
        }`,
      };
    }

    // tool.source 由注册表保证（内置 builtin / MCP 为 mcp）
    const source = tool.source ?? 'unknown';

    try {
      return {
        ok: true,
        output: await tool.execute(params.input, params.ctx),
        source,
      };
    } catch (error) {
      return { ok: false, error: toMessage(error), source };
    }
  }
}

function toMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
