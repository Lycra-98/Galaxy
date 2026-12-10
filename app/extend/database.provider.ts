import { Injectable, Logger } from '@nestjs/common';
import knex from 'knex';
import { ConfigService } from '../config/config.service';

/**
 * DatabaseProvider —— 对照 Koa 版的 `app/extend/database.js`。
 *
 * Koa 版全文 5 行：
 *   module.exports = (app) => {
 *     const { db: dbConfig } = app.config;
 *     if (!dbConfig) { return; }
 *     return require('knex')(dbConfig);
 *   };
 *
 * 一句话就是：从配置里取 db 段 → 没有就什么都不做 → 有就用它建 knex 实例。
 * 本类一一对应，只换了两件事：
 *   ① `app.config` → 注入 ConfigService 再 `get('db')`
 *   ② `require('knex')` → 顶层 `import knex`
 *
 * 关键点：**不自己读配置文件**。
 *   本类不去合并任何配置、也不去 require 框架或业务侧的配置文件。
 *   为什么不能有：那等于把「配置从哪来」这件事复制到第二个地方，
 *   一旦 ConfigService 的合并顺序改了，这里就成了走另一套规则的野生副本。
 *   配置的读取只允许发生在 ConfigService 里，其余人一律走 `get(key)`。
 *
 * 为什么构造器里就建连接：
 *   Koa 的 extend 是「加载即执行」，load 完成时 `app.database` 就已经是 knex 实例了。
 *   为了保持「启动完成后 database 可用」这个可观测行为一致，这里也在构造期建。
 *   更 Nest 的做法是实现 OnModuleInit 把 I/O 挪到生命周期钩子里
 *   （构造器里做 I/O 不方便被测试替换），但那是后面的优化，不在本集范围。
 */
@Injectable()
export class DatabaseProvider {
  private readonly logger = new Logger(DatabaseProvider.name);

  /**
   * knex 实例。
   *
   * 类型用 unknown 而不是 any：调用方必须显式收窄才能用，
   * 避免「以为是 any 就到处乱点方法」。
   * 对照 Koa 版：`app.database` 没有类型，等价。
   */
  private instance: unknown = null;

  constructor(private readonly configService: ConfigService) {
    // 只认一个 key：db。其余配置与数据库无关，本类不去碰。
    const dbConfig = this.configService.get<Record<string, unknown>>('db');

    // 与 Koa 版 `if (!dbConfig) { return; }` 完全一致：
    // 没配数据库不是错误，启动照常，只是没有连接。
    if (!dbConfig) {
      this.logger.log('未配置 db 段，跳过 knex 初始化（与 1.0 行为一致）');
      return;
    }

    this.instance = knex(dbConfig as Parameters<typeof knex>[0]);
    this.logger.log('knex 实例已创建');
  }

  /** 取连接实例。对照 `app.database`。 */
  getInstance(): unknown {
    return this.instance;
  }

  /** 是否已建立连接。对照 1.0 里 `if (!app.database)` 的判断。 */
  isReady(): boolean {
    return this.instance !== null;
  }
}
