import { Logger, Module } from '@nestjs/common';
import { ConfigService } from '../../config/config.service';
import { MEMORY_STORE, TRACE_STORE, VECTOR_STORE } from './store.interface';
import type { VectorStore } from './store.interface';
import { FileTraceStore } from './reference/file-trace.store';
import { FileMemoryStore } from './reference/file-memory.store';
import { FileVectorStore } from './reference/file-vector.store';
import { resolveMemoryPath } from '../memory/internal/load-memory-config';
import {
  resolveTraceStorePath,
  resolveVectorStoreOptions,
  resolveVectorStoreUse,
  resolveVectorStorePath,
} from './internal/load-store-config';
import type { VectorStoreOptions } from './internal/load-store-config';

/**
 * StoreModule —— 把「接口」绑定到「实现」的唯一地方。
 *
 * 三个令牌：
 *   TRACE_STORE  → FileTraceStore（路径来自 ai.store.trace）
 *   MEMORY_STORE → FileMemoryStore（路径来自 ai.store.memory.path）
 *   VECTOR_STORE → 业务实现（ai.store.vector.use）或内置 FileVectorStore
 *
 * 为什么 trace / memory 只留内置文件版，而向量库留 use：
 *   trace 与 memory 的落盘形态简单（一次运行一个文件 / 一个线程一个文件），
 *   文件版对所有项目都够用，且能直接打开排错；它们的「换实现」只要替换
 *   StoreModule 的绑定，不需要业务配置参与。
 *   向量库是典型的外部基础设施（Milvus / pgvector / Qdrant），
 *   强行内置等于把所有 SDK 塞进框架包，所以必须给业务一个 use 钩子。
 *
 * 传参约定（与 llm 的 use 不同的地方）：
 *   向量库实现需要连接信息与 schema（address / collection / dim / metric / path），
 *   这些只能来自配置，所以工厂/构造器统一接收一个 options 对象。
 *   三种形态都支持：类（new Cls(options)）、工厂函数（Fn(options)）、实例（原样用）。
 */
@Module({
  providers: [
    {
      provide: TRACE_STORE,
      useFactory: (configService: ConfigService) =>
        new FileTraceStore(resolveTraceStorePath(configService)),
      inject: [ConfigService],
    },
    {
      provide: MEMORY_STORE,
      useFactory: (configService: ConfigService) => {
        const logger = new Logger('StoreModule');
        const rootDir = resolveMemoryPath(configService);

        logger.log(`记忆库路径：${rootDir}（file 实现）`);

        return new FileMemoryStore(rootDir);
      },
      inject: [ConfigService],
    },
    {
      provide: VECTOR_STORE,
      useFactory: (configService: ConfigService): VectorStore => {
        const logger = new Logger('StoreModule');
        const options = resolveVectorStoreOptions(configService);
        const use = resolveVectorStoreUse(configService);

        if (use !== undefined) {
          const store = instantiateStore(
            use,
            options,
            isVectorStore,
            'ai.store.vector.use',
          );

          logger.log(
            `向量库：业务实现（driver=${options.driver}，dim=${options.dim ?? '未声明'}，metric=${options.metric ?? '未声明'}）`,
          );

          return store;
        }

        const rootDir = resolveVectorStorePath(configService);

        logger.log(`向量库路径：${rootDir}（内置 file 实现）`);

        return new FileVectorStore(rootDir);
      },
      inject: [ConfigService],
    },
  ],
  exports: [TRACE_STORE, MEMORY_STORE, VECTOR_STORE],
})
export class StoreModule {}

/** VectorStore 的结构判定（接口编译后不存在，只能看方法）。 */
function isVectorStore(value: unknown): value is VectorStore {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as VectorStore).upsert === 'function' &&
    typeof (value as VectorStore).query === 'function'
  );
}

/**
 * 把 use: 变成可用的存储实现（类 / 工厂 / 实例）。
 *
 * 为什么先 new 再当工厂调：
 *   两者在运行期都是 function，没有可靠办法区分。
 *   约定是「类优先」—— 构造器抛错（例如箭头函数不能 new）时才退到工厂调用。
 *   这个顺序与 vector 的旧实现一致，换实现不需要改业务写法。
 */
function instantiateStore<T>(
  target: unknown,
  options: unknown,
  usable: (value: unknown) => value is T,
  label: string,
): T {
  if (typeof target === 'function') {
    let produced: unknown;

    try {
      produced = new (target as new (opts: unknown) => unknown)(options);
    } catch {
      produced = (target as (opts: unknown) => unknown)(options);
    }

    if (!usable(produced)) {
      throw new Error(`${label} 实例化后缺少必要方法，不是可用的存储实现`);
    }

    return produced;
  }

  if (usable(target)) {
    return target;
  }

  throw new Error(
    `${label} 不是可用的存储实现（应为类、工厂函数或带对应方法的实例）`,
  );
}
