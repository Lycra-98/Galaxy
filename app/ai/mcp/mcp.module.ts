import { Module } from '@nestjs/common';
import type { OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ToolModule } from '../tool/tool.module';
import { ToolRegistryService } from '../tool/tool-registry.service';
import { McpLoader } from './mcp.loader';
import { McpRegistryService } from './mcp-registry.service';

/**
 * McpModule —— MCP 的装配与生命周期。
 *
 * 启动：loader.load()（连 server、取工具）→ registry.registerAll（进统一注册表）
 * 关闭：loader.closeAll()（stdio 杀子进程；HTTP 只断本地，不碰远端服务）
 *
 * 为什么必须 imports ToolModule：
 *   ① 拿 ToolRegistryService 才能登记；
 *   ② 让 Nest 先初始化 ToolModule —— 内置工具（service-invoke）的
 *      onModuleInit 先跑完，MCP 工具排在它后面注册，顺序稳定可预期。
 *
 * 注意：本模块不认识任何具体 server，全部来自配置（ai.mcp）。
 */
@Module({
  imports: [ToolModule],
  providers: [McpLoader, McpRegistryService],
  exports: [McpLoader, McpRegistryService],
})
export class McpModule implements OnModuleInit, OnModuleDestroy {
  constructor(
    private readonly loader: McpLoader,
    private readonly registry: McpRegistryService,
    private readonly toolRegistry: ToolRegistryService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.loader.load();
    this.registry.registerAll(this.toolRegistry);
  }

  async onModuleDestroy(): Promise<void> {
    await this.loader.closeAll();
  }
}
