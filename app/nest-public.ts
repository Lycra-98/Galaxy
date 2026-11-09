/**
 * nest-public —— 给宿主的公开面。
 *
 * 只导出「宿主装配时需要碰的东西」：
 *   · contracts 里的全部合同类型（三字段、事件、Provider 接口）
 *   · Agent / Skill 的声明类型（业务仓写声明时用）
 *   · RagModule 与 RetrieverService（宿主自己开灌库端点时注入）
 *
 * 不导出：Trace / Memory / Guardrail 的内部实现、Planner、Orchestrator。
 * 宿主只该依赖合同，不该依赖某一版运行时。
 */
export * from './ai/contracts';

export type { AgentDefinition } from './ai/agent/agent.interface';
export type {
  SkillDefinition,
  SkillContext,
} from './ai/skill/skill.interface';

export { RagModule } from './ai/rag/rag.module';
export { RetrieverService } from './ai/rag/retriever.service';
