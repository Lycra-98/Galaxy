import { Module } from '@nestjs/common';
import { SkillModule } from '../skill/skill.module';
import { ToolModule } from '../tool/tool.module';
import { AgentModule } from '../agent/agent.module';
import { TraceModule } from '../trace/trace.module';
import { MemoryModule } from '../memory/memory.module';
import { GuardrailModule } from '../guardrail/guardrail.module';
import { ExecutorService } from '../runtime/executor.service';
import { LangChainPlannerService } from './langchain/langchain-planner.service';
import { LangGraphOrchestratorService } from './langgraph/langgraph-orchestrator.service';

/**
 * LcLgRuntimeModule —— HTTP 生产路径的编排装配。
 *
 * 与 RuntimeModule 的关系：
 *   RuntimeModule   T5 教材：手写 while + 自研 Planner，只导出 OrchestratorService
 *   本模块          生产：LangChain Planner + LangGraph 图，只导出 LangGraphOrchestratorService
 *
 * 两个模块**同时存在但互不引用**：
 *   · HTTP 控制器只注入本模块的编排器；
 *   · RuntimeModule 保留，方便对照阅读「同一件事手写一遍是什么样」。
 *
 * ExecutorService 在这里再注册一份（与 RuntimeModule 各一份实例）：
 *   它是无状态的服务，重复实例化没有副作用；反过来，如果从 RuntimeModule
 *   import 它，就得把 RuntimeModule 的 exports 打开，等于让教材模块
 *   承担生产依赖，耦合方向不对。施工单也明确：只在本模块注册一份、不 export。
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
  providers: [
    LangChainPlannerService,
    LangGraphOrchestratorService,
    ExecutorService,
  ],
  exports: [LangGraphOrchestratorService],
})
export class LcLgRuntimeModule {}
