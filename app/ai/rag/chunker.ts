import type { Chunk, Chunker } from './rag.interface';

/**
 * 框架默认切分器。
 *
 * 做法：按**字符数**窗口滑动，窗口间留 overlap 个字符的重叠。
 *
 * 为什么不做"按语义/按句号切"：
 *   默认实现要可预测、可解释。字符窗口虽然笨，但同样的输入永远得到同样的
 *   切片（评测与回放都依赖这一点）；想要语义切分可以用 ai.rag.chunker.use
 *   换成业务实现 —— 这正是留出这个钩子的原因。
 *
 * 参数**一律来自调用方**（resolveRagOptions 合出来的值），
 * 函数体里没有任何写死的 size / overlap。
 */
export function chunkText(
  text: string,
  options: { size: number; overlap: number },
): Chunk[] {
  const size = Math.max(1, Math.floor(options.size));
  const overlap = Math.max(0, Math.min(Math.floor(options.overlap), size - 1));

  const normalized = text ?? '';

  if (normalized.trim() === '') {
    return [];
  }

  // 步长：窗口每前进 size - overlap 个字符
  const step = size - overlap;
  const chunks: Chunk[] = [];

  for (let start = 0, index = 0; start < normalized.length; start += step, index += 1) {
    const slice = normalized.slice(start, start + size);

    // 纯空白片段没有检索价值，跳过（但 index 仍递增，保持位置可追溯）
    if (slice.trim() !== '') {
      chunks.push({ index, text: slice });
    }

    // 已经到结尾就不必再滑动一次
    if (start + size >= normalized.length) {
      break;
    }
  }

  return chunks;
}

/** 把默认切分器包成 Chunker 接口（参数在创建时固定）。 */
export function createChunker(options: { size: number; overlap: number }): Chunker {
  return {
    chunk(text: string, meta?: Record<string, unknown>): Chunk[] {
      return chunkText(text, options).map((item) => ({ ...item, meta }));
    },
  };
}

/**
 * 解析 ai.rag.chunker.use：业务可给类 / 工厂 / 实例，写法与 ai.llm 的 use: 一致。
 *
 * 为什么允许这三种：
 *   类最常见；工厂能闭包业务自己的依赖；实例便于测试里直接塞。
 *   只要最终拿到的对象有 chunk() 就算数，框架不要求它继承什么。
 */
export function resolveChunkerUse(target: unknown, fallback: Chunker): Chunker {
  if (target === undefined || target === null) {
    return fallback;
  }

  const usable = (value: unknown): value is Chunker =>
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Chunker).chunk === 'function';

  if (usable(target)) {
    return target;
  }

  if (typeof target === 'function') {
    let produced: unknown;

    try {
      produced = new (target as new () => unknown)();
    } catch {
      produced = (target as unknown as () => unknown)();
    }

    if (!usable(produced)) {
      throw new Error('ai.rag.chunker.use 实例化后没有 chunk()，不是可用的切分器');
    }

    return produced;
  }

  throw new Error(
    'ai.rag.chunker.use 不是可用的切分器（应为类、工厂函数或带 chunk() 的实例）',
  );
}
