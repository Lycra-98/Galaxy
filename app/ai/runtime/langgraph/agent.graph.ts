import { END, START, StateGraph } from '@langchain/langgraph';
import type { StructuredToolInterface } from '@langchain/core/tools';
import type { ExecutorService } from '../../tool/executor.service';
import type { PlanResult, StepType } from '../../contracts';
import type { LangChainPlannerService } from '../langchain/langchain-planner.service';
import type { ToolKinds } from '../langchain/skill-tool.adapter';
import {
  AgentStateAnnotation,
  type AgentGraphState,
  type AgentNode,
  type GraphStep,
} from './agent.state';

/** 图的业务节点（对外 GET agent/graph 用）。 */
export const AGENT_GRAPH_NODES = ['plan', 'execute', 'observe'] as const;

/** 图的边；条件边带 condition 文案，纯展示用。 */
export const AGENT_GRAPH_EDGES: Array<{
  from: string;
  to: string;
  condition?: string;
}> = [
  { from: 'START', to: 'plan' },
  { from: 'plan', to: 'END', condition: 'action === "final"' },
  { from: 'plan', to: 'execute', condition: 'action !== "final"' },
  { from: 'execute', to: 'observe' },
  { from: 'observe', to: 'plan' },
];

/** 收尾调用追加给模型的话：明确禁用工具，要求基于已有观察作答。 */
const FINALIZE_PROMPT =
  '工具调用轮次已用完。不要再调用任何工具，基于以上观察直接给出最终结论；' +
  '如果信息不足，明确说明缺什么，不要编造。';

/** 写进 step.detail / trace 的标记，方便评测统计「被预算逼停」的比例。 */
const FORCED_FINAL_DETAIL = '强制收尾：轮次已用完，工具已禁用';

export interface AgentGraphDeps {
  planner: LangChainPlannerService;
  executor: ExecutorService;
  tools: StructuredToolInterface[];
  kinds: ToolKinds;
  maxIterations: number;
  model?: string;
  runId: string;
  threadId: string;
  recordStep: (
    type: StepType,
    payload: Partial<GraphStep> & { node?: AgentNode },
  ) => GraphStep;
}

/**
 * 构建 LC/LG 编排图。
 *
 *   START → plan ──final──→ END
 *              └─tool/skill─→ execute → observe → plan
 *
 * 到上限时不再直接 END：observe 仍然回 plan，但这一次 plan 是「收尾调用」——
 * 工具列表为空、不增 iteration、强制 action=final。这样用户拿到的是模型
 * 对已有观察的总结，而不是一条空 content 的 tool_call。
 *
 * 每次 run 都新建一张图：节点闭包持有本次的 runId / threadId / 工具表，
 * 图本身不跨请求共享状态 —— 框架仍然无状态。
 */
export function buildAgentGraph(deps: AgentGraphDeps) {
  const planNode = async (state: AgentGraphState) => {
    // 进入 plan 时 iteration 就是「已经用掉的工具轮次」
    const forced = state.iteration >= deps.maxIterations;

    const plan = await deps.planner.plan({
      messages: forced
        ? [...state.messages, { role: 'user', content: FINALIZE_PROMPT }]
        : state.messages,
      // 关键：不给工具，模型就发不出 tool_calls
      tools: forced ? [] : deps.tools,
      kinds: deps.kinds,
      model: deps.model,
    });

    // 自定义 provider 可能无视空工具表，仍然回 tool_calls；这里强制按 final 收
    const decision: PlanResult = forced
      ? {
          action: 'final',
          response:
            plan.response?.trim() ||
            `已达到最大轮次（${deps.maxIterations}），未能形成最终结论`,
          detail: FORCED_FINAL_DETAIL,
        }
      : plan;

    deps.recordStep('plan', {
      node: 'plan',
      planner: 'langchain',
      action: decision.action,
      name: decision.name,
      input: decision.input,
      detail: forced
        ? FORCED_FINAL_DETAIL
        : decision.detail ?? summarize(decision.response),
    });

    return {
      decision,
      forcedFinal: forced,
      // 收尾调用不占工具轮次预算
      iteration: forced ? state.iteration : state.iteration + 1,
      messages: [...state.messages, toAssistantMessage(decision)],
    };
  };

  const executeNode = async (state: AgentGraphState) => {
    const plan = state.decision;

    if (!plan || plan.action === 'final') {
      return {};
    }

    const outcome = await deps.executor.execute({
      action: plan.action,
      name: plan.name ?? '',
      input: plan.input,
      ctx: { runId: deps.runId, threadId: deps.threadId },
    });

    deps.recordStep(plan.action, {
      node: 'execute',
      name: plan.name,
      input: plan.input,
      output: outcome.ok ? outcome.output : undefined,
      source: outcome.source,
      detail: outcome.ok ? undefined : outcome.error,
    });

    return { outcome };
  };

  const observeNode = async (state: AgentGraphState) => {
    const plan = state.decision;
    const outcome = state.outcome;

    if (!plan || plan.action === 'final' || !outcome) {
      return {};
    }

    // 失败也回填：observe 的职责是把执行结果变成模型能读的 observation
    const observation = outcome.ok
      ? JSON.stringify(outcome.output)
      : JSON.stringify({ error: outcome.error });

    deps.recordStep('observe', {
      node: 'observe',
      name: plan.name,
      output: outcome.ok ? outcome.output : { error: outcome.error },
      detail: outcome.ok
        ? '执行成功，结果已回填给模型'
        : '执行失败，错误已回填给模型',
    });

    return {
      messages: [
        ...state.messages,
        {
          role: 'tool' as const,
          content: observation,
          toolCallId: plan.toolCallId ?? `call_${plan.name}`,
        },
      ],
    };
  };

  // 条件边只看业务状态：final 收尾；否则继续执行。
  const afterPlan = (state: AgentGraphState): 'end' | 'execute' =>
    state.decision?.action === 'final' ? 'end' : 'execute';

  // 刹车不在边上，而在 plan 节点里：observe 无条件回 plan，
  // plan 发现预算用完就切「强制收尾」，给出总结后再由 afterPlan 结束。
  return new StateGraph(AgentStateAnnotation)
    .addNode('plan', planNode)
    .addNode('execute', executeNode)
    .addNode('observe', observeNode)
    .addEdge(START, 'plan')
    .addConditionalEdges('plan', afterPlan, {
      end: END,
      execute: 'execute',
    })
    .addEdge('execute', 'observe')
    .addEdge('observe', 'plan')
    .compile();
}

/** PlanResult → assistant 消息（带 tool_calls，保证 role=tool 能配对）。 */
function toAssistantMessage(plan: PlanResult) {
  if (plan.action === 'final' || !plan.name) {
    return { role: 'assistant' as const, content: plan.response };
  }

  return {
    role: 'assistant' as const,
    content: plan.response,
    toolCalls: [
      {
        id: plan.toolCallId ?? `call_${plan.name}`,
        name: plan.name,
        arguments: JSON.stringify(plan.input ?? {}),
      },
    ],
  };
}

/** 模型原话压成一行，塞进 step.detail 便于回看（与 T5 同口径）。 */
function summarize(text: string): string | undefined {
  const trimmed = text.trim();

  if (trimmed === '') {
    return undefined;
  }

  return trimmed.length > 200 ? `${trimmed.slice(0, 200)}…` : trimmed;
}
