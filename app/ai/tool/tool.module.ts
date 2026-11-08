import { Module } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';
import { ConfigService } from '../../config/config.service';
import { RagModule } from '../rag/rag.module';
import { RetrieverService } from '../rag/retriever.service';
import { resolveRagOptions } from '../rag/internal/load-rag-config';
import { createRetrieveTool } from './builtin/retrieve.tool';
import { ToolRegistryService } from './tool-registry.service';

/**
 * ToolModule —— 工具注册表 + 内置工具的登记处。
 *
 * 两类内置工具，登记方式不同：
 *   service-invoke  由 ToolRegistryService.onModuleInit 按 builtinTools 数组装配
 *                   （它只依赖 ModuleRef，不需要业务能力）
 *   retrieve        在本模块的 onModuleInit 里登记
 *                   （它依赖 RetrieverService 与 ai.rag 配置，只能在这里拿）
 *
 * 顺序是安全的：Nest 先跑 providers 的 onModuleInit（注册表先建好、
 * service-invoke 已登记），再跑模块自身的 onModuleInit（补登记 retrieve）。
 *
 * 本模块仍然不认识「retrieve 怎么检索」—— 它只把 rag 解析出的名字与文案
 * 连同 RetrieverService 一起交给工具工厂。
 */
@Module({
  imports: [RagModule],
  providers: [ToolRegistryService],
  exports: [ToolRegistryService],
})
export class ToolModule implements OnModuleInit {
  constructor(
    private readonly registry: ToolRegistryService,
    private readonly retriever: RetrieverService,
    private readonly configService: ConfigService,
  ) {}

  onModuleInit(): void {
    const options = resolveRagOptions(this.configService);

    this.registry.register(
      createRetrieveTool({
        retriever: this.retriever,
        name: options.tool.name,
        description: options.tool.description,
      }),
    );
  }
}
