import { Module } from '@nestjs/common';
import { AiController } from './ai.controller';
import { StoreModule } from './store/store.module';
import { SkillModule } from './skill/skill.module';
import { ToolModule } from './tool/tool.module';
import { McpModule } from './mcp/mcp.module';
import { AgentModule } from './agent/agent.module';
import { RuntimeModule } from './runtime/runtime.module';
import { RagModule } from './rag/rag.module';
import { MemoryModule } from './memory/memory.module';
import { GuardrailModule } from './guardrail/guardrail.module';
import { TraceModule } from './trace/trace.module';
import { EvalModule } from './eval/eval.module';

/**
 * AiModule —— 装配 Agent Runtime 的分层。
 *
 * 十二层：contracts（纯类型）不参与 DI，其余各层各一个 Module。
 * llm / embedding 两层已拆掉：
 *   · 模型通道由 runtime/internal/load-llm-config.ts 解析
 *   · 向量化由 rag/internal/load-embedding-config.ts 解析
 * 配置形状与 use: 字段一字未改。
 */
@Module({
  imports: [
    StoreModule,
    SkillModule,
    ToolModule,
    McpModule,
    AgentModule,
    RuntimeModule,
    RagModule,
    MemoryModule,
    GuardrailModule,
    TraceModule,
    EvalModule,
  ],
  controllers: [AiController],
})
export class AiModule {}
