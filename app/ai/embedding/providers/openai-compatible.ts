import { Logger } from '@nestjs/common';
import type {
	EmbeddingModelConfig,
	EmbeddingProvider
} from '../embedding.interface';

/** OpenAI 兼容 /embeddings 的响应（只取本层要用的字段）。 */
interface EmbeddingResponse {
  data?: Array<{ embedding?: number[]; index?: number }>;
  error?: { message?: string };
}

const DEFAULT_BATCH_SIZE = 10;
const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_RETRIES = 2;

/**
 * OpenAI 兼容协议的向量化实现。
 *
 * 只依赖一条约定：POST {baseURL}/embeddings，body { model, input: string[] }，
 * 响应 data[].embedding。所以换服务只换 baseURL / model / apiKey ——
 * 与 llm/providers/openai-compatible.ts 同一个思路，文件里不出现任何厂商名。
 *
 * 两个工程细节（向量化比对话更容易踩）：
 *   ① **批量**：一次请求 10 条，比逐条快一个数量级；batchSize 可配。
 *   ② **重试**：只对「网络错误 / 429 / 5xx」重试，且指数退避；
 *      4xx（密钥错、模型名错）**立即失败**，重试只会浪费时间且掩盖真正原因。
 */
export class OpenAiCompatibleEmbedding implements EmbeddingProvider {
  readonly name = 'openai-compatible';

  private readonly logger = new Logger('Embedding');

  constructor(private readonly config: EmbeddingModelConfig) {}

  async embed(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) {
      return [];
    }

    const batchSize = Math.max(1, this.config.batchSize ?? DEFAULT_BATCH_SIZE);
    const vectors: number[][] = [];

    for (let start = 0; start < texts.length; start += batchSize) {
      const batch = texts.slice(start, start + batchSize);
      const batchVectors = await this.requestWithRetry(batch);
      vectors.push(...batchVectors);
    }

    if (vectors.length !== texts.length) {
      // 数量对不上就报错，不要把错位的向量写进索引（那是最难查的一类 bug）
      throw new Error(
        `向量化返回数量不匹配：请求 ${texts.length} 条，返回 ${vectors.length} 条`,
      );
    }

    return vectors;
  }

  // ── 内部 ──────────────────────────────────────────────────────────────

  private async requestWithRetry(batch: string[]): Promise<number[][]> {
    const retries = Math.max(0, this.config.retries ?? DEFAULT_RETRIES);
    let lastError: Error | undefined;

    for (let attempt = 0; attempt <= retries; attempt += 1) {
      try {
        return await this.requestOnce(batch);
      } catch (error) {
        const err = error instanceof Error ? error : new Error(String(error));
        lastError = err;

        // 不可重试的错误直接抛（4xx 里除了 429 都是配置问题）
        if (!isRetryable(err)) {
          throw err;
        }

        if (attempt < retries) {
          const wait = 300 * 2 ** attempt;
          this.logger.warn(
            `向量化请求失败（第 ${attempt + 1} 次），${wait}ms 后重试：${err.message}`,
          );
          await sleep(wait);
        }
      }
    }

    throw new Error(
      `向量化请求重试 ${retries} 次后仍失败：${lastError?.message ?? '未知错误'}`,
    );
  }

  private async requestOnce(batch: string[]): Promise<number[][]> {
    const url = `${(this.config.baseURL as string).replace(/\/+$/, '')}/embeddings`;
    const controller = new AbortController();
    const timeoutMs = this.config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.config.apiKey}`,
          ...(this.config.headers ?? {}),
        },
        body: JSON.stringify({ model: this.config.model, input: batch }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        const error = new Error(
          `向量服务返回 ${response.status}：${detail.slice(0, 300) || '(空响应体)'}`,
        );
        // 把状态码挂在 message 上供 isRetryable 判断（保持 Error 可序列化）
        (error as Error & { status?: number }).status = response.status;
        throw error;
      }

      const payload = (await response.json()) as EmbeddingResponse;

      if (!Array.isArray(payload.data)) {
        throw new Error(`向量服务响应里没有 data：${JSON.stringify(payload).slice(0, 200)}`);
      }

      // 有的服务会打乱顺序（带 index），按 index 排序后再取
      const sorted = [...payload.data].sort(
        (left, right) => (left.index ?? 0) - (right.index ?? 0),
      );

      return sorted.map((item, position) => {
        if (!Array.isArray(item.embedding)) {
          throw new Error(`第 ${position} 条没有 embedding 字段`);
        }
        return item.embedding;
      });
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        throw new Error(`向量化请求超时（${timeoutMs}ms）`);
      }
      throw error instanceof Error ? error : new Error(String(error));
    } finally {
      clearTimeout(timer);
    }
  }
}

/** 只有网络错误 / 429 / 5xx 值得重试。 */
function isRetryable(error: Error): boolean {
  const status = (error as Error & { status?: number }).status;
  if (typeof status === 'number') {
    return status === 429 || status >= 500;
  }

  // 没有状态码：超时、断网、DNS 之类，值得再试
  return /超时|timeout|ECONN|ENOTFOUND|EAI_AGAIN|fetch failed|network/i.test(
    error.message,
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
