import { END, START, StateGraph } from '@langchain/langgraph';
import type { StructuredToolInterface } from '@langchain/core/tools';
import type { ExecutorService } from '../../runtime/executor.service';
import type { PlanResult, StepType } from '../../runtime/runtime.types';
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
  { from: 'observe', to: 'END', condition: 'iteration >= maxIterations' },
  { from: 'observe', to: 'plan', condition: 'iteration < maxIterations' },
];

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
 *              └─tool/skill─→ execute → observe ─┬─还有轮次─→ plan
 *                                                └─到上限───→ END
 *
 * 每次 run 都新建一张图：节点闭包持有本次的 runId / threadId / 工具表，
 * 图本身不跨请求共享状态 —— 框架仍然无状态。
 */
export function buildAgentGraph(deps: AgentGraphDeps) {
  const planNode = async (state: AgentGraphState) => {
    const plan = await deps.planner.plan({
      messages: state.messages,
      tools: deps.tools,
      kinds: deps.kinds,
      model: deps.model,
    });
    const iteration = state.iteration + 1;

    deps.recordStep('plan', {
      node: 'plan',
      planner: 'langchain',
      action: plan.action,
      name: plan.name,
      input: plan.input,
      detail: plan.detail ?? summarize(plan.response),
    });

    return {
      decision: plan,
      iteration,
      messages: [...state.messages, toAssistantMessage(plan)],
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

  // 刹车在 observe 之后：与 T5 的 for 循环同语义 ——
  // 第 maxIterations 轮仍然 plan + execute + observe，然后退出并标记上限。
  const afterObserve = (state: AgentGraphState): 'end' | 'plan' =>
    state.iteration >= deps.maxIterations ? 'end' : 'plan';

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
    .addConditionalEdges('observe', afterObserve, {
      end: END,
      plan: 'plan',
    })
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
