import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '../../config/config.service';

/** 1.0 里 50000 的固定文案，逐字照抄。 */
const DEFAULT_50000_MESSAGE = '网络异常 请稍后重试';

/** 只用到这三个方法，给最小接口，避免为此装 @types/express。 */
interface ExpressLikeResponse {
  status(code: number): { json(body: unknown): void };
  redirect(status: number, url: string): void;
  /** 响应是否已经写出。Guard 自己 redirect 之后要靠它避免二次写响应。 */
  headersSent: boolean;
}

/**
 * AllExceptionsFilter —— 对照 Koa 1.0 的 `app/middleware/error-handler.js`。
 *
 * 1.0 的原文（33 行）：
 *   try { await next(); }
 *   catch (err) {
 *     app.logger.info/error(...)                       // 记日志
 *     if (message.includes('template not found'))      // ① 模板缺失 → 302 回首页
 *       { ctx.status = 302; ctx.redirect(app.options?.homePage); return; }
 *     ctx.status = 200;                                // ② 其余 → 200 + 50000
 *     ctx.body = { success: false, code: 50000, message: '网络异常 请稍后重试' };
 *   }
 *
 * 本类一一对应，三处差异都是「Nest 与 Koa 的结构差异」，不是行为变化：
 *   ① `app.options?.homePage` → `ConfigService.get('homePage')`
 *      （立 Nest 那一节已把 options 叠进 Config，options 不再单独存在）
 *   ② `ctx.status/body` → Express 的 `res.status().json()`
 *   ③ 日志用 Nest 的 Logger（1.0 用 log4js/console 的 app.logger）
 *
 * ── 为什么文件名是 all-exceptions 而不是 http-exception ──
 *   `@Catch()` 不传参数 = 捕获**所有**异常（含普通 Error / TypeError），
 *   不只是 HttpException。叫 all-exceptions 更不容易误导。
 *
 * ── 这个 Filter 只兜「没人接住的抛错」──
 *   控制器里 `return this.fail(...)` / `return this.success(...)` 是**正常返回**，
 *   根本不经过 Filter（Filter 只处理 throw）。所以那两条路径不会被多包一层。
 *   同理，BaseController 的 success/fail 形状这次**一个字都不动**。
 *
 * ── 必读：为什么要放行 HttpException ──
 *   上一拍把 442 做成 `new HttpException(body, HttpStatus.OK)`（ValidationPipe 的
 *   exceptionFactory）。那也是一个**被抛出的异常**，同样会落到这个 Filter 里。
 *   如果这里不区分，442 会被改写成 50000 —— 一改就把上一拍的工作全废了。
 *   所以规则是：
 *     - HttpException → **原样放行**（status + body 都是上游已经定好的）
 *     - 其余（普通 Error / TypeError / 未知 throw）→ 50000
 *   后续的 Guard(445) / Interceptor(446) 也沿用同一约定：
 *   自己构造 HttpException(body, 200) 把业务码放在 body 里，由本 Filter 放行。
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  /**
   * @param configService 用来取 homePage。
   *   1.0 用的是 `app.options.homePage`；Nest 里 options 已经并入配置
   *   （ConfigService 的合并顺序最后一位就是 options），所以这里读配置即可，
   *   **不要**再去碰 app.options —— 那等于在配置体系之外开第二个取值入口。
   */
  constructor(private readonly configService: ConfigService) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<ExpressLikeResponse>();
    const request = ctx.getRequest<{ method?: string; url?: string }>();

    const message =
      exception instanceof Error ? exception.message : String(exception);

    /**
     * 日志分级 —— 这是「控制台是否有噪音」的关键。
     *
     * 本项目的约定是「HTTP 一律 200 + 业务码」，所以 442/445/446/40100
     * 以及「页面未登录 → 302」都是**预期内的正常分支**，不是故障。
     * 早期版本对它们一律 `logger.error` + 完整堆栈，后果：
     *   · 每次参数校验失败、每次未登录跳转都刷一屏红字；
     *   · 真正需要关注的未捕获异常被淹没。
     *
     * 现在的分级：
     *   页面重定向（PageRedirectedException）→ debug（正常流程，默认不打印）
     *   HttpException 且 status 200（业务码 442/445/446/40100…）→ debug
     *   HttpException 其它状态码（真异常，比如框架自身 400/500）→ warn（无堆栈）
     *   其它未捕获异常 → error + 堆栈（这才是需要排查的）
     */
    const isPageRedirect = message.startsWith('redirected to ');

    if (isPageRedirect) {
      this.logger.debug(`${request.method ?? '-'} ${request.url ?? '-'} → ${message}`);
    } else if (exception instanceof HttpException) {
      if (exception.getStatus() === HttpStatus.OK) {
        // 业务码属于正常结果（1.0 的 442/445/446/40100 都走这条）
        this.logger.debug(`${request.method ?? '-'} ${request.url ?? '-'} → ${message}`);
      } else {
        this.logger.warn(
          `${request.method ?? '-'} ${request.url ?? '-'} → HTTP ${exception.getStatus()} ${message}`,
        );
      }
    } else {
      this.logger.error(
        `${request.method ?? '-'} ${request.url ?? '-'} → ${message}`,
        exception instanceof Error ? exception.stack : undefined,
      );
    }

    /**
     * ── ⓪ 响应已经写出去了 → 什么都不做 ──
     *
     * 场景：业务仓的 AuthTokenGuard 判定「页面未登录」时，
     *   先 `response.redirect(302, ...)` 把跳转写出去，再抛一个内部异常截停请求。
     *   那个异常会落到这里。如果继续走下面的分支去 status().json()，
     *   Express 会报 "Cannot set headers after they are sent to the client"，
     *   并且可能把已经发出去的 302 破坏掉。
     *
     * 为什么放在最前面：这是「响应归属权」的判断，先于任何业务分支。
     * 注意它**不影响** 442 / 445 / 446 / 50000 —— 那些路径抛出时响应都还没写，
     * headersSent 为 false，照旧走各自的分支。
     */
    if (response.headersSent) {
      return;
    }

    // ── ① 模板缺失 → 302 回首页（与 1.0 的判定条件一致：包含子串即可）──
    if (message.includes('template not found')) {
      const homePage = this.configService.get<string>('homePage') ?? '/';
      response.redirect(302, homePage);
      return;
    }

    // ── ② 已经是业务形态的 HttpException（442 等）→ 原样放行 ──
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      response.status(status).json(body);
      return;
    }

    // ── ③ 其余未处理异常 → HTTP 200 + 50000（1.0 的契约）──
    // 字段顺序与 1.0 一致：success → code → message
    response.status(200).json({
      success: false,
      code: 50000,
      message: DEFAULT_50000_MESSAGE,
    });
  }
}
