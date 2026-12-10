import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
} from '@nestjs/common';
import md5 from 'md5';
import { ConfigService } from '../../config/config.service';

/**
 * 签名密钥。
 *
 * 必须与前端 `app/pages/common/curl.js` 里的 signKey 完全一致：
 *   const signKey = 'klx05hb3n1c9ujp8uhxbs2ikkiowp212';
 *   s_t: st, s_sign: md5(`${signKey}_${st}`)
 * 两边任何一方改了，所有 /api 请求立刻 445。
 */
const SIGN_KEY = 'klx05hb3n1c9ujp8uhxbs2ikkiowp212';

/**
 * ⚠️ 与 1.0 的差异（施工单指定 600000，1.0 源码是 60000）
 *
 * 1.0  `app/middleware/api-sign-verify.js:22`
 *      Date.now() - st > 60000      ← 60 秒
 * 施工单要求 600000ms（10 分钟）。
 *
 * 本实现按**施工单**取值。若要恢复与 1.0 逐字节一致的超时，把这个常量改成 60000 即可，
 * 只此一处。
 */
const SIGN_TIMEOUT_MS = 600000;

/**
 * ⚠️ 与 1.0 的差异（施工单指定 '!!'，1.0 源码没有 '!!'）
 *
 * 1.0  `app/middleware/api-sign-verify.js:26`
 *      message: 'signature not correct or api timeout'
 * 施工单要求以 '!!' 结尾。
 *
 * 本实现按**施工单**取值。若要恢复 1.0 原文案，改成不带 '!!' 的字符串即可 ——
 * 注意前端若对 message 做了判断，文案变化会影响它（目前 curl.js 只按 code 判断）。
 */
const SIGN_FAIL_MESSAGE = 'signature not correct or api timeout!!';

/** 请求对象里本守卫用到的字段（不引 @types/express，避免多一个依赖面）。 */
interface GuardedRequest {
  path?: string;
  url?: string;
  method?: string;
  headers: Record<string, string | string[] | undefined>;
}

/**
 * ApiSignGuard —— 对照 Koa 1.0 的 `app/middleware/api-sign-verify.js`。
 *
 * 1.0 的原文（34 行，关键 4 行）：
 *   if (ctx.path.indexOf('/api') < 0) return await next();            // 只校验 /api
 *   const { s_sign: sSgin, s_t: st } = ctx.request.headers;
 *   const signature = md5(`${signKey}_${st}`);
 *   if (!sSgin || !st || signature !== sSgin.toLowerCase() || Date.now() - st > 60000)
 *     → ctx.status = 200; ctx.body = { success:false, message, code: 445 };
 *
 * 为什么用 Guard 而不是 Middleware：
 *   Nest 里「请求进入控制器之前的判断」对应 Guard。它与 1.0 的中间件位置一致
 *   （都在参数校验之前 —— 所以 445 优先于 442，与 1.0 的中间件顺序相同）。
 *   用 Express middleware 也能实现，但那样就绕过了 Nest 的管道语义，
 *   也和后面的 Guard/Interceptor 体系脱节。
 *
 * 为什么失败要抛 `HttpException(body, 200)`：
 *   1.0 的失败响应是 **HTTP 200 + 业务码 445**，不是 HTTP 401。
 *   直接 throw UnauthorizedException 会变成 401 —— 前端 axios 会把它抛进 catch，
 *   而 1.0 时代前端是在 then 里判断 res.code 的。
 *   抛 HttpException 且状态码给 200，是本项目贯穿始终的做法（442 同此）。
 *   全局 AllExceptionsFilter 见到 HttpException 会原样放行，不会再包一层 50000。
 */
@Injectable()
export class ApiSignGuard implements CanActivate {
  private readonly logger = new Logger(ApiSignGuard.name);

