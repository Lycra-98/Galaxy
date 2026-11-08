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
import { LlmGateway } from './llm/llm.gateway';
import type { LlmMessage } from './llm/llm.interface';
import { SkillScannerService } from './skill/skill-scanner.service';
import type { SkillContext } from './skill/skill.interface';
import { ToolRegistryService } from './tool/tool-registry.service';
import { AgentScannerService } from './agent/agent-scanner.service';
import { LangGraphOrchestratorService } from './lc-lg-runtime/langgraph/langgraph-orchestrator.service';
import { TraceService } from './trace/trace.service';
import { RetrieverService } from './rag/retriever.service';
import { resolveRagFixturesPath } from './rag/internal/load-rag-config';
import { ConfigService } from '../config/config.service';
import { THREAD_ID_PATTERN } from './store/store.interface';
import path from 'path';
import type { RunEvent } from './runtime/runtime.types';

/**
 * 请求体。两种写法都收：
 *   message:  "一句话"                        —— 便捷写法，等价于单轮 user 消息
 *   messages: [{ role, content }, ...]        —— 完整写法，多轮 / system / tool
 * model 可选，不传用配置里的 default。
 */
interface ChatBody {
  message?: unknown;
  messages?: unknown;
  model?: string;
}

/** Agent 运行请求体。 */
interface AgentRunBody {
  agent?: unknown;
  input?: unknown;
  /** 接着哪条线程聊；不传则服务端新建，并在响应里带回。 */
  threadId?: unknown;
}

/**
 * 入库请求体。path 可选：不传就用配置里的素材目录
 * （ai.store.vector.fixturesPath → ai.rag.fixtures.path → ./data/rag）。
 */
interface RagIngestBody {
  path?: unknown;
}

/** 只用到这三个方法，给最小接口，避免为此引 express 类型。 */
interface SseResponse {
  setHeader(name: string, value: string): void;
  write(chunk: string): void;
  end(): void;
}

const ALLOWED_ROLES = ['system', 'user', 'assistant', 'tool'] as const;

