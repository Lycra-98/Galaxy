import {
  Body,
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Param,
  Post,
  Res,
} from '@nestjs/common';
import { BaseController } from '../common/base/base.controller';
import { ToolRegistryService } from './tool/tool-registry.service';
import { AgentScannerService } from './agent/agent-scanner.service';
import { LangGraphOrchestratorService } from './runtime/langgraph/langgraph-orchestrator.service';
import { TraceService } from './trace/trace.service';
import { THREAD_ID_PATTERN } from './store/store.interface';
import type { RunEvent } from './contracts';

/** Agent 运行请求体。 */
interface AgentRunBody {
  agent?: unknown;
  input?: unknown;
  /** 接着哪条线程聊；不传则服务端新建，并在响应里带回。 */
  threadId?: unknown;
}

/** 只用到这三个方法，给最小接口，避免为此引 express 类型。 */
interface SseResponse {
  setHeader(name: string, value: string): void;
  write(chunk: string): void;
  end(): void;
}

/** 一条 SSE 事件的序列化：统一 `data: <json>\n\n` 形式。 */
function sse(payload: unknown): string {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

/**
 * AI 入口控制器 —— 只剩运行时相关的六条路由：
 *
 *   GET  tool/list · agent/list · agent/graph · trace/:runId
 *   POST agent/run · agent/run/stream
 *
 * 模型直连（chat / chat/stream）、单点技能调用（skill/:name/invoke）、
 * 知识库入库（rag/ingest）已经从框架公开面移除：
 *   宿主需要这些能力时，用 app/nest-public.ts 导出的模块/服务自行装配。
 *
 * 鉴权：/api/ai/* 走现有的登录 + 验签链路，**不进白名单**（spec 的稳定面）。
 * 失败约定沿用框架：HTTP 200 + 业务码，不靠状态码表达失败。
 */
@Controller('api/ai')
export class AiController extends BaseController {
  constructor(
    private readonly toolRegistry: ToolRegistryService,
    private readonly agentScanner: AgentScannerService,
    private readonly orchestrator: LangGraphOrchestratorService,
    private readonly traceService: TraceService,
  ) {
    super();
  }

  /**
   * 工具注册表。
   *
   * 只回「模型/人需要看的那部分」：name / description / source / inputSchema，
   * **不含 execute**（函数没法序列化，也不该出现在接口响应里）。
   */
  @Get('tool/list')
  listTools() {
    const tools = this.toolRegistry.listForDisplay();

    return this.success({ total: tools.length, tools });
  }

  /** Agent 声明清单（不回提示词正文，只回长度与来源）。 */
  @Get('agent/list')
  listAgents() {
    const agents = this.agentScanner.listForDisplay();

    return this.success({ total: agents.length, agents });
  }

  /**
   * 编排图结构。
   *
   * 只回 nodes / edges，不回任何运行期状态 —— 与 Trace 里的 step.node 对得上。
   */
  @Get('agent/graph')
  agentGraph() {
    return this.success(this.orchestrator.graphSpec());
  }

  /**
   * 跑一次 Agent。
   *
   * 入参 { agent, input, threadId? }；出参固定为 { runId, output, steps, threadId }，
   * 其中 runId / output / steps **字段名不许改**。
   */
  @Post('agent/run')
  async agentRun(@Body() body: AgentRunBody) {
    const { agent, input, threadId } = this.normalizeRunBody(body);

    try {
      const result = await this.orchestrator.run(agent, input, { threadId });

      return this.success({
        runId: result.runId,
        output: result.output,
        steps: result.steps,
        threadId: result.threadId,
      });
    } catch (error) {
      return this.fail(this.describeError(error), 50000);
    }
  }

  /**
   * 流式跑一次 Agent（SSE）。
   *
   * 事件：
   *   data: {"type":"step","step":{…}}     每完成一步推一次
   *   data: {"type":"delta","content":"…"} 最终回答的文本
   *   data: {"success":true,"data":{runId,output,steps,threadId}}  done，与非流式响应**同构**
   *
   * 为什么先校验 Agent 再写响应头：
   *   Agent 名写错属于「请求问题」，应该在流开始前就返回普通 JSON 错误。
   */
  @Post('agent/run/stream')
  async agentRunStream(@Body() body: AgentRunBody, @Res() res: SseResponse) {
    const { agent, input, threadId } = this.normalizeRunBody(body);

    if (!this.agentScanner.get(agent)) {
      const available = this.agentScanner.names();
      const envelope = this.fail(
        `Agent 不存在: ${agent}。已注册：${available.length ? available.join(', ') : '(无)'}`,
        40401,
      );

      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.write(JSON.stringify(envelope));
      res.end();
      return undefined;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');

    const onEvent = (event: RunEvent): void => {
      if (event.type === 'done') {
        // done 与非流式端点返回的信封完全同构
        res.write(sse(this.success(event.result)));
        return;
      }

      if (event.type === 'step') {
        res.write(sse({ type: 'step', step: event.step }));
        return;
      }

      if (event.type === 'delta') {
        res.write(sse({ type: 'delta', content: event.content }));
        return;
      }

      res.write(sse({ success: false, message: event.message, code: 50000 }));
    };

    try {
      await this.orchestrator.runStream(agent, input, { onEvent, threadId });
    } catch (error) {
      // 头已发出，错误只能当成事件送出去
      res.write(
        sse({ success: false, message: this.describeError(error), code: 50000 }),
      );
    }

    res.end();
    return undefined;
  }

  /**
   * 按 runId 取一次运行的 trace。
   *
   * 不存在返回 40401 —— 与「技能/资源不存在」同一族业务码，HTTP 仍 200。
   */
  @Get('trace/:runId')
  async getTrace(@Param('runId') runId: string) {
    const record = await this.traceService.load(runId);

    if (!record) {
      throw new HttpException(
        this.fail(`trace 不存在: ${runId}`, 40401),
        HttpStatus.OK,
      );
    }

    return this.success(record);
  }

  // ── 内部 ──────────────────────────────────────────────────────────────

  /**
   * 校验 agent/run 的入参，不合格抛 442。
   *
   * threadId 可省略；给了就必须是合法 id（会被拼进存储路径），
   * 这样非法值在入口就返回可读的 442，而不是落盘时才报 50000。
   */
  private normalizeRunBody(body: AgentRunBody): {
    agent: string;
    input: string;
    threadId?: string;
  } {
    const agent = body?.agent;
    const input = body?.input;

    if (typeof agent !== 'string' || agent.trim() === '') {
      throw new HttpException(
        this.fail('请求参数异常：需要 agent（Agent 名字符串）', 442),
        HttpStatus.OK,
      );
    }

    if (typeof input !== 'string' || input.trim() === '') {
      throw new HttpException(
        this.fail('请求参数异常：需要 input（非空字符串）', 442),
        HttpStatus.OK,
      );
    }

    let threadId: string | undefined;

    if (body?.threadId !== undefined && body?.threadId !== null) {
      if (typeof body.threadId !== 'string') {
        throw new HttpException(
          this.fail('请求参数异常：threadId 必须是字符串', 442),
          HttpStatus.OK,
        );
      }

      const value = body.threadId.trim();

      if (value !== '') {
        if (!THREAD_ID_PATTERN.test(value)) {
          throw new HttpException(
            this.fail(
              '请求参数异常：threadId 格式不合法（只允许字母、数字、点、下划线、短横线，且不以符号开头，最长 64）',
              442,
            ),
            HttpStatus.OK,
          );
        }

        threadId = value;
      }
    }

    return { agent: agent.trim(), input, threadId };
  }

  /** 把内部错误转成一句能照着做的提示（不外泄密钥与堆栈）。 */
  private describeError(error: unknown): string {
    if (error instanceof Error) {
      return error.message;
    }
    return String(error);
  }
}
