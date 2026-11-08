import { Module } from '@nestjs/common';
import { LlmModule } from '../llm/llm.module';
import { SkillModule } from '../skill/skill.module';
import { ToolModule } from '../tool/tool.module';
import { AgentModule } from '../agent/agent.module';
import { TraceModule } from '../trace/trace.module';
import { MemoryModule } from '../memory/memory.module';
import { GuardrailModule } from '../guardrail/guardrail.module';
import { PlannerService } from './planner.service';
import { ExecutorService } from './executor.service';
import { OrchestratorService } from './orchestrator.service';

/**
 * RuntimeModule —— 编排三件套。
 *
 * 依赖全部来自已有模块的导出，运行时自己**不 New 任何东西**：
 *   LlmGateway          → LlmModule
 *   SkillScannerService → SkillModule
 *   ToolRegistryService → ToolModule
 *   AgentScannerService → AgentModule
 *   TraceService        → TraceModule
 *   ThreadService / CheckpointService → MemoryModule
 *   GuardrailService    → GuardrailModule
 *
 * 对外只导出 OrchestratorService：plan / execute 是实现细节，
 * 让外部直接调它们等于绕过编排循环，不是本模块的用法。
 */
@Module({
  imports: [
    LlmModule,
    SkillModule,
    ToolModule,
    AgentModule,
    TraceModule,
    MemoryModule,
    GuardrailModule,
  ],
  providers: [PlannerService, ExecutorService, OrchestratorService],
  exports: [OrchestratorService],
})
export class RuntimeModule {}
