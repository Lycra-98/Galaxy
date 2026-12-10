import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { AgentScannerService } from '../../agent/agent-scanner.service';
import { SkillScannerService } from '../../skill/skill-scanner.service';
import { ToolRegistryService } from '../../tool/tool-registry.service';
import { TraceService } from '../../trace/trace.service';
import { ThreadService } from '../../memory/thread.service';
import { CheckpointService } from '../../memory/checkpoint.service';
import { GuardrailService } from '../../guardrail/guardrail.service';
import { ConfigService } from '../../../config/config.service';
import { ExecutorService } from '../../tool/executor.service';
import type { LlmMessage, RunEvent } from '../../contracts';
import type {
  RunResult,
  StepType,
} from '../../contracts';
import type { ThreadCheckpoint } from '../../store/store.interface';
import { buildStructuredTools } from '../langchain/skill-tool.adapter';
import { LangChainPlannerService } from '../langchain/langchain-planner.service';
import { resolveMaxIterations } from '../internal/load-runtime-config';
import {
  AGENT_GRAPH_EDGES,
  AGENT_GRAPH_NODES,
  buildAgentGraph,
} from './agent.graph';
import type { AgentNode, GraphStep } from './agent.state';

/**
 * 运行时入口选项 —— 与 T5 的 RunOptions 同形。
 *
 * 定义在本文件而不是 contracts：它不是跨层的运行结果，只是本入口的参数；
 * T5 教材删除后没有别的地方需要引用它。
 */
interface RunOptions {
  onEvent?: (event: RunEvent) => void;
  threadId?: string;
}

/**
 * LangGraphOrchestratorService —— HTTP 生产路径的编排器。
 *
 * 生产路径只有这一套：plan / execute / observe 三个节点交给 LangGraph 执行，
 * 每一步都同时写 Trace、写返回数组、推 SSE 事件。
 *
 * 对外契约（run 的三字段 + threadId、SSE 事件名）与历史实现完全一致，
 * 所以 Chat / Trace 前端一行都不用改。
 */
@Injectable()
export class LangGraphOrchestratorService {
  private readonly logger = new Logger(LangGraphOrchestratorService.name);

  constructor(
    private readonly agentScanner: AgentScannerService,
    private readonly skillScanner: SkillScannerService,
    private readonly toolRegistry: ToolRegistryService,
    private readonly planner: LangChainPlannerService,
    private readonly executor: ExecutorService,
    private readonly trace: TraceService,
    private readonly threads: ThreadService,
    private readonly checkpoints: CheckpointService,
    private readonly guardrail: GuardrailService,
    private readonly configService: ConfigService,
  ) {}

