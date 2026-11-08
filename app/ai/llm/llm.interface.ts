/**
 * 模型调用契约。
 *
 * 框架只认这个形状：换模型、换厂商都只换配置与实现，不改分层代码。
 * 流式由 options.stream 表达；工具调用走可选的 chatRaw（见下）。
 */

/** 一次工具调用（OpenAI 协议里的 tool_calls 元素，字段已拍平）。 */
export interface LlmToolCall {
  /** 调用 id —— 回填 role=tool 消息时**必须**带上，否则上游会拒。 */
  id: string;
  /** 要调用的工具名。 */
  name: string;
  /** 原始参数串（JSON 文本，可能不合法，由上层解析）。 */
  arguments: string;
}

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  /**
   * assistant 消息里携带的工具调用。
   *
   * 为什么必须能带：多轮工具调用要求把上一轮 assistant 的 tool_calls
   * **原样**放回 messages，与后面的 role=tool 消息按 id 配对；
   * 只发文本会让上游认为「模型说要调工具、但没人调」，协议直接不成立。
   */
  toolCalls?: LlmToolCall[];
  /** role=tool 时回填：这条结果对应哪次调用。 */
  toolCallId?: string;
}

export interface LlmChatOptions {
  /** 具体模型名；不填则用配置里的默认模型。 */
  model?: string;
  /** 本次对话可用的工具声明（OpenAI function calling 的 tools 数组）。 */
  tools?: unknown[];
  /** 是否以流式返回。 */
  stream?: boolean;
}

/** 一次模型回复的原始形态：文本 + 工具调用意图。 */
export interface LlmAssistantMessage {
  content: string;
  toolCalls: LlmToolCall[];
}

export interface LlmProvider {
  /** provider 标识，用于在配置里区分实现。 */
  readonly name: string;

  /** 发起一次对话，返回完整文本。 */
  chat(messages: LlmMessage[], options?: LlmChatOptions): Promise<string>;

  /**
   * 发起一次对话，返回原始 assistant 消息（含 tool_calls）。
   *
   * 为什么是可选方法而不是改 chat 的返回类型：
   *   chat 是绝大多数调用方的用法（只要一句文本）；
   *   需要工具调用的只有编排器，让它们各自挑合适的方法，
   *   也让不实现工具协议的 provider（mock / local）保持简单。
   * 不实现时网关会退化成「只有文本、没有工具调用」。
   */
  chatRaw?(
    messages: LlmMessage[],
    options?: LlmChatOptions,
  ): Promise<LlmAssistantMessage>;
}
