import { Injectable } from '@nestjs/common';
import { ConfigService } from '../../config/config.service';
import { resolveLlmProvider } from './internal/load-llm-config';
import type {
  LlmAssistantMessage,
  LlmChatOptions,
  LlmMessage,
} from './llm.interface';

/** 具备流式能力的 provider（接口里只锁了 chat，流式是可选的加成）。 */
interface StreamableProvider {
  streamChat(
    messages: LlmMessage[],
    options?: LlmChatOptions,
  ): AsyncIterable<string>;
}

function isStreamable(provider: unknown): provider is StreamableProvider {
  return (
    typeof provider === 'object' &&
    provider !== null &&
    typeof (provider as StreamableProvider).streamChat === 'function'
  );
}

/**
 * 模型网关。
 *
 * 对外只暴露两个入口，调用方不关心用哪个 provider、走哪家协议：
 *   chat()       拿完整文本
 *   chatStream() 逐段拿增量（给流式端点用）
 *
 * 职责边界：**每次调用按当前配置解析一次 provider**，网关自身不缓存、
 * 不持有会话 —— 换模型只改配置，不用重启逻辑。
 */
@Injectable()
export class LlmGateway {
  constructor(private readonly configService: ConfigService) {}

  /**
   * 转发一次对话请求，返回完整文本。
   *
   * @param messages 对话消息
   * @param options  模型、工具、是否流式
   */
  async chat(
    messages: LlmMessage[],
    options?: LlmChatOptions,
  ): Promise<string> {
    // 配置缺失 / 密钥是占位时，resolveLlmProvider 会直接抛错，不会发请求
    const provider = resolveLlmProvider(this.configService, options?.model);

    return provider.chat(messages, options);
  }

  /**
   * 转发一次对话请求，返回原始 assistant 消息（可能带 tool_calls）。
   *
   * 编排器要的就是这个：它必须知道「模型想调哪个工具、传什么参数」。
   * provider 没实现 chatRaw 时（mock / local 这类），退化成纯文本 ——
   * 模型仍然能回答，只是无法发起工具调用。
   */
  async chatRaw(
    messages: LlmMessage[],
    options?: LlmChatOptions,
  ): Promise<LlmAssistantMessage> {
    const provider = resolveLlmProvider(this.configService, options?.model);

    if (typeof provider.chatRaw === 'function') {
      return provider.chatRaw(messages, options);
    }

    return { content: await provider.chat(messages, options), toolCalls: [] };
  }

  /**
   * 流式转发：逐段产出增量文本。
   *
   * 若 provider 没有实现流式，就退化成「一次性产出完整文本」——
   * 上层仍然可以按同一套事件序列处理，不会因为 provider 能力差异而崩。
   */
  async *chatStream(
    messages: LlmMessage[],
    options?: LlmChatOptions,
  ): AsyncIterable<string> {
    const provider = resolveLlmProvider(this.configService, options?.model);

    if (isStreamable(provider)) {
      yield* provider.streamChat(messages, options);
      return;
    }

    yield await provider.chat(messages, options);
  }
}
