import type {
  LlmAssistantMessage,
  LlmChatOptions,
  LlmMessage,
  LlmProvider,
  LlmToolCall,
} from '../llm.interface';

/**
 * 通用兼容协议的 provider。
 *
 * 只依赖「兼容 /chat/completions 的服务」这一条约定：
 *   POST {baseURL}/chat/completions
 *   body: { model, messages, stream }
 * 所以不是给某一家写的适配器 —— 换服务只换配置里的 baseURL / model / apiKey。
 *
 * 两种返回形态：
 *   chat()       —— 非流式，拿完整文本
 *   streamChat() —— 流式（SSE），逐段吐 delta
 * 两者走同一个地址，区别只在 body.stream 与响应解析方式。
 */
export interface OpenAiCompatibleConfig {
  /** 服务根地址，不带 /chat/completions。 */
  baseURL: string;
  /** 具体模型名。 */
  model: string;
  /** 密钥；由调用方从合并后的配置里直接取出后传入。 */
  apiKey: string;
  /** 需要额外头时用（例如某些兼容服务要求自定义标识）。 */
  headers?: Record<string, string>;
}

/** 服务返回的单个流式分片（只取本层要用的字段）。 */
interface StreamChunkPayload {
  choices?: Array<{
    delta?: { content?: string };
    finish_reason?: string | null;
  }>;
}

/** 上游返回的 tool_calls 元素（原始形态，字段名与协议一致）。 */
interface WireToolCall {
  id?: string;
  type?: string;
  function?: { name?: string; arguments?: string };
}

/** 服务返回的完整响应（只取本层要用的字段）。 */
interface ChatCompletionPayload {
  choices?: Array<{
    message?: {
      content?: string | null;
      tool_calls?: WireToolCall[];
    };
    finish_reason?: string | null;
  }>;
}

export class OpenAiCompatibleProvider implements LlmProvider {
  readonly name = 'openai-compatible';

  constructor(private readonly config: OpenAiCompatibleConfig) {}

  /** 非流式：一次拿完整文本。 */
  async chat(
    messages: LlmMessage[],
    options?: LlmChatOptions,
  ): Promise<string> {
    const response = await this.request(messages, options, false);

    const payload = (await response.json()) as ChatCompletionPayload;
    const content = payload.choices?.[0]?.message?.content;

    if (typeof content !== 'string') {
      throw new Error(
        `模型返回里没有 choices[0].message.content：${this.describe(payload)}`,
      );
    }

    return content;
  }

  /**
   * 非流式 + 工具调用：返回原始 assistant 消息。
   *
   * 与 chat() 的区别只在「要不要 tool_calls」：
   *   走同一个地址、同一个 body，多了 tools 声明，解析时多看一个字段。
   */
  async chatRaw(
    messages: LlmMessage[],
    options?: LlmChatOptions,
  ): Promise<LlmAssistantMessage> {
    const response = await this.request(messages, options, false);

    const payload = (await response.json()) as ChatCompletionPayload;
    const message = payload.choices?.[0]?.message;

    if (!message) {
      throw new Error(`模型返回里没有 choices[0].message：${this.describe(payload)}`);
    }

    const toolCalls: LlmToolCall[] = (message.tool_calls ?? [])
      .filter((call) => typeof call.function?.name === 'string')
      .map((call, index) => ({
        // 少数兼容服务不给 id；用序号补齐，保证回填 role=tool 时能配对
        id: call.id ?? `call_${index}`,
        name: call.function?.name as string,
        arguments: call.function?.arguments ?? '{}',
      }));

    return { content: message.content ?? '', toolCalls };
  }

