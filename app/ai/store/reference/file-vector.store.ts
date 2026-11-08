import fs from 'fs/promises';
import path from 'path';
import type {
  VectorHit,
  VectorRecord,
  VectorStore,
} from '../store.interface';

/** 落盘结构：所有记录放一个 JSON 文件。 */
interface VectorFile {
  version: 1;
  records: VectorRecord[];
}

/**
 * FileVectorStore —— VectorStore 的文件版实现。
 *
 * 布局：一个库一个 JSON 文件
 *   <path>/vectors.json          （path 来自 ai.store.vector）
 *
 * 为什么不像 trace 那样一 run 一文件：
 *   检索要做「全库相似度排序」，数据分散在多个文件里每次都得全读、全并，
 *   反而更慢。索引是「写少读多」的形态，整库单文件 + 内存计算最合适。
 *
 * 写入策略：先写临时文件再 rename。中途崩了也不会留下半个 JSON
 * （rename 在同一分区上是原子的）。
 *
 * 检索：余弦相似度。文本已归一化与否都行 —— 这里按向量算真实余弦，
 * 不假设上游给的是单位向量。
 */
export class FileVectorStore implements VectorStore {
  constructor(private readonly rootDir: string) {}

  async upsert(records: VectorRecord[]): Promise<void> {
    if (records.length === 0) {
      return;
    }

    const file = this.fileOf();
    const existing = await this.readAll();
    const byId = new Map<string, VectorRecord>();

    for (const record of existing) {
      byId.set(record.id, record);
    }
    for (const record of records) {
      byId.set(record.id, record);
    }

    const payload: VectorFile = {
      version: 1,
      records: [...byId.values()],
    };

    await fs.mkdir(path.dirname(file), { recursive: true });

    const temp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(temp, JSON.stringify(payload), 'utf8');
    await fs.rename(temp, file);
  }

  async query(embedding: number[], topK: number): Promise<VectorHit[]> {
    const records = await this.readAll();

    if (records.length === 0 || topK <= 0) {
      return [];
    }

    const scored = records
      .map((record) => ({
        id: record.id,
        docId: record.docId,
        text: record.text,
        meta: record.meta,
        score: cosine(embedding, record.embedding),
      }))
      // 维度不一致时 cosine 返回 0，排到最后而不是抛错：
      //   换过向量模型却没重建索引时，用户应该看到「没检索到」而不是 500。
      .filter((hit) => hit.score > 0)
      .sort((left, right) => right.score - left.score)
      .slice(0, topK);

    return scored;
  }

  /** 读全量；文件不存在或损坏都当空库（首次入库就是这个状态）。 */
  private async readAll(): Promise<VectorRecord[]> {
    try {
      const text = await fs.readFile(this.fileOf(), 'utf8');
      const payload = JSON.parse(text) as VectorFile;

      return Array.isArray(payload?.records) ? payload.records : [];
    } catch {
      return [];
    }
  }

  private fileOf(): string {
    return path.join(this.rootDir, 'vectors.json');
  }
}

/** 余弦相似度；维度不一致或零向量返回 0。 */
function cosine(left: number[], right: number[]): number {
  if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
    return 0;
  }

  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;

  for (let index = 0; index < left.length; index += 1) {
    dot += left[index] * right[index];
    leftNorm += left[index] * left[index];
    rightNorm += right[index] * right[index];
  }

  if (leftNorm === 0 || rightNorm === 0) {
    return 0;
  }

  return dot / (Math.sqrt(leftNorm) * Math.sqrt(rightNorm));
}
