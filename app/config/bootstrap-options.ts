/**
 * serverStart(options) 的入参形状。
 *
 * 对照 Koa 1.0：`elpis-core/index.js` 里 `start(options = {})` 的注释写着
 *   options = { name /* 项目名称 *\/, homePage /* 项目首页 *\/ }
 * 也就是业务仓 `server.js` 里传的那两个字段。
 *
 * 这里的 index signature 不是为了鼓励乱传字段，而是因为
 * **options 会整体并入配置**（合并顺序的最后一位），
 * 业务可能顺手带自己的配置项（例如 db、自定义开关）。
 * 1.0 里这些字段同样会落到 `app.config` 上，行为保持一致。
 */
export interface BootstrapOptions {
  /** 项目名称 —— 页面标题、日志标识用。 */
  name?: string;

  /** 项目首页 —— 路由兜底（找不到页面时跳这里）用。 */
  homePage?: string;

  /** 其余字段原样并入配置，与 1.0 的 `app.config` 语义一致。 */
  [key: string]: unknown;
}

/**
 * 注入令牌。
 *
 * 为什么需要它：`ConfigModule.register(options)` 是**动态模块**，
 * options 是运行期才确定的值，容器没法靠类型推断出「这个参数该注入哪个值」。
 * 所以先用一个令牌把这个值登记成 provider：
 *   { provide: BOOTSTRAP_OPTIONS, useValue: options }
 * 再在 ConfigService 构造器上用 @Inject(BOOTSTRAP_OPTIONS) 取出来。
 *
 * 用 Symbol 而不是字符串 'BOOTSTRAP_OPTIONS'：Symbol 天然唯一，
 * 不会和别处同名令牌撞车；字符串令牌在多人协作里很容易重名。
 */
export const BOOTSTRAP_OPTIONS = Symbol('BOOTSTRAP_OPTIONS');
