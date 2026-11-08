import { Injectable } from '@nestjs/common';
import { ConfigService } from '../../config/config.service';
import { resolveEmbeddingProvider } from './internal/load-embedding-config';
import type { EmbeddingProvider } from './embedding.interface';

/** 单次调用的可选覆盖（与 llm 的 LlmChatOptions.model 同义：挑配置里的哪个 key）。 */
export interface EmbeddingOptions {
  model?: string;
}

/**
 * EmbeddingGateway —— 向量化的唯一入口。
 *
 * 与 LlmGateway 同构：
 *   · 每次调用按当前配置解析一次 provider（不留状态、不认识具体厂商）；
 *   · model 参数是「用配置里的哪个 key」，不是上游模型名 ——
 *     上游模型名永远来自该条配置的 model 字段。
 *
 * 为什么不在构造期就把 provider 建好：
 *   构造期抛错会让整个应用起不来。而「没配 embedding」在只用对话的场景里
 *   完全可接受（没配就不该用检索）。等到真正 embed 时才报错，
 *   启动不被无关能力拖死。
 */
@Injectable()
export class EmbeddingGateway {
  constructor(private readonly configService: ConfigService) {}

  /** 批量向量化；texts 为空直接返回空数组，不打服务。 */
  async embed(
    texts: string[],
    options?: EmbeddingOptions,
  ): Promise<number[][]> {
    if (texts.length === 0) {
      return [];
    }

    return this.resolveProvider(options?.model).embed(texts);
  }

  /** 当前配置对应的 provider 名，供日志/排错。 */
  providerName(options?: EmbeddingOptions): string {
    return this.resolveProvider(options?.model).name;
  }

  private resolveProvider(modelName?: string): EmbeddingProvider {
    return resolveEmbeddingProvider(this.configService, modelName);
  }
}
