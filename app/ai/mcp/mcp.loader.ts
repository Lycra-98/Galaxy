import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '../../config/config.service';
import { McpClient } from './mcp.client';
import { loadMcpConfig } from './internal/load-mcp-config';
import type { ToolDefinition } from '../tool/tool.interface';
import type { McpServerConfig, McpToolDescriptor } from './mcp.types';

/** 一个 server 的装载结果摘要（只用于启动日志）。 */
export interface McpServerSummary {
  name: string;
  transport: 'stdio' | 'http';
  tools: string[];
}

/**
 * McpLoader —— 把配置里的 MCP server 变成一堆 ToolDefinition。
 *
 * 流程（每个 server 独立，一个坏了不影响其它）：
 *   new McpClient → connect（建连 + 握手）→ tools/list → 适配成 ToolDefinition
 *
 * 适配出来的一律 `source: 'mcp'`，**不允许默认成 builtin** ——
 * 否则「这个工具是本地的还是外部拉来的」在 Trace / 列表里就分不清了。
 */
@Injectable()
export class McpLoader {
  private readonly logger = new Logger(McpLoader.name);

  private clients: McpClient[] = [];

  private tools: ToolDefinition[] = [];

  private summaries: McpServerSummary[] = [];

  constructor(private readonly configService: ConfigService) {}

  /** 已装载的客户端（关闭时用）。 */
  getClients(): McpClient[] {
    return [...this.clients];
  }

  /** 已装载的工具（registry 从这里取）。 */
  getTools(): ToolDefinition[] {
    return [...this.tools];
  }

  /** 每个 server 装载了什么，供启动日志。 */
  getSummaries(): McpServerSummary[] {
    return [...this.summaries];
  }

  /**
   * 装载全部 MCP server。
   *
   * 返回适配好的工具列表（空数组表示没配 / 未启用 / 全部失败）。
   */
  async load(): Promise<ToolDefinition[]> {
    const { enabled, servers } = loadMcpConfig(this.configService);

    this.tools = [];
    this.summaries = [];

    if (!enabled || servers.length === 0) {
      return [];
    }

    for (const server of servers) {
      await this.loadServer(server);
    }

    return this.getTools();
  }

  /** 关闭所有连接（stdio 杀子进程，HTTP 只断开本地）。 */
  async closeAll(): Promise<void> {
    const clients = this.clients;
    this.clients = [];

    for (const client of clients) {
      try {
        await client.close();
      } catch (error) {
        this.logger.warn(
          `关闭 server "${client.name}" 失败：${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
  }

  // ── 内部 ──────────────────────────────────────────────────────────────

  private async loadServer(server: McpServerConfig): Promise<void> {
    const client = new McpClient(server);

    try {
      await client.connect();
      const descriptors = await client.listTools();

      if (descriptors.length === 0) {
        this.logger.warn(`server "${server.name}" 没有暴露任何工具`);
      }

      for (const descriptor of descriptors) {
        this.tools.push(this.toToolDefinition(client, descriptor));
      }

      this.clients.push(client);
      this.summaries.push({
        name: server.name,
        transport: client.transportKind,
        tools: descriptors.map((item) => item.name),
      });
    } catch (error) {
      // 单个 server 起不来不该拖死整个应用：关掉半开的连接，继续下一个
      this.logger.warn(
        `server "${server.name}" 装载失败，已跳过：${
          error instanceof Error ? error.message : String(error)
        }`,
      );

      await client.close().catch(() => undefined);
    }
  }

  /** MCP 工具 → 框架的 ToolDefinition（声明来自 server，execute 转发 callTool）。 */
  private toToolDefinition(
    client: McpClient,
    descriptor: McpToolDescriptor,
  ): ToolDefinition {
    return {
      name: descriptor.name,
      description: descriptor.description ?? '',
      // 不同 server 的字段名不一致：inputSchema / input_schema 都收
      inputSchema:
        descriptor.inputSchema ??
        descriptor.input_schema ?? {
          type: 'object',
          properties: {},
        },
      // 必填：MCP 拉回来的工具一律标 mcp，不能默认 builtin
      source: 'mcp',
      execute: async (input: unknown): Promise<unknown> =>
        client.callTool(descriptor.name, input),
    };
  }
}
