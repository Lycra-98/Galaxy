import { Injectable } from '@nestjs/common';
import { configure, getLogger } from 'log4js';

/**
 * 日志能力的最小抽象 —— console 与 log4js logger 都满足它。
 * 这样 delegate 既能接 console（本地），也能接 log4js 实例（非本地），
 * 对外只暴露 info / warn / error 三个方法，与 Koa 版调用习惯一致。
 */
interface LoggerLike {
  info?: (...args: unknown[]) => void;
  warn?: (...args: unknown[]) => void;
  error?: (...args: unknown[]) => void;
}

/**
 * LoggerProvider —— 对照 Koa 版的 `app/extend/logger.js`。
 *
 * Koa 版的行为（36 行）：
 *   - `app.env.isLocal()` 为真 → 直接用 console
 *   - 否则 → log4js.configure({ console + dateFile ./logs/application.log })，
 *     取 `log4js.getLogger()`，级别 trace，日志按天切分
 *
 * 关键差异：Koa 版判断环境用的是 `app.env.isLocal()`，那只是包了
 * `process.env._ENV === 'local'` 一层皮（见 elpis-core/env.js）。
 * 本集没有 ConfigModule 可注入，所以直接读同一个环境变量 ——
 * **不是降级实现，而是同一个判据**：env.js 里本来就没有别的逻辑。
 *
 * 注意判据要严格等于 'local'（与 isLocal() 完全一致）：
 * 不能写成「没有 _ENV 就当本地」，那会改变 1.0 的行为
 * —— 1.0 里 _ENV 未设置时 isLocal() 是 false，会走 log4js 落盘。
 */
@Injectable()
export class LoggerProvider {
  private readonly delegate: LoggerLike;

  constructor() {
    const isLocal = process.env._ENV === 'local';

    if (isLocal) {
      this.delegate = console;
    } else {
      configure({
        appenders: {
          console: { type: 'console' },
          dateFile: {
            type: 'dateFile',
            filename: './logs/application.log',
            pattern: '.yyyy-MM-dd',
          },
        },
        categories: {
          default: { appenders: ['console', 'dateFile'], level: 'trace' },
        },
      });
      this.delegate = getLogger();
    }
  }

  /**
   * 原始 logger —— 供需要完整 log4js API 的场景使用。
   * 对照 Koa 版的 `app.logger`（它就是原样返回 console 或 log4js 实例）。
   */
  getInstance(): LoggerLike {
    return this.delegate;
  }

  info(...args: unknown[]): void {
    this.delegate.info?.(...args);
  }

  warn(...args: unknown[]): void {
    this.delegate.warn?.(...args);
  }

  error(...args: unknown[]): void {
    this.delegate.error?.(...args);
  }
}
