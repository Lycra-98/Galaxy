import { Module } from '@nestjs/common';
import { SkillModule } from '../skill/skill.module';
import { RagModule } from '../rag/rag.module';
import { ExecutorService } from './executor.service';
import { ToolRegistryService } from './tool-registry.service';

/**
 * ToolModule —— 工具注册表 + 执行器。
 *
 * 内置工具（现在只有 retrieve）由 ToolRegistryService.onModuleInit 读取
 * builtinTools 数组后登记；retrieve 需要的 RetrieverService 来自 imports 的
 * RagModule，配置从全局 ConfigService 取。
 *
 * ExecutorService 属于 tool 层（只依赖注册表与技能扫描器），在这里注册并导出；
 * RuntimeModule 通过 imports: [ToolModule] 拿到同一份实例。
 */
@Module({
  imports: [SkillModule, RagModule],
  providers: [ToolRegistryService, ExecutorService],
  exports: [ToolRegistryService, ExecutorService],
})
export class ToolModule {}