/** 一条 SSE 事件的序列化：统一 `data: <json>\n\n` 形式。 */
function sse(payload: unknown): string {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

/**
 * AI 入口控制器。
 *
 * 两条端点共用同一份结果结构：
 *   POST /api/ai/chat         非流式，直接返回 JSON
 *   POST /api/ai/chat/stream  流式，SSE 逐段推；最后一个 done 事件与 JSON **同构**
 *
 * 鉴权：/api/ai/* 走现有的登录 + 验签链路，**不进白名单**（spec 的稳定面）。
 *
 * 失败约定沿用框架：HTTP 200 + 业务码，不靠状态码表达失败。
 *   · 参数问题 → 442
 *   · 模型配置问题（缺 ai.llm / 缺 apiKey / 仍是占位值）→ 50000，message 给可执行的提示
 */
@Controller('api/ai')
export class AiController extends BaseController {
  constructor(
    private readonly llmGateway: LlmGateway,
    private readonly skillScanner: SkillScannerService,
    private readonly toolRegistry: ToolRegistryService,
    private readonly agentScanner: AgentScannerService,
    private readonly orchestrator: LangGraphOrchestratorService,
    private readonly traceService: TraceService,
    private readonly retriever: RetrieverService,
    private readonly configService: ConfigService,
  ) {
    super();
  }

  /**
   * 工具注册表。
   *
   * 只回「模型/人需要看的那部分」：name / description / source / inputSchema，
   * **不含 execute**（函数没法序列化，也不该出现在接口响应里）。
   *
   * source 用来区分来源：builtin（框架内置）/ mcp（外部进程）/ 其它（业务扩展）。
   */
  @Get('tool/list')
  listTools() {
    const tools = this.toolRegistry.listForDisplay();

    return this.success({ total: tools.length, tools });
  }

  /**
   * Agent 声明清单。
   *
   * 同样不回提示词正文（可能很长），只回长度与来源 —— 想看内容直接读文件。
   * skills / tools 是名字数组，与两个注册表里的 name 对得上。
   */
  @Get('agent/list')
  listAgents() {
    const agents = this.agentScanner.listForDisplay();

    return this.success({ total: agents.length, agents });
  }

  /**
   * 编排图结构。
   *
   * 只回 nodes / edges，不回任何运行期状态：
   *   nodes  plan / execute / observe
   *   edges  START→plan、plan→execute|END、execute→observe、observe→plan|END
   *
   * 这是「教学可见性」的一部分：学生能在 Trace 里看到 step.node，
   * 也能先看一眼图长什么样，两者对得上。
   */
  @Get('agent/graph')
  agentGraph() {
    return this.success(this.orchestrator.graphSpec());
  }

  /**
   * 直接调用一个已注册的技能。
   *
   * 为什么单独留这个端点：
   *   编排（Agent.run）还没做之前，要先能**单独验证一个技能**能不能跑、
   *   参数形状对不对、返回是不是预期的数据。它也是 T4/T5 的调试入口。
   *
   * 入参：请求体整体作为技能的 input（不包一层 { input: ... }）。
   * 出参：技能的 execute 返回值，放在统一的 data 里。
   *
   * 不存在的技能返回业务码 **40401**（HTTP 仍是 200）：
   *   路由是通的、逻辑上"资源不存在"，与其它 40401（商品/人员不存在）同一语义；
   *   用 404 会打破「HTTP 一律 200 + 业务码」的约定。
   */
  @Post('skill/:name/invoke')
  async invokeSkill(@Param('name') name: string, @Body() input: unknown) {
    const skill = this.skillScanner.get(name);

    if (!skill) {
      const available = this.skillScanner.names();
      throw new HttpException(
        this.fail(
          `skill 不存在: ${name}。已注册：${
            available.length ? available.join(', ') : '(无)'
          }`,
          40401,
        ),
        HttpStatus.OK,
      );
    }

    /**
     * ctx 目前只放得下运行期上下文（runId / threadId）。
     * 单点调用没有"一次运行"的概念，所以给空对象；
     * T5 接入编排后由运行时填 runId，技能实现无需改动。
     */
    const ctx: SkillContext = {};

    const output = await skill.execute(input ?? {}, ctx);

    return this.success(output);
  }

  /** 非流式对话。 */
  @Post('chat')
  async chat(@Body() body: ChatBody) {
    const messages = this.normalizeMessages(body);

    try {
      const output = await this.llmGateway.chat(messages, {
        model: body?.model,
      });

      return this.success({ output });
    } catch (error) {
      return this.fail(this.describeError(error), 50000);
    }
  }

  /**
   * 流式对话（SSE）。
   *
   * 事件序列：
   *   data: {"delta":"..."}                        —— 增量文本，可能多条
   *   data: {"success":true,"data":{"output":"…"}}  —— done，与非流式响应**完全一致**
   *
   * 为什么 done 用信封本身、不加 type 字段：
   *   前端可以把「非流式响应」与「流式的最后一个事件」当同一个对象处理，
   *   不必为两条路径各写一套解析。
   */
  @Post('chat/stream')
  async chatStream(@Body() body: ChatBody, @Res() res: SseResponse) {
    const messages = this.normalizeMessages(body);

    /**
     * 先取第一段，再写响应头。
     *
     * 目的：配置缺失 / 密钥占位 / 服务不可达这类错误发生在**流开始之前**。
     * 此时还没写过任何字节，可以让全局过滤器返回正常的 JSON 错误；
     * 一旦先写头再抛错，客户端只会看到断掉的事件流，错误信息全丢。
     */
    const iterator = this.llmGateway
      .chatStream(messages, { model: body?.model })
      [Symbol.asyncIterator]();

    let first: IteratorResult<string>;
    try {
      first = await iterator.next();
    } catch (error) {
      /**
       * ⚠️ 这里不能 `return this.fail(...)`：
       *   本方法用了 `@Res()`（非 passthrough），Nest 不会把返回值写进响应，
       *   直接 return 会让客户端收到一个空响应。
       *   所以手动按「HTTP 200 + 业务码」写完 JSON 再结束 ——
       *   与非流式端点、以及全局过滤器的输出保持同一形状。
       */
      const envelope = this.fail(this.describeError(error), 50000);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.write(JSON.stringify(envelope));
      res.end();
      return undefined;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    // 关闭反向代理的缓冲，否则「逐字」会被攒成一坨
    res.setHeader('X-Accel-Buffering', 'no');

    let output = '';

    try {
      if (!first.done) {
        output += first.value;
        res.write(sse({ delta: first.value }));
      }

      for (;;) {
        const next = await iterator.next();
        if (next.done) {
          break;
        }
        output += next.value;
        res.write(sse({ delta: next.value }));
      }

      // done 事件：与非流式端点返回的信封完全同构
      res.write(sse(this.success({ output })));
      res.end();
    } catch (error) {
      // 流已经开始，错误也只能当成一个事件发出去，再正常收尾
      res.write(sse(this.fail(this.describeError(error), 50000)));
      res.end();
    }

    return undefined;
  }

  /**
   * 跑一次 Agent。
   *
   * 入参 { agent, input }；出参固定为 { runId, output, steps }（**字段名不许改**）：
   *   runId  本次运行标识，可用来查 trace
   *   output 最终回答
   *   steps  每一步（plan / skill / tool / observe / final）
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
   *   data: {"success":true,"data":{runId,output,steps}}  done，与非流式响应**同构**
   *
   * 为什么先校验 Agent 再写响应头：
   *   Agent 名写错属于「请求问题」，应该在流开始前就返回普通 JSON 错误；
   *   一旦写过响应头，就只能塞进事件里，客户端处理起来更麻烦。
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
   * 把知识库素材入库（文档 → 切分 → 向量化 → 写向量库）。
   *
   * 入参 path 可选：不传就用配置里的素材目录。
   * 出参 { ingested, chunks }：入库了几个文档、共写了几个片段。
   *
   * 为什么这个端点是 POST 而不是 GET：
   *   它会**写**向量库（upsert），语义上不是幂等查询。
   *   虽然重复入库只会覆盖（id 稳定），仍然按写操作对待。
   */
  @Post('rag/ingest')
  async ragIngest(@Body() body: RagIngestBody) {
    const requested =
      typeof body?.path === 'string' && body.path.trim() !== ''
        ? path.resolve(process.cwd(), body.path.trim())
        : resolveRagFixturesPath(this.configService);

    try {
      const result = await this.retriever.ingestFromDirectory(requested);

      return this.success({
        ingested: result.ingested,
        chunks: result.chunks,
        path: requested,
        skipped: result.skipped,
      });
    } catch (error) {
      return this.fail(this.describeError(error), 50000);
    }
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
   * 把请求体规整成上游要的 messages 数组。
   *
   * 为什么**在这一层**包装，而不是在 provider 里：
   *   provider 说的是上游协议（一定收 messages 数组），
   *   而 `message: "一句话"` 只是给人用的便捷写法。
   *   把便捷写法放进 provider，会让「协议适配」和「入参便利」混在一起，
   *   以后加 system / 多轮 / tool 消息时反而更难拆。
   *   所以收口在控制器边界：进来兼容两种，出去只有一种。
   *
   * 优先级：给了 messages 就用 messages；否则用 message 包成单轮 user 消息。
   * 两个都给时以 messages 为准（它表达能力更强，不会丢信息）。
   *
   * 参数不合规时抛 442（框架统一约定），而不是 400 ——
   * 前端只按业务码分支，改状态码会让它落到 catch 里。
   */
  private normalizeMessages(body: ChatBody): LlmMessage[] {
    const raw = body?.messages;

    // ── 便捷写法：单个字符串 ──
    if (raw === undefined || raw === null) {
      const single = body?.message;

      if (typeof single === 'string' && single.trim() !== '') {
        return [{ role: 'user', content: single }];
      }

      throw new HttpException(
        this.fail(
          '请求参数异常：需要 message（非空字符串）或 messages（非空数组）',
          442,
        ),
        HttpStatus.OK,
      );
    }

    if (!Array.isArray(raw) || raw.length === 0) {
      throw new HttpException(
        this.fail('请求参数异常：messages 必须是非空数组', 442),
        HttpStatus.OK,
      );
    }

    const messages: LlmMessage[] = [];

    for (const item of raw) {
      if (typeof item !== 'object' || item === null) {
        throw new HttpException(
          this.fail('请求参数异常：messages 的每一项必须是对象', 442),
          HttpStatus.OK,
        );
      }

      const { role, content } = item as { role?: unknown; content?: unknown };

      if (
        typeof role !== 'string' ||
        !ALLOWED_ROLES.includes(role as (typeof ALLOWED_ROLES)[number])
      ) {
        throw new HttpException(
          this.fail(
            `请求参数异常：role 只能是 ${ALLOWED_ROLES.join(' / ')}`,
            442,
          ),
          HttpStatus.OK,
        );
      }

      if (typeof content !== 'string') {
        throw new HttpException(
          this.fail('请求参数异常：content 必须是字符串', 442),
          HttpStatus.OK,
        );
      }

      messages.push({ role: role as LlmMessage['role'], content });
    }

    return messages;
  }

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
