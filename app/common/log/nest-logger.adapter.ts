import type { LoggerService } from '@nestjs/common';

/**
 * Nest Logger 与底层 logger（console / log4js）之间的适配器。
 *
 * 为什么要这一层：
 *   `app.useLogger(x)` 要求 x 实现 Nest 的 LoggerService 接口 ——
 *   log / error / warn / debug / verbose。
 *   而 log4js 的实例只有 trace/debug/info/warn/error/fatal，**没有 log**，
 *   也没有 verbose；直接把 log4js 丢给 useLogger 会在第一条 `Logger.log()`
 *   时抛 "this.delegate.log is not a function"。
 *
 *   映射关系（Nest → 底层）：
 *     log     → info     （Nest 的 log 就是「普通信息」）
 *     error   → error
 *     warn    → warn
 *     debug   → debug（底层没有就退到 info）
 *     verbose → trace（底层没有就退到 debug → info）
 *     fatal   → error（Nest 10+ 有该方法，缺了会在极端情况下抛错）
 *
 * 为什么不直接改造 LoggerProvider：
 *   它的语义是「业务日志入口」（对应 1.0 的 app.logger），
 *   适配器是「框架日志通道」，两件事分开写更清楚；
 *   而且 useLogger 只接受 LoggerService，不该为了它把业务抽象改形。
 */
interface LogSink {
  info?: (...args: unknown[]) => void;
  warn?: (...args: unknown[]) => void;
  error?: (...args: unknown[]) => void;
  debug?: (...args: unknown[]) => void;
  trace?: (...args: unknown[]) => void;
}

export class NestLoggerAdapter implements LoggerService {
  constructor(private readonly sink: LogSink) {}

  log(message: unknown, ...optionalParams: unknown[]): void {
    this.sink.info?.(message, ...optionalParams);
  }

  error(message: unknown, ...optionalParams: unknown[]): void {
    this.sink.error?.(message, ...optionalParams);
  }

  warn(message: unknown, ...optionalParams: unknown[]): void {
    this.sink.warn?.(message, ...optionalParams);
  }

  debug(message: unknown, ...optionalParams: unknown[]): void {
    (this.sink.debug ?? this.sink.info)?.(message, ...optionalParams);
  }

  verbose(message: unknown, ...optionalParams: unknown[]): void {
    (this.sink.trace ?? this.sink.debug ?? this.sink.info)?.(
      message,
      ...optionalParams,
    );
  }

  fatal(message: unknown, ...optionalParams: unknown[]): void {
    this.sink.error?.(message, ...optionalParams);
  }
}
