import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { builtinTools } from './builtin/index';
import type { ToolDefinition } from './tool.interface';

/**
 * ToolRegistryService —— 工具注册表。
 *
 * 职责边界（刻意划窄）：
 *   本文件**只管注册表**：register / get / list / listNames。
 *   任何一把工具的名字、描述、入参 schema、execute 都不写在这里 ——
 *   内置的写在 `builtin/*.tool.ts`（声明与 execute 同文件），
 *   外部拉回的（MCP）与业务扩展的（检索等）由各自模块在运行期调 register() 登记。
 *
 * 为什么 register 是 public：
 *   T8 的 MCP 客户端会把外部进程暴露的能力登记进来；T9 的检索工具也走这里。
 *   注册表要对其它模块开放，而不是只有 onModuleInit 这一处入口。
 *
 * 为什么在 onModuleInit 里才 register：
 *   BuiltinToolFactory 需要 ModuleRef（容器句柄），构造期容器还没初始化好，
 *   在 onModuleInit 里把 moduleRef 交给工厂最稳妥。
 */
@Injectable()
export class ToolRegistryService implements OnModuleInit {
  private readonly logger = new Logger(ToolRegistryService.name);

  /** 注册表：name → 定义 */
  private readonly registry = new Map<string, ToolDefinition>();

  constructor(private readonly moduleRef: ModuleRef) {}

  onModuleInit(): void {
    for (const factory of builtinTools) {
      this.register(factory({ moduleRef: this.moduleRef }));
    }

    this.logger.log(
      `已注册 ${this.registry.size} 把工具：${this.listNames().join(', ') || '(无)'}`,
    );
  }

  /**
   * 登记一把工具。重名不覆盖（先注册的优先），只 warn ——
   * 覆盖会让「后来者悄悄替换内置实现」变成难查的坑。
   */
  register(tool: ToolDefinition): void {
    if (!tool || typeof tool.name !== 'string' || tool.name === '') {
      this.logger.warn('忽略一个没有 name 的工具定义');
      return;
    }

    if (this.registry.has(tool.name)) {
      this.logger.warn(
        `工具 "${tool.name}" 已存在，本次注册被忽略（保留先注册的）`,
      );
      return;
    }

    this.registry.set(tool.name, tool);
  }

  /** 按名字取工具；取不到返回 undefined。 */
  get(name: string): ToolDefinition | undefined {
    return this.registry.get(name);
  }

  /** 全部工具定义（含 execute，供编排层调用）。 */
  list(): ToolDefinition[] {
    return [...this.registry.values()];
  }

  /** 只要名字，便于日志与列表接口。 */
  listNames(): string[] {
    return [...this.registry.keys()];
  }

  /**
   * 对外展示用的清单：去掉 execute。
   *
   * 列表接口不该把可执行函数序列化出去（既没用，也容易误用）。
   */
  listForDisplay(): Array<{
    name: string;
    description: string;
    source: string;
    inputSchema: Record<string, unknown>;
  }> {
    return this.list().map((tool) => ({
      name: tool.name,
      description: tool.description,
      source: tool.source ?? 'unknown',
      inputSchema: tool.inputSchema,
    }));
  }
}
