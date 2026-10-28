import {
  CallHandler,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Observable } from 'rxjs';

/** 请求对象里本拦截器用到的字段。 */
interface ProjKeyRequest {
  path?: string;
  url?: string;
  method?: string;
  headers: Record<string, string | string[] | undefined>;
  /** 本拦截器挂上去的项目标识，业务控制器通过 @Req() 读它。 */
  projKey?: string;
}

/**
 * ProjKeyInterceptor —— 对照 Koa 1.0 的 `app/middleware/project-handler.js`。
 *
 * 1.0 原文（关键 6 行）：
 *   if (ctx.path.indexOf('/api/proj/') < 0) return await next();   // 只处理业务 API
 *   const { proj_key: projKey } = ctx.request.headers;
 *   if (!projKey) {
 *     ctx.status = 200;
 *     ctx.body = { success:false, message:'proj_key not found', code:446 };
 *     return;                                                      // ← 不调用 next()
 *   }
 *   ctx.projKey = projKey;
 *   await next();
 *
 * 为什么用 Interceptor 而不是 Guard / Middleware：
 *   · 它既要做校验（缺 key 直接 446 结束），又要**往请求对象上挂东西**（req.projKey）。
 *     Guard 的返回值只有 true/false，不适合"加工请求"。
 *   · 用 Nest 的 Middleware（MiddlewareConsumer）也行，但这个项目已经因为
 *     静态资源踩过 `forRoutes('*')` 被编译成 `app.all('/{*path}')` 的坑；
 *     Interceptor 在 Nest 的管道体系内，语义更明确。
 *   · 位置与 1.0 的中间件顺序一致：在 Guard（验签 445）之后、Pipe（442）之前——
 *     所以「没签名 + 没 proj_key」先报 445，与 1.0 的 apiSignVerify → projectHandler 相同。
 *
 * 判定用 `path.includes('/api/proj/')`（与 1.0 的 indexOf 完全同义，含尾部斜杠）：
 *   /api/proj/user/list   → 处理
 *   /api/proj/product     → 处理
 *   /api/auth/login       → 跳过
 *   /api/project          → 跳过（注意是 /api/project，没有尾部斜杠，不会误命中）
 *   /view/dashboard       → 跳过
 *
 * 446 用 `HttpException(body, 200)` 抛，而不是返回 401/403：
 *   1.0 的约定是「HTTP 一律 200，业务结果看 code」。全局 AllExceptionsFilter
 *   见到 HttpException 会原样放行 → HTTP 200 + code 446。
 */
@Injectable()
export class ProjKeyInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<ProjKeyRequest>();
    const path = resolvePath(request);

    // 只对业务 API 处理（与 1.0 的 indexOf('/api/proj/') 一致）
    if (!path.includes('/api/proj/')) {
      return next.handle();
    }

    const raw = request.headers['proj_key'];
    const projKey = Array.isArray(raw) ? raw[0] : raw;

    if (!projKey) {
      // 与 1.0 相同：不调用 next()，直接把 446 响应出去
      throw new HttpException(
        {
          success: false,
          message: 'proj_key not found',
          code: 446,
        },
        HttpStatus.OK,
      );
    }

    // 挂到请求上，业务控制器用 @Req() req.projKey 读
    request.projKey = projKey;

    return next.handle();
  }
}

/** 取请求路径（去掉查询串）。与 ApiSignGuard 里同一套逻辑。 */
function resolvePath(request: ProjKeyRequest): string {
  if (typeof request.path === 'string' && request.path.length > 0) {
    return request.path;
  }
  const url = request.url ?? '/';
  const queryIndex = url.indexOf('?');
  return queryIndex >= 0 ? url.slice(0, queryIndex) : url;
}
