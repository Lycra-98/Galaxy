import { Injectable } from '@nestjs/common';
import { ConfigService } from '../../../config/config.service';
import type { ChatOpenAI } from '@langchain/openai';
import {
  AIMessage,
  HumanMessage,
  SystemMessage,
  ToolMessage,
} from '@langchain/core/messages';
import type { BaseMessage } from '@langchain/core/messages';
import type { StructuredToolInterface } from '@langchain/core/tools';
import { resolveLlm } from '../internal/load-llm-config';
import type { LlmProvider, LlmToolCall, LlmMessage, PlanResult } from '../../contracts';
import type { ToolKinds } from './skill-tool.adapter';

/**
 * Planner —— 让模型决定下一步：调技能 / 调工具 / 收尾。
 *
 * 两条通道，产出同一种 PlanResult：
 *   langchain  ChatOpenAI + bindTools，结构化调用是主路径
 *   custom     业务 use: 的 LlmProvider（mock / local / 自研协议）
 *
 * 为什么不从文本里抠 JSON 兜底：
 *   两条通道都应该把「要调什么」表达在协议层；靠猜文本会把
 *   「模型没懂」伪装成「编排会解析」，错了还难查。
 */
@Injectable()
export class LangChainPlannerService {
  constructor(private readonly configService: ConfigService) {}

  /**
   * 让模型决定下一步。
   *
   * 只有两种结局：
   *   tool_calls 非空 → action = skill / tool（按注册表判定）
   *   否则            → action = final，content 即回答
   */
  async plan(params: {
    messages: LlmMessage[];
    tools: StructuredToolInterface[];
    kinds: ToolKinds;
    model?: string;
  }): Promise<PlanResult> {
    // 每次调用都按当前配置解析：换厂商 / 换模型只改配置，下一轮即生效
    const resolved = resolveLlm(this.configService, params.model);

    if (resolved.kind === 'langchain') {
      return this.planWithLangChain(resolved.model, params);
    }

    return this.planWithCustom(resolved.provider, params);
  }

  /** 生产路径：LangChain bindTools + invoke。 */
  private async planWithLangChain(
    model: ChatOpenAI,
    params: {
      messages: LlmMessage[];
      tools: StructuredToolInterface[];
      kinds: ToolKinds;
    },
  ): Promise<PlanResult> {
    const runnable = params.tools.length
      ? model.bindTools(params.tools)
      : model;

    const response = await runnable.invoke(
      params.messages.map(toLangChainMessage),
    );

    const content = extractText(response.content);
    const call = response.tool_calls?.[0];

    if (call) {
      return {
        action: params.kinds.get(call.name) ?? 'tool',
        response: content,
        name: call.name,
        // LangChain 已经把 arguments 解析成对象；原样交给 executor。
        input: call.args,
        toolCallId: call.id,
        detail: params.kinds.has(call.name)
          ? undefined
          : `模型请求了未注册的能力: ${call.name}`,
      };
    }

    return { action: 'final', response: content };
  }

  /**
   * 业务通道：直接调 LlmProvider。
   *
   * 优先 chatRaw（能带 tool_calls）；没有就退化成 chat 的纯文本，
   * 这一轮自然就是 final —— 弱 provider 仍然可用，只是不能发起调用。
   */
  private async planWithCustom(
    provider: LlmProvider,
    params: {
      messages: LlmMessage[];
      tools: StructuredToolInterface[];
      kinds: ToolKinds;
    },
  ): Promise<PlanResult> {
    const options = {
      tools: params.tools.map(toToolDeclaration),
    };

    let content = '';
    let calls: LlmToolCall[] = [];

    if (typeof provider.chatRaw === 'function') {
      const raw = await provider.chatRaw(params.messages, options);

      content = raw.content ?? '';
      calls = raw.toolCalls ?? [];
    } else {
      content = await provider.chat(params.messages, options);
    }

    const call = calls[0];

    if (call) {
      return {
        action: params.kinds.get(call.name) ?? 'tool',
        response: content,
        name: call.name,
        input: parseArguments(call.arguments),
        toolCallId: call.id,
        detail: params.kinds.has(call.name)
          ? undefined
          : `模型请求了未注册的能力: ${call.name}`,
      };
    }

    return { action: 'final', response: content };
  }
}

/** LlmMessage → LangChain BaseMessage。tool 调用必须保持 id 配对。 */
function toLangChainMessage(message: LlmMessage): BaseMessage {
  if (message.role === 'system') {
    return new SystemMessage(message.content);
  }

  if (message.role === 'user') {
    return new HumanMessage(message.content);
  }

  if (message.role === 'assistant') {
    return new AIMessage({
      content: message.content,
      tool_calls: (message.toolCalls ?? []).map((call) => ({
        id: call.id,
        name: call.name,
        args: parseArguments(call.arguments),
        type: 'tool_call' as const,
      })),
    });
  }

  return new ToolMessage({
    content: message.content,
    // 协议要求回填 id；理论上不会走到空值，兜底避免上游直接报 400
    tool_call_id: message.toolCallId ?? 'unknown_tool_call',
  });
}

/**
 * StructuredTool → 给自定义 provider 的函数声明。
 *
 * 自定义 provider 只认「名字 / 说明 / 参数 JSON Schema」这套最小信息；
 * 不把 LangChain 的 StructuredTool 实例塞过去，避免两条通道互相污染。
 */
function toToolDeclaration(
  tool: StructuredToolInterface,
): Record<string, unknown> {
  return {
    type: 'function',
    function: {
      name: tool.name,
      description: tool.description,
      parameters:
        (tool as unknown as { schema?: unknown }).schema ?? {
          type: 'object',
          properties: {},
        },
    },
  };
}

/** 参数串 → 对象；坏 JSON 原样交出去让执行层报错。 */
function parseArguments(raw: string): Record<string, unknown> {
  const text = raw.trim();

  if (text === '') {
    return {};
  }

  try {
    const parsed = JSON.parse(text) as unknown;

    return typeof parsed === 'object' && parsed !== null
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return { raw };
  }
}

/** AIMessage.content 可能是字符串，也可能是内容块数组。 */
function extractText(content: unknown): string {
  if (typeof content === 'string') {
    return content;
  }

  if (Array.isArray(content)) {
    return content
      .map((block) => {
        if (typeof block === 'string') {
          return block;
        }

        if (
          typeof block === 'object' &&
          block !== null &&
          typeof (block as { text?: unknown }).text === 'string'
        ) {
          return (block as { text: string }).text;
        }

        return '';
      })
      .join('');
  }

  return '';
}