  constructor(private readonly configService: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<GuardedRequest>();
    const path = this.resolvePath(request);

    // ── 只校验 /api 开头的路径 ──
    // 1.0 用的是 `ctx.path.indexOf('/api') < 0`（包含判定）；
    // 这里用 startsWith —— 施工单写的是「仅 /api/* 路径校验」。
    // 对本项目所有真实路由两者等价（它们都以 /api 开头）。
    if (!path.startsWith('/api')) {
      return true;
    }

    // ── 白名单跳过 ──
    if (this.isWhiteListed(path)) {
      this.logger.debug(`跳过验签（白名单）: ${request.method ?? '-'} ${path}`);
      return true;
    }

    const headerSign = this.firstHeaderValue(request.headers['s_sign']);
    const headerTime = this.firstHeaderValue(request.headers['s_t']);

    // 与 1.0 同一公式：md5(`${signKey}_${s_t}`)
    const signature = md5(`${SIGN_KEY}_${headerTime}`).toLowerCase();

    /**
     * 判定条件与 1.0 完全同构（顺序也一致）：
     *   !s_sign || !s_t || 签名不符 || 超时
     * 短路顺序很重要：headerTime 为空时，后面那个算术不该被执行
     * （1.0 靠 `!st ||` 提前返回，这里同样依赖 || 的短路）。
     */
    const invalid =
      !headerSign ||
      !headerTime ||
      signature !== headerSign.toLowerCase() ||
      Date.now() - Number(headerTime) > SIGN_TIMEOUT_MS;

    if (invalid) {
      this.logger.warn(
        `验签失败: ${request.method ?? '-'} ${path}（s_sign=${headerSign ?? '缺失'}, s_t=${headerTime ?? '缺失'}）`,
      );

      throw new HttpException(
        {
          success: false,
          message: SIGN_FAIL_MESSAGE,
          code: 445,
        },
        HttpStatus.OK,
      );
    }

    return true;
  }

  /**
   * 取请求路径。
   *
   * Nest（Express 适配器）的 req 上有 `path`；万一没有就退回从 `url` 里截掉查询串。
   * 不用 `originalUrl`（可能带挂载前缀，与 1.0 的 ctx.path 语义不同）。
   */
  private resolvePath(request: GuardedRequest): string {
    if (typeof request.path === 'string' && request.path.length > 0) {
      return request.path;
    }
    const url = request.url ?? '/';
    const queryIndex = url.indexOf('?');
    return queryIndex >= 0 ? url.slice(0, queryIndex) : url;
  }

  /**
   * 读白名单：`ConfigService.get('apiSignVerify.whiteList')`。
   *
   * 支持三种写法（配置里目前还没有这一项，所以默认等于"无白名单"）：
   *   ['/api/health']        精确匹配
   *   ['/api/public/']       以 '/' 结尾 → 前缀匹配该目录下所有路径
   *   ['/api/webhook/*']     以 '*' 结尾 → 前缀匹配
   *
   * 配置缺失 / 不是数组 / 元素不是字符串 → 一律视为无白名单（不跳过）。
   * 这样"忘配"的后果是"多校验"，而不是"漏校验" —— 失败方向安全。
   */
  private isWhiteListed(path: string): boolean {
    const configured = this.configService.get<unknown>('apiSignVerify.whiteList');

    if (!Array.isArray(configured)) {
      return false;
    }

    for (const entry of configured) {
      if (typeof entry !== 'string' || entry.length === 0) {
        continue;
      }
      if (entry === path) {
        return true;
      }
      if (entry.endsWith('*') && path.startsWith(entry.slice(0, -1))) {
        return true;
      }
      if (entry.endsWith('/') && path.startsWith(entry)) {
        return true;
      }
    }

    return false;
  }

  /** header 值可能是数组（同名头重复出现），取第一个。 */
  private firstHeaderValue(
    value: string | string[] | undefined,
  ): string | undefined {
    if (Array.isArray(value)) {
      return value[0];
    }
    return value;
  }
}
