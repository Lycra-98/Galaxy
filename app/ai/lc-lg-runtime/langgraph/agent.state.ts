import { Annotation } from '@langchain/langgraph';
import type { LlmMessage } from '../../llm/llm.interface';
import type { ExecuteOutcome } from '../../runtime/executor.service';
import type { PlanResult, Step } from '../../runtime/runtime.types';

/** LangGraph 的三个业务节点。step 上的 node 字段只允许这三个值。 */
export type AgentNode = 'plan' | 'execute' | 'observe';

/**
 * 带观测字段的 step。
 *
 * 为什么不直接改 runtime.types.ts 的 Step：
 *   runtime/ 五件套是 T5 的对照教材，正文一个字符都不动；
 *   LangGraph 的附加观测（node / planner）放在这一层扩展，
 *   对前端是向后兼容的（多两个可选字段，原有 name/type 语义不变）。
 */
export interface GraphStep extends Step {
  node?: AgentNode;
  planner?: string;
}

/**
 * 图状态。
 *
 * messages 是完整的对话（system 已在进入图之前拼好），每个节点返回
 * 新数组整体替换 —— 图不做消息裁剪，窗口由 ThreadService 在入口决定。
 *
 * iteration 是本图的**业务轮次**计数：plan 节点进入时 +1。
 * 刹车用它，而不是 LangGraph 的 recursionLimit：后者数的是节点访问次数
 * （plan / execute / observe 各算一次），语义与「调了几轮模型」不同。
 */
export const AgentStateAnnotation = Annotation.Root({
  messages: Annotation<LlmMessage[]>({
    reducer: (_current, next) => next,
    default: () => [],
  }),
  iteration: Annotation<number>({
    reducer: (_current, next) => next,
    default: () => 0,
  }),
  /**
   * 当前决策。
   *
   * 不能叫 plan：LangGraph 不允许 state 字段名与节点名重名
   * （plan 节点 + plan 通道会直接抛「already being used as a state attribute」）。
   */
  decision: Annotation<PlanResult | null>({
    reducer: (_current, next) => next,
    default: () => null,
  }),
  outcome: Annotation<ExecuteOutcome | null>({
    reducer: (_current, next) => next,
    default: () => null,
  }),
});

export type AgentGraphState = typeof AgentStateAnnotation.State;
