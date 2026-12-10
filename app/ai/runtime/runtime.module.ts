import { Module } from '@nestjs/common';
import { SkillModule } from '../skill/skill.module';
import { ToolModule } from '../tool/tool.module';
import { AgentModule } from '../agent/agent.module';
import { TraceModule } from '../trace/trace.module';
import { MemoryModule } from '../memory/memory.module';
import { GuardrailModule } from '../guardrail/guardrail.module';
import { LangChainPlannerService } from './langchain/langchain-planner.service';
import { LangGraphOrchestratorService } from './langgraph/langgraph-orchestrator.service';

/**
 * RuntimeModule —— HTTP 生产路径的编排装配。
 *
 * 生产路径：LangChain Planner + LangGraph 图，只导出 LangGraphOrchestratorService。
 * 编排的每一步都落成 Trace step，字段仍是 runId / output / steps / threadId。
 *
 * ExecutorService 由 ToolModule 提供（从 tool/ 层来，因为它只依赖注册表与技能扫描器），
 * 本模块通过 imports: [ToolModule] 拿到同一份实例，不再重复注册。
 */
@Module({
  imports: [
    SkillModule,
    ToolModule,
    AgentModule,
    TraceModule,
    MemoryModule,
    GuardrailModule,
  ],
  providers: [LangChainPlannerService, LangGraphOrchestratorService],
  exports: [LangGraphOrchestratorService],
})
export class RuntimeModule {}
