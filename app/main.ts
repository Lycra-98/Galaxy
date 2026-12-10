import 'reflect-metadata';
import { HttpException, HttpStatus, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { ValidationError } from 'class-validator';
import { AppModule } from './app.module';
import { ElpisModule } from './elpis.module';
import { ConfigService } from './config/config.service';
import { BootstrapOptions } from './config/bootstrap-options';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';
import { ApiSignGuard } from './common/guards/api-sign.guard';
import { ProjKeyInterceptor } from './common/interceptors/proj-key.interceptor';
import { formatAjvLikeMessage } from './common/pipes/format-validation-errors';
import { LoggerProvider } from './extend/logger.provider';
import { NestLoggerAdapter } from './common/log/nest-logger.adapter';

/**
 * 全局校验管道 —— 对照 Koa 1.0 的 `app/middleware/api-params-verify.js`。
 *
 * 1.0 的写法：
 *   const schema = app.routerSchema[path]?.[method]     // 按 path + method 查表
 *   if (!schema) return next()                          // 没配规则就不校验
 *   if (!ajv.validate(schema.query, query)) {
 *     ctx.status = 200;                                 // ← 注意：HTTP 200
 *     ctx.body = {
 *       success: false,
 *       message: `request validate fail: ${ajv.errorsText(validate.errors)}`,
 *       code: 442,
 *     };
 *   }
 *
 * Nest 的默认 ValidationPipe 会抛 BadRequestException → **HTTP 400**，
 * 响应体是 `{ message: [...], error: 'Bad Request', statusCode: 400 }`。
 * 两处都与 1.0 不同：状态码 400 vs 200，body 形状也完全不同。
 * 所以必须用 exceptionFactory 把出口改写成 1.0 的形状。
 *
 * 为什么返回 `new HttpException(body, HttpStatus.OK)` 而不是 400：
 *   1.0 的约定是「HTTP 一律 200，业务结果看 code」。业务方只判 res.success / res.code，
 *      改成 400 会让前端所有 `.then` 分支失效（axios 默认把 4xx 抛进 catch）。
 *   2. HttpException 的第二个参数就是最终状态码，传 200 即可；
 *      全局 AllExceptionsFilter 见到 HttpException 会原样放行，不会包成 50000。
 *
 * 各项配置为什么这么定（每一项都对应 1.0 的一个行为）：
 *
 *   whitelist: true
 *     DTO 里没声明的参数会被剥掉。1.0 是把整个 query 原样交给控制器，
 *     但控制器只读声明过的字段，所以对结果无影响；而剥掉能防止
 *     「参数名拼错却静默生效」。
 *
 *   transform: true
 *     把普通对象转成 DTO 类实例，@IsOptional 等判断才基于实例。
 *
 *   transformOptions.enableImplicitConversion: false   ★ 关键
 *     1.0 的 `new Ajv()` **不做类型强转**（没有 coerceTypes）：
 *       body 里 `{"id": "1"}` 对 `{ id: { type: 'number' } }` 判 442。
 *     若开启隐式转换，"1" 会被转成 1 并放行 —— 那是**放宽**校验，与 1.0 不一致。
 *     class-transformer 默认就是 false，这里显式写出来是为了锁定这个行为，
 *     防止将来有人"顺手打开"。
 *
 *   stopAtFirstError: true
 *     1.0 的 ajv 默认 `allErrors: false` → message 里**只有第一条错误**。
 *     这里让 class-validator 也在第一条停下，减少无谓计算；
 *     文案本身再由 formatAjvLikeMessage 统一成 ajv 风格。
 *
 *   forbidUnknownValues: false
 *     允许校验"没有任何装饰器"的 DTO 而不报 unknown value 错误。
 *     1.0 里 schema 没写的路径直接跳过校验，不该因为 DTO 空着就 442。
 */
function createElpisValidationPipe(): ValidationPipe {
  return new ValidationPipe({
    whitelist: true,
    transform: true,
    transformOptions: {
      enableImplicitConversion: false,
    },
    stopAtFirstError: true,
    forbidUnknownValues: false,
    exceptionFactory: (errors: ValidationError[]) => {
      /**
       * 文案：与 1.0 的 `request validate fail: ${ajv.errorsText(...)}` 逐字对齐。
       * formatAjvLikeMessage 会输出形如
       *   `data should have required property 'proj_key'`
       *   `data/proj_key should be string`
       * 与 ajv.errorsText 同语汇、同"只报第一条"。
       */
      const message = formatAjvLikeMessage(errors);

      return new HttpException(
        {
          success: false,
          // 前缀与 1.0 完全一致，前端/日志里按这个前缀做识别
          message: `request validate fail: ${message}`,
          code: 442,
        },
        HttpStatus.OK,
      );
    },
  });
}

/**
 * bootstrap —— Nest 侧的启动入口，由 index.js 的 serverStart 调用。
 *
 * 对照 Koa 1.0 的 `elpis-core/index.js` 的 `start(options)`：
 *   Koa:  new Koa() → app.options = options → 7 个 loader → app.listen(port, host) → return app
 *   Nest: NestFactory.create(AppModule.register(options)) → 全局管道 → app.listen(port, host)
 *
 * 为什么导出而不是自调用：
 *   契约是 `index.js` 里 `require('./dist/main').bootstrap(options)`。
 *   若本文件末尾直接 `bootstrap()`，index.js 再调一次就会起两个监听抢同一端口。
 */
/**
 * createElpisApp —— 只装配、**不监听端口**。
 *
 * 为什么要从 bootstrap 里拆出来：
 *   测试（test/controller/project.test.js）需要拿一个「管道齐全但不占端口」的 app，
 *   再用 supertest(app.getHttpServer()) 打临时端口 —— 这样跑测试不会抢占 8080、
 *   也不会和正在跑的开发服务冲突。
 *   如果测试只能调 bootstrap()，它必然 listen(8080)，测一次就把服务实例占了。
 *
 * 装配顺序就是 1.0 中间件的顺序，不能调换：
 *   static → Pipe(442) → Filter(50000) → Guard(445) → Interceptor(446)
 * 其中 static 必须紧跟 create()，理由见下面注释。
 */
export async function createElpisApp(options: BootstrapOptions = {}) {
  const app = await NestFactory.create(AppModule.register(options), {
    /**
     * 关键：先把日志缓存起来，等下面 useLogger 接上适配器再统一 flush。
     *
     * 不缓存会怎样：各模块的 onModuleInit（技能/工具/Agent/MCP 的启动横幅）
     * 都在 create() 期间就跑完了，那时适配器还没装上 —— 横幅会落到 Nest 默认的
     * ConsoleLogger（不落盘、带 [Nest] 前缀），等于白接。
     */
    bufferLogs: true,
  });

  /**
   * 把 Nest 的 Logger 接到框架的日志通道（local → console，非 local → log4js + 落盘）。
   *
   * 不接会怎样：Nest Logger 走它自带的 ConsoleLogger —— 有 [Nest] 前缀、
   * 有 PID、**不落盘**，生产环境重启后「启动时注册了哪些工具/技能/Agent」
   * 这段信息就没了；而 log4js 那条通道只有 ViewController 在用。
   *
   * 为什么需要 NestLoggerAdapter：useLogger 要求实现 log/error/warn/debug/verbose，
   * 而 log4js 只有 trace/debug/info/warn/error/fatal，缺 log 与 verbose。
   * 适配器负责映射，详见 common/log/nest-logger.adapter.ts。
   *
   * 位置：必须早于 listen()，也要早于各模块 onModuleInit 的日志
   * （NestFactory.create 会先初始化模块，所以这段放在 create 之后、
   *  但 create 本身期间的日志仍走默认通道 —— 那几条是框架启动横幅，可接受）。
   */
  app.useLogger(new NestLoggerAdapter(app.get(LoggerProvider).getInstance()));

  // 把 create() 期间缓存的启动日志一次性吐到上面这个通道里
  app.flushLogs();

  /**
   * 静态资源 —— 必须在 create() 之后**立刻**挂，排在 Nest 路由层之前。
   *
   * 对照 1.0 的 `app/middleware.js` 两行 koa-static（框架 public + 业务 public）。
   * 为什么不能延后到 useGlobalPipes 之后再挂：顺序无关紧要，但必须早于 listen()
   * —— listen 时 Nest 才注册自己的路由层，「先 static 后 router」才是 1.0 的顺序。
   *
   * 为什么不用 MiddlewareConsumer / ServeStaticModule：
   *   两者都会让静态请求先撞上路由层，目录请求被 301 加尾斜杠后
   *   又被全局 Filter 收成 200 + code:50000。详见 static.middleware.ts 注释。
   */
  ElpisModule.configureStatic(app);

  // 全局校验管道：一处注册，全项目的 @Query()/@Body() DTO 都受它管。
  app.useGlobalPipes(createElpisValidationPipe());

  /**
   * 全局异常过滤器 —— 对照 1.0 的 `app/middleware/error-handler.js`。
   *
   * 只兜「没人接住的 throw」，不影响控制器 return：
   *   return this.success(...) / this.fail(...) 是正常返回，根本不进 Filter。
   *
   * 需要注入 ConfigService（取 homePage 做 302 目标），而 Filter 是 new 出来的、
   * 不是容器托管的 Provider，所以用 `app.get(ConfigService)` 手动取一份传进去。
   * ConfigModule 声明了 global: true，这里一定能取到。
   *
   * 与 useGlobalPipes 的分工：
   *   Pipe   进门检查：参数不合规 → 抛 HttpException(body, 200) 带 code 442
   *   Filter 出口翻译：HttpException 原样放行；其余异常 → 200 + 50000
   * 两者靠「HttpException 放行」这条约定衔接，不会互相覆盖。
   */
  app.useGlobalFilters(new AllExceptionsFilter(app.get(ConfigService)));

  /**
   * 全局验签守卫 —— 对照 1.0 的 `app/middleware/api-sign-verify.js`。
   *
   * 位置对应关系（与 1.0 的中间件顺序一致）：
   *   1.0 : errorHandler → apiSignVerify → apiParamsVerify → projectHandler
   *   Nest: Guard(验签 445) → Pipe(参数 442) → 控制器 → Filter(兜底 50000)
   * 所以 445 一定先于 442 —— 没签名时不会先报参数错误。
   *
   * Guard 自己判断「是否 /api 开头」「是否命中白名单」，非 /api 请求直接放行，
   * 所以挂在全局是安全的（静态资源、页面路由都不受影响）。
   *
   * 与 442 一样，失败时抛的是 HttpException(body, 200)，
   * 由 AllExceptionsFilter 的 HttpException 分支原样放行 → HTTP 200 + code 445。
   */
  app.useGlobalGuards(new ApiSignGuard(app.get(ConfigService)));

  /**
   * 全局 proj_key 拦截器 —— 对照 1.0 的 `app/middleware/project-handler.js`。
   *
   * 执行顺序是固定的，不取决于注册先后：
   *   Middleware → Guard → Interceptor(前置) → Pipe → Controller → Interceptor(后置) → Filter
   * 所以「没签名 + 没 proj_key」先报 445，与 1.0 的
   *   apiSignVerify → apiParamsVerify → projectHandler
   * 一致；而「有签名 + 有 proj_key + 缺参数」才轮到 442。
   *
   * 它只处理 path 含 `/api/proj/` 的请求，其它路径原样放行 —— 挂全局是安全的。
   * 命中且缺头时抛 HttpException(body, 200)，由 AllExceptionsFilter 原样放行 → 200 + 446。
   */
  app.useGlobalInterceptors(new ProjKeyInterceptor());

  return app;
}

/**
 * bootstrap —— Nest 侧的启动入口，由 index.js 的 serverStart 调用。
 *
 * 对照 Koa 1.0 的 `elpis-core/index.js` 的 `start(options)`：
 *   Koa:  new Koa() → app.options = options → 7 个 loader → app.listen(port, host) → return app
 *   Nest: createElpisApp(options) → app.listen(port, host) → return app
 *
 * 为什么导出而不是自调用：
 *   契约是 `index.js` 里 `require('./dist/main').bootstrap(options)`。
 *   若本文件末尾直接 `bootstrap()`，index.js 再调一次就会起两个监听抢同一端口。
 */
export async function bootstrap(options: BootstrapOptions = {}) {
  const app = await createElpisApp(options);

  // 与 Koa 版一致：PORT 优先，缺省 8080；IP 缺省 0.0.0.0
  const port = Number(process.env.PORT ?? 8080);
  const host = process.env.IP ?? '0.0.0.0';

  await app.listen(port, host);
  console.log(`-- [elpis-nest] 服务已启动: http://${host}:${port}/ --`);

  return app;
}
