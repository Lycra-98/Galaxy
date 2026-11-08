import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { AgentScannerService } from '../agent/agent-scanner.service';
import { SkillScannerService } from '../skill/skill-scanner.service';
import { ToolRegistryService } from '../tool/tool-registry.service';
import { TraceService } from '../trace/trace.service';
import { ThreadService } from '../memory/thread.service';
import { CheckpointService } from '../memory/checkpoint.service';
import { GuardrailService } from '../guardrail/guardrail.service';
import { ExecutorService } from './executor.service';
import { PlannerService, type ToolKinds } from './planner.service';
import { MAX_ITERATIONS } from './runtime.types';
import type { LlmMessage } from '../llm/llm.interface';
import type { PlanResult, RunEvent, RunResult, Step, StepType } from './runtime.types';
import type { ThreadCheckpoint } from '../store/store.interface';

/** run() 的可选参数：事件回调（流式端点用）+ 线程标识（记忆用）。 */
export interface RunOptions {
  onEvent?: (event: RunEvent) => void;
  /** 上一轮返回的 threadId；不传则新建一条线程。 */
  threadId?: string;
}

/**
 * OrchestratorService —— 编排循环。
 *
 * 一轮的形状（与 part1 的 3-react-loop.js 对齐）：
 *
 *   while (轮次 <= MAX_ITERATIONS)
 *     plan       让模型决定下一步（可能带 tool_calls）
 *     push       把模型的 assistant 消息**原样**追加进 messages
 *     execute    按名字执行技能/工具
 *     push       把执行结果作为 role=tool + tool_call_id 追加进 messages
 *     trace      记一条 step（旁路，不影响决策）
 *
 * 为什么必须 push assistant 再 push tool，而不是把结果写成一条新的 user 消息：
 *   上游协议要求 tool 结果紧跟对应 assistant.tool_calls 且带同一个 id。
 *   用 user 冒充"观察结果"在单轮里看着能跑，多轮就会失配，
 *   模型也会误以为那是用户说的话 —— 这是 1.0 的 3-react-loop 已经踩过的坑。
 *
 * T10 起多了一层「线程」：
 *   进来先 ensureThread，再从 MemoryStore 读该线程的检查点，按 maxTurns 截断，
 *   拼在 system 与本次 input 之间；一轮成功收尾后把问答对追加、截断、写回。
 *   框架不缓存任何东西 —— 历史每次都从盘上读，所以重启服务、换进程都不影响。
 *
 * 编排器不认识任何业务：它只知道"有个 Agent 声明、两个注册表、一个网关"。
 */
@Injectable()
export class OrchestratorService {
  private readonly logger = new Logger(OrchestratorService.name);

  constructor(
    private readonly agentScanner: AgentScannerService,
    private readonly skillScanner: SkillScannerService,
    private readonly toolRegistry: ToolRegistryService,
    private readonly planner: PlannerService,
    private readonly executor: ExecutorService,
    private readonly trace: TraceService,
    private readonly threads: ThreadService,
    private readonly checkpoints: CheckpointService,
    private readonly guardrail: GuardrailService,
  ) {}

  /**
   * 跑一次。
   *
   * @param agentName Agent 名字（对应 dist/agents 里的声明）
   * @param input     用户输入
   * @param options   onEvent：每步与最终结果都会推给它（流式端点用）
   *                  threadId：接着哪条线程聊；不传则新建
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

    // 合并 agent 的技能与工具声明 → function calling 的 tools 数组
    const { tools, kinds } = this.buildTools(agent.skills, agent.tools);

    const record = this.trace.createRun({
      runId,
      agent: agent.name,
      input,
      threadId,
    });

    const steps: Step[] = [];

    /** 记一步：同时写 trace、写返回数组、推事件。 */
    const record_step = (type: StepType, payload: Partial<Step>): Step => {
      const step = this.trace.addStep(record, { type, ...payload });
      steps.push(step);
      emit({ type: 'step', step });
      return step;
    };

    /**
     * 入口护栏：必须在 Planner / LlmGateway 之前，也必须在读线程历史之前。
     * 命中就直接收尾 —— 危险输入不进入模型，也不写进线程记忆。
     *
     * 为什么拦在循环外而不是每轮循环里：
     *   循环里的 plan 结果来自模型，入口 input 在整次 run 里不会变；
     *   放在循环外既少一次重复判断，也保证「被拦的 run 一步都没跑」。
     */
    const verdict = this.guardrail.check(input);

