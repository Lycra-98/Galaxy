import { Injectable, Logger } from '@nestjs/common';
import { ToolRegistryService } from '../tool/tool-registry.service';
import { McpLoader } from './mcp.loader';

/**
 * McpRegistryService —— 把 loader 拉回来的工具登记进统一注册表。
 *
 * 为什么要有这一层（而不是让 loader 直接 register）：
 *   装载（连外部进程）与登记（进注册表）是两件事：
 *   loader 只管「连上并拿到声明」，登记口径（source 必须是 mcp、重名怎么办）
 *   收在这里；将来别的外部来源也照这个套路接。
 *
 * 纪律：**只登记 source === 'mcp' 的工具**。
 *   少了这道闸，「把 MCP 工具伪装成内置工具」就能悄悄发生，
 *   列表与 Trace 里再也看不出它来自外部进程。
 */
@Injectable()
export class McpRegistryService {
  private readonly logger = new Logger(McpRegistryService.name);

  constructor(private readonly loader: McpLoader) {}

  /**
   * 把已装载的 MCP 工具登记进 ToolRegistry。
   *
   * @returns 实际登记成功（且 source 合规）的条数
   */
  registerAll(toolRegistry: ToolRegistryService): number {
    const tools = this.loader.getTools();
    let registered = 0;

    for (const tool of tools) {
      if (tool.source !== 'mcp') {
        this.logger.warn(
          `跳过工具 "${tool.name}"：source=${String(
            tool.source,
          )}，只登记 mcp 来源`,
        );
        continue;
      }

      toolRegistry.register(tool);
      registered += 1;
    }

    // 一行日志说清：哪个 server 提供了哪些工具
    for (const summary of this.loader.getSummaries()) {
      this.logger.log(
        `server "${summary.name}"（${summary.transport}）注册 ${
          summary.tools.length
        } 把工具：${summary.tools.join(', ') || '(无)'}`,
      );
    }

    if (registered === 0) {
      this.logger.log('没有登记任何工具（未配置 / 未启用 / 全部装载失败）');
    }

    return registered;
  }
}
