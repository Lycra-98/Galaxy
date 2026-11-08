import { Module } from '@nestjs/common';
import { AiController } from './ai.controller';
import { LlmModule } from './llm/llm.module';
import { EmbeddingModule } from './embedding/embedding.module';
import { StoreModule } from './store/store.module';
import { SkillModule } from './skill/skill.module';
import { ToolModule } from './tool/tool.module';
import { McpModule } from './mcp/mcp.module';
import { AgentModule } from './agent/agent.module';
import { RuntimeModule } from './runtime/runtime.module';
import { LcLgRuntimeModule } from './lc-lg-runtime/lc-lg-runtime.module';
import { RagModule } from './rag/rag.module';
import { MemoryModule } from './memory/memory.module';
import { GuardrailModule } from './guardrail/guardrail.module';
import { TraceModule } from './trace/trace.module';
import { EvalModule } from './eval/eval.module';

/**
 * AiModule —— 装配 Agent Runtime 的分层。
 *
 * 顺序与 plan.md 的「分层」表一致；由 ElpisModule 静态装载，
 * 排在 ViewModule 之后、业务模块扫描之前，兜底模块之前。
 *
 * 本节只装配空壳：各层均无可执行逻辑。
 */
@Module({
  imports: [
    LlmModule,
    EmbeddingModule,
    StoreModule,
    SkillModule,
    ToolModule,
    McpModule,
    AgentModule,
    RuntimeModule,
    LcLgRuntimeModule,
    RagModule,
    MemoryModule,
    GuardrailModule,
    TraceModule,
    EvalModule,
  ],
  controllers: [AiController],
})
export class AiModule {}