  /**
   * 跑一次（非流式）。
   *
   * 签名：(agentName, input, { onEvent?, threadId? })
   */
  async run(
    agentName: string,
    input: string,
    options: RunOptions = {},
  ): Promise<RunResult> {
    const agent = this.agentScanner.get(agentName);

    if (!agent) {
      const available = this.agentScanner.names();
      throw new Error(
        `Agent 不存在: ${agentName}。已注册：${
          available.length ? available.join(', ') : '(无)'
        }`,
      );
    }

    const runId = `run_${randomUUID()}`;
    const threadId = this.threads.ensureThread(options.threadId);
    const emit = options.onEvent ?? (() => undefined);

    // 合并 agent 的 skills / tools，并包成 LangChain StructuredTool
    const { tools, kinds } = buildStructuredTools({
      skillNames: agent.skills,
      toolNames: agent.tools,
      skills: this.skillScanner,
      tools: this.toolRegistry,
      ctx: { runId, threadId },
    });

    const record = this.trace.createRun({
      runId,
      agent: agent.name,
      input,
      threadId,
    });

    const steps: GraphStep[] = [];

    /** 记一步：写 trace、写返回数组、推事件。node 由节点自己带上。 */
    const recordStep = (
      type: StepType,
      payload: Partial<GraphStep> & { node?: AgentNode },
    ): GraphStep => {
      const step = this.trace.addStep(record, {
        type,
        ...payload,
      }) as GraphStep;

      steps.push(step);
      emit({ type: 'step', step });
      return step;
    };

    /**
     * 入口护栏：必须在图（Planner / 模型）之前，也必须在读线程历史之前。
     * 与 T5 同一位置、同一输出文案，只是编排主体换成了图。
     */
    const verdict = this.guardrail.check(input);

    if (!verdict.safe) {
      const output = `请求已被安全护栏拦截${
        verdict.reason ? `：${verdict.reason}` : ''
      }`;

      recordStep('guardrail', {
        name: 'input',
        input,
        output,
        detail: verdict.reason ?? '命中护栏规则',
      });

      await this.trace.finish(record, 'blocked', output);

      const blocked: RunResult = { runId, output, steps, threadId };
      emit({ type: 'delta', content: output });
      emit({ type: 'done', result: blocked });

      return blocked;
    }

    /**
     * 线程接线与 T5 完全同位置：
     *   读检查点 → 按 maxTurns 截断 → system + 历史 + 本次 input
     */
    const saved = await this.checkpoints.load(threadId);
    const history = this.threads.truncate(saved?.messages ?? []);
    const context: ThreadCheckpoint = {
      threadId,
      messages: history,
      updatedAt: saved?.updatedAt ?? Date.now(),
    };
    const messages: LlmMessage[] = [
      { role: 'system', content: agent.prompt ?? '' },
      ...this.threads.buildContextMessages(context),
      { role: 'user', content: input },
    ];

    const maxIterations = resolveMaxIterations(this.configService);

    const graph = buildAgentGraph({
      planner: this.planner,
      executor: this.executor,
      tools,
      kinds,
      maxIterations,
      model: agent.model,
      runId,
      threadId,
      recordStep,
    });

    try {
      const finalState = await graph.invoke({
        messages,
        iteration: 0,
        decision: null,
        outcome: null,
        forcedFinal: false,
      });

      const plan = finalState.decision;

      if (plan?.action === 'final') {
        // 模型自己收的 → done；预算用完被逼收的 → max-iterations
        const forced = finalState.forcedFinal === true;

        recordStep('final', {
          output: plan.response,
          detail: forced ? '超过轮次上限，强制收尾' : undefined,
        });
        await this.trace.finish(
          record,
          forced ? 'max-iterations' : 'done',
          plan.response,
        );

        // 先写历史再返回：客户端拿到结果后立刻追问，历史必须已经在盘上
        await this.persist(threadId, saved, input, plan.response);

        const result: RunResult = {
          runId,
          output: plan.response,
          steps,
          threadId,
        };

        emit({ type: 'delta', content: plan.response });
        emit({ type: 'done', result });
        return result;
      }

      // ── 防御分支：正常情况下图一定以 final 结束 ──
      // （预算用完时 plan 会强制收尾；这里只兜图本身被中断/异常返回的情况）
      const lastMessage = [...finalState.messages]
        .reverse()
        .find((message) => message.role === 'assistant');
      const output =
        lastMessage?.content?.trim() ||
        `已达到最大轮次（${maxIterations}）仍未得到最终回答`;

      recordStep('final', { output, detail: '超过轮次上限，提前收尾' });
      await this.trace.finish(record, 'max-iterations', output);
      await this.persist(threadId, saved, input, output);

      const result: RunResult = { runId, output, steps, threadId };
      emit({ type: 'delta', content: output });
      emit({ type: 'done', result });
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`LangGraph 运行失败 ${runId}: ${message}`);

      await this.trace.finish(record, 'failed', '', message);
      emit({ type: 'error', message });

      throw error;
    }
  }

  /**
   * 流式入口。
   *
   * 事件仍通过 options.onEvent 推送（step / delta / done / error），
   * 参数与 T5 的 run 完全相同。单独留这个方法是为了让控制器
   * 在命名上区分两条端点，而不是复制一套编排逻辑。
   */
  async runStream(
    agentName: string,
    input: string,
    options: RunOptions = {},
  ): Promise<RunResult> {
    return this.run(agentName, input, options);
  }

  /** 图结构（GET /api/ai/agent/graph 的数据源）。 */
  graphSpec(): {
    nodes: readonly string[];
    edges: Array<{ from: string; to: string; condition?: string }>;
  } {
    return { nodes: AGENT_GRAPH_NODES, edges: AGENT_GRAPH_EDGES };
  }

  // ── 内部 ──────────────────────────────────────────────────────────────

  /** 把本轮问答写回线程：appendTurn → truncate → checkpoint.save。 */
  private async persist(
    threadId: string,
    base: ThreadCheckpoint | null,
    input: string,
    output: string,
  ): Promise<void> {
    const checkpoint: ThreadCheckpoint = base ?? {
      threadId,
      messages: [],
      updatedAt: Date.now(),
    };
    const withTurn = this.threads.appendTurn(checkpoint, input, output);
    const messages = this.threads.truncate(withTurn.messages);

    try {
      await this.checkpoints.save({
        threadId,
        messages,
        updatedAt: withTurn.updatedAt,
      });
    } catch (error) {
      this.logger.warn(
        `线程历史写入失败（threadId=${threadId}）：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
}