  /**
   * 流式：按 SSE 逐段吐出 delta 文本。
   *
   * 只解析 `data: {...}` 行与结束标记 `[DONE]`；
   * 其它行（注释、心跳）忽略，保证不与传输层细节耦合。
   */
  async *streamChat(
    messages: LlmMessage[],
    options?: LlmChatOptions,
  ): AsyncIterable<string> {
    const response = await this.request(messages, options, true);

    if (!response.body) {
      throw new Error('流式响应没有可读的 body');
    }

    const decoder = new TextDecoder();
    let buffer = '';

    for await (const chunk of response.body as unknown as AsyncIterable<
      Uint8Array
    >) {
      buffer += decoder.decode(chunk, { stream: true });

      // SSE 以空行分隔事件；只处理完整事件，残片留到下一轮
      let boundary = buffer.indexOf('\n\n');
      while (boundary >= 0) {
        const rawEvent = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);

        const delta = this.parseEvent(rawEvent);
        if (delta !== null) {
          yield delta;
        }

        boundary = buffer.indexOf('\n\n');
      }
    }
  }

  // ── 内部 ──────────────────────────────────────────────────────────────

  private async request(
    messages: LlmMessage[],
    options: LlmChatOptions | undefined,
    stream: boolean,
  ): Promise<Response> {
    const url = `${this.config.baseURL.replace(/\/+$/, '')}/chat/completions`;

    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.config.apiKey}`,
        ...(this.config.headers ?? {}),
      },
      body: JSON.stringify({
        /**
         * ⚠️ 一律用 this.config.model，**不要**用 options.model。
         *
         * 两者含义不同：
         *   options.model   是「用配置里的哪个 key」——由 load-llm-config 用来挑 models[名字]
         *   config.model    是「发给上游的具体模型名」——来自该条配置的 model 字段
         * 曾经写成 `options.model ?? config.model`，结果请求里传的是配置键
         * （例如 deepseek），上游直接报「不支持这个模型名」，而正确的值应该是
         * 配置里的 deepseek-v4-flash 之类。选型与上游模型名必须分开。
         */
        model: this.config.model,
        messages: messages.map((message) => this.toWireMessage(message)),
        stream,
        // 有工具声明才带 tools 字段：不带时上游行为与以前完全一致
        ...(options?.tools && options.tools.length > 0
          ? { tools: options.tools, tool_choice: 'auto' }
          : {}),
      }),
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      // 不回显密钥，只带状态码与一小段响应体，便于排错
      throw new Error(
        `模型服务返回 ${response.status}：${detail.slice(0, 300) || '(空响应体)'}`,
      );
    }

    return response;
  }

  /** 解析一条 SSE 事件，返回增量文本；非增量事件返回 null。 */
  private parseEvent(rawEvent: string): string | null {
    for (const line of rawEvent.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) {
        continue;
      }

      const data = trimmed.slice('data:'.length).trim();
      if (data === '[DONE]') {
        return null;
      }

      try {
        const payload = JSON.parse(data) as StreamChunkPayload;
        const content = payload.choices?.[0]?.delta?.content;
        if (typeof content === 'string' && content.length > 0) {
          return content;
        }
      } catch {
        // 分片可能是半截 JSON，跳过即可；不影响后续事件
      }
    }

    return null;
  }

  /**
   * LlmMessage → 上游协议的消息形态。
   *
   * 两处必须转换，否则多轮工具调用不成立：
   *   · assistant 带 toolCalls → 写成 tool_calls（id / type / function 三段）
   *   · role=tool → 带上 tool_call_id，与上面某个 id 配对
   * 空字段一律不写，避免给不需要它们的服务塞 null。
   */
  private toWireMessage(message: LlmMessage): Record<string, unknown> {
    const wire: Record<string, unknown> = {
      role: message.role,
      content: message.content,
    };

    if (message.toolCalls && message.toolCalls.length > 0) {
      wire['tool_calls'] = message.toolCalls.map((call) => ({
        id: call.id,
        type: 'function',
        function: { name: call.name, arguments: call.arguments },
      }));
    }

    if (message.toolCallId) {
      wire['tool_call_id'] = message.toolCallId;
    }

    return wire;
  }

  /** 出错时给出可读的响应摘要。 */
  private describe(payload: unknown): string {
    try {
      return JSON.stringify(payload).slice(0, 300);
    } catch {
      return '(无法序列化的响应)';
    }
  }
}
