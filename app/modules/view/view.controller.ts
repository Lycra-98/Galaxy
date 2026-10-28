import { Controller, Get, Param, Query, Res } from '@nestjs/common';
import path from 'path';
import nunjucks from 'nunjucks';
import { ConfigService } from '../../config/config.service';
import { LoggerProvider } from '../../extend/logger.provider';

/** 只用到这三个方法，给最小接口，避免为此装 @types/express。 */
interface ExpressLikeResponse {
  status(code: number): ExpressLikeResponse;
  type(contentType: string): ExpressLikeResponse;
  send(body: string): void;
}

/**
 * ViewController —— 对照 Koa 1.0 的 `app/controller/view.js` + `app/router/view.js`。
 *
 * 1.0 的控制器（22 行）核心就一句：
 *   await ctx.render(`dist/entry.${ctx.params.page}`, {
 *     projKey: ctx.query?.proj_key,
 *     name: app.options?.name,
 *     env: app.env.get(),
 *     options: JSON.stringify(app.options),
 *   });
 *
 * 1.0 的路由同时挂两条：
 *   router.get(['/view/:page', '/view/:page/(.*)'], renderPage)
 * 为什么两条：前端用 history 路由，刷新时路径是多段的
 *   /view/dashboard          → 第一段是页面名
 *   /view/dashboard/schema   → 后面那段给前端路由，服务端不解析
 *
 * ── 路由写法（坑最深的一处）──
 * Nest 里挂成：
 *   @Get([':page', ':page/{*path}'])
 *
 * 三个错误写法都会炸，而且症状不同：
 *   ① @Get(':page/*')        —— Express 5（path-to-regexp v8）不接受匿名 `*`，
 *                               启动就报 Missing parameter name
 *   ② @Get(':page') 上面再叠一条 @Get(':page/*')
 *                            —— Nest 同一个方法上**后一个覆盖前一个**，
 *                               最终只剩 `:page`：/view/dashboard 能开，
 *                               /view/dashboard/schema 直接 50000
 *   ③ @Get(':page/{*path}') 单独一条 —— /view/dashboard（不带尾段）匹配不上
 * 所以必须是**一条装饰器 + 路径数组**，两条路由挂同一个方法。
 *
 * ── 模板 ──
 * 读 process.cwd()/app/public/dist/entry.{page}.tpl
 * （1.0 是 nunjucks 配置 path = cwd/app/public、ext = 'tpl'，
 *  `ctx.render('dist/entry.dashboard')` 就解析成这个文件）
 *
 * 模板变量严格对齐 1.0 的四个，不多不少：
 *   projKey ← query.proj_key
 *   name    ← ConfigService.get('name')      （1.0 是 app.options.name）
 *   env     ← process.env._ENV ?? 'local'    （1.0 是 app.env.get()）
 *   options ← JSON.stringify(启动参数)        （1.0 是 JSON.stringify(app.options)）
 *
 * 模板不存在时：nunjucks 抛的 message 里含 `template not found`，
 * 全局 AllExceptionsFilter 会据此 302 回 homePage —— 与 1.0 的 error-handler 一致。
 * 所以这里**不要**自己 try/catch，让异常冒上去。
 */
@Controller('view')
export class ViewController {
  /** nunjucks 环境：构造一次复用。配置项对齐 1.0 的 koa-nunjucks-2 设置。 */
  private readonly nunjucksEnv: nunjucks.Environment;

  constructor(
    private readonly configService: ConfigService,
    private readonly loggerProvider: LoggerProvider,
  ) {
    this.nunjucksEnv = new nunjucks.Environment(
      new nunjucks.FileSystemLoader(
        // 1.0 的 path 是 cwd/app/public，模板名再拼 dist/entry.xxx.tpl
        path.resolve(process.cwd(), 'app', 'public'),
        {
          // 与 1.0 的 nunjucksConfig.noCache = true 一致：开发期改模板立即生效
          noCache: true,
        },
      ),
      {
        // 与 1.0 的 trimBlocks = true 一致：块级标签占的白行会被吃掉
        trimBlocks: true,
      },
    );
  }

  /**
   * GET /view/:page  +  GET /view/:page/{任意后续段}
   *
   * `@Param('page')` 只取第一段；`{*path}` 后面的内容**故意不取** ——
   * 那是前端路由的一部分，服务端不解析（1.0 也没解析）。
   */
  @Get([':page', ':page/{*path}'])
  async renderPage(
    @Param('page') page: string,
    @Query('proj_key') projKey: string | undefined,
    @Res() res: ExpressLikeResponse,
  ): Promise<void> {
    this.loggerProvider.info(
      `[ViewController] page=${page} projKey=${projKey ?? '(none)'}`,
    );

    const templateName = `dist/entry.${page}.tpl`;

    const html = this.nunjucksEnv.render(templateName, {
      // proj_key 必须注入模板：前端 window.projKey 靠它，
      // 缺了会让 /api/proj/* 的请求拿不到 proj_key 头，直接 446
      projKey,
      // 1.0 是 app.options?.name；options 已 merge 进配置，这里走 get('name')
      name: this.configService.get<string>('name'),
      // 1.0 是 app.env.get() —— 即 process.env._ENV ?? 'local'
      env: this.configService.getEnv(),
      // 1.0 是 JSON.stringify(app.options)：必须是**原始 options**，
      // 不能用 get('name')/all() 拼，否则会把业务配置一起吐给浏览器
      options: JSON.stringify(this.configService.getBootstrapOptions()),
    });

    // 1.0 的 ctx.render 等价于：状态 200 + text/html + body
    res.status(200).type('text/html').send(html);
  }
}