    if (!verdict.safe) {
      const output = `请求已被安全护栏拦截${verdict.reason ? `：${verdict.reason}` : ''}`;

      record_step('guardrail', {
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
     * 先读线程检查点，再做窗口截断，最后拼 messages：
     *   system → 历史（user / assistant）→ 本次 input
     *
     * 截断的窗口大小由 ThreadService 从 ai.store.memory.maxTurns 读，
     * 这里**不传数字** —— 数字只允许有一个出处（配置）。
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

    try {
      for (let round = 1; round <= MAX_ITERATIONS; round += 1) {
        const plan = await this.planner.plan({
          messages,
          tools,
          kinds,
          model: agent.model,
        });

        record_step('plan', {
          action: plan.action,
          name: plan.name,
          input: plan.input,
          detail: plan.detail ?? summarize(plan.response),
        });

        // ── 把 assistant 消息原样回填（带 tool_calls 时也带） ──
        messages.push(this.toAssistantMessage(plan));

        if (plan.action === 'final') {
          record_step('final', { output: plan.response });

          await this.trace.finish(record, 'done', plan.response);

          // 先写历史再返回：客户端拿到结果后立刻追问，历史必须已经在盘上
          await this.persist(threadId, saved, input, plan.response);

          const result: RunResult = { runId, output: plan.response, steps, threadId };

          emit({ type: 'delta', content: plan.response });
          emit({ type: 'done', result });

          return result;
        }

        // ── 执行 ──
        const outcome = await this.executor.execute({
          action: plan.action,
          name: plan.name ?? '',
          input: plan.input,
          ctx: { runId, threadId },
        });

        record_step(plan.action, {
          name: plan.name,
          input: plan.input,
          output: outcome.ok ? outcome.output : undefined,
          // source 由 executor 给出（skill / builtin / mcp），供 SSE 与 Trace 区分来源
          source: outcome.source,
          detail: outcome.ok ? undefined : outcome.error,
        });

        // ── 观察结果作为 role=tool 回填（带 tool_call_id） ──
        const observation = outcome.ok
          ? JSON.stringify(outcome.output)
          : JSON.stringify({ error: outcome.error });

        messages.push({
          role: 'tool',
          content: observation,
          toolCallId: plan.toolCallId,
        });

        record_step('observe', {
          name: plan.name,
          output: outcome.ok ? outcome.output : { error: outcome.error },
          detail: outcome.ok ? '执行成功，结果已回填给模型' : '执行失败，错误已回填给模型',
        });
      }

      // ── 超过轮次上限 ──
      const lastMessage = [...messages].reverse().find((m) => m.role === 'assistant');
      const output =
        lastMessage?.content?.trim() ||
        `已达到最大轮次（${MAX_ITERATIONS}）仍未得到最终回答`;

      record_step('final', { output, detail: '超过轮次上限，提前收尾' });
      await this.trace.finish(record, 'max-iterations', output);
      await this.persist(threadId, saved, input, output);

      const result: RunResult = { runId, output, steps, threadId };
      emit({ type: 'delta', content: output });
      emit({ type: 'done', result });

      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(`运行失败 ${runId}: ${message}`);

      await this.trace.finish(record, 'failed', '', message);
      emit({ type: 'error', message });

      throw error;
    }
  }

  // ── 内部 ──────────────────────────────────────────────────────────────

  /**
   * 把本轮问答写回线程：appendTurn → truncate → checkpoint.save。
   *
   * 写失败只 warn：运行已经成功，不能因为记忆盘满了就给用户报错；
   * 但日志要足够显眼，因为「下一轮记不住」正是这里的失败表现。
   */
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

    // 落盘也按同一个窗口截断：盘上的历史不能无限长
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

  /** 把 agent 的 skills / tools 声明合并成 tools 数组，并记住每个名字的类别。 */
  private buildTools(
    skillNames: string[],
    toolNames: string[],
  ): { tools: unknown[]; kinds: ToolKinds } {
    const tools: unknown[] = [];
    const kinds: ToolKinds = new Map();

    // 技能：schema 来自 SkillScannerService（与启动日志里那份一致）
    const skillPayloads = this.skillScanner.toToolsPayload();
    for (const name of skillNames) {
      const payload = skillPayloads.find((item) => item.function.name === name);

      if (!payload) {
        this.logger.warn(`Agent 声明引用了未注册的 skill: ${name}`);
        continue;
      }

      tools.push(payload);
      kinds.set(name, 'skill');
    }

    // 工具：schema 来自 ToolRegistryService
    for (const name of toolNames) {
      const tool = this.toolRegistry.get(name);

      if (!tool) {
        this.logger.warn(`Agent 声明引用了未注册的 tool: ${name}`);
        continue;
      }

      tools.push({
        type: 'function',
        function: {
          name: tool.name,
          description: tool.description,
          parameters: tool.inputSchema,
        },
      });
      kinds.set(name, 'tool');
    }

    return { tools, kinds };
  }

  /** PlanResult → assistant 消息（带 tool_calls 时一并带上）。 */
  private toAssistantMessage(plan: PlanResult): LlmMessage {
    if (plan.action === 'final' || !plan.name) {
      return { role: 'assistant', content: plan.response };
    }

    return {
      role: 'assistant',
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
}

/** 模型原话压成一行，塞进 step.detail 便于回看。 */
function summarize(text: string): string | undefined {
  const trimmed = text.trim();
  if (trimmed === '') {
    return undefined;
  }
  return trimmed.length > 200 ? `${trimmed.slice(0, 200)}…` : trimmed;
}
