import { Annotation } from '@langchain/langgraph';
import type { LlmMessage } from '../../contracts';
import type { ExecuteOutcome } from '../../tool/executor.service';
import type { PlanResult, Step } from '../../contracts';

/** LangGraph 的三个业务节点。step 上的 node 字段只允许这三个值。 */
export type AgentNode = 'plan' | 'execute' | 'observe';

/**
 * 带观测字段的 step。
 *
 * 为什么不直接改 contracts 里的 Step：
 *   contracts 是跨层合同，node / planner 只是本运行时的观测扩展；
 *   放在这一层继承，合同保持稳定，前端也向后兼容
 *   （多两个可选字段，原有 name/type 语义不变）。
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
 * iteration 是本图的**业务轮次**计数：普通 plan 进入时 +1。
 * 刹车用它，而不是 LangGraph 的 recursionLimit：后者数的是节点访问次数
 * （plan / execute / observe 各算一次），语义与「调了几轮模型」不同。
 *
 * 预算用完后还会再进一次 plan，但那是「收尾调用」：不给工具、不增
 * iteration，只让模型把已有观察总结成答案（forcedFinal=true）。
 * 所以 maxIterations 的口径是「最多 N 次带工具调用，外加 1 次收尾」。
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
  /**
   * 本轮 plan 是不是「预算用完后的收尾调用」。
   *
   * 由 plan 节点设置，orchestrator 用它决定 trace 的终态
   * （done 还是 max-iterations），对外契约不受影响。
   */
  forcedFinal: Annotation<boolean>({
    reducer: (_current, next) => next,
    default: () => false,
  }),
});

export type AgentGraphState = typeof AgentStateAnnotation.State;
