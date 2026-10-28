/**
 * 成功响应的统一外壳 —— 字段顺序与 1.0 的 `ctx.body` 赋值顺序一致：
 *   ctx.body = { success: true, data, metadata }
 * 顺序不是洁癖：前端若有基于 JSON 文本的断言/快照，顺序变了就会判不等。
 */
export interface SuccessEnvelope<T> {
  success: true;
  data: T;
  metadata: Record<string, unknown>;
}

/**
 * 失败响应的统一外壳 —— 字段顺序同样是 1.0 的顺序：
 *   ctx.body = { success: false, message, code }
 * 注意 message 在 code 之前，别按习惯写成 code 在前。
 */
export interface FailEnvelope {
  success: false;
  message: string;
  code: number;
}

/**
 * BaseController —— 对照 Koa 1.0 的 `app/controller/base.js`。
 *
 * 1.0 的写法是「往 ctx 上写」：
 *   success(ctx, data, metadata) { ctx.status = 200; ctx.body = {...} }
 *   fail(ctx, message, code)     { ctx.body = {...} }
 * 也就是基类持有 ctx 的写权限 —— 谁都能在任意位置改响应。
 *
 * Nest 的改法：**不碰 ctx，只返回对象**。
 *   - 框架负责把返回值序列化成 JSON、负责 200 状态码
 *   - 控制器因此变成纯函数：入参 → 出参，可以脱离 HTTP 单测
 *   - 想改状态码/响应头时才显式用 @HttpCode / @Header / @Res，而不是默认就有权限
 *
 * 为什么方法用 protected 而不是 private：
 *   子类要调用 this.success(...) / this.fail(...)。
 *   private 在 TypeScript 里对子类不可见，编译期就报错。
 *   1.0 里它们是普通方法（等价于 public），protected 是最小可见性 ——
 *   既不暴露给外部调用方，又允许继承。
 */
export class BaseController {
  /**
   * API 处理成功时统一返回结构。
   *
   * @param data     响应数据。1.0 的默认值是 `{}`，这里保持一致 ——
   *                 注意 `data = {}` 与 `data?: T` 的区别：
   *                 前者会让空调用产生 `"data":{}`，后者会产生 `"data":undefined`
   *                 （JSON 里直接丢掉该字段）。为了逐字节等价，用默认 `{}`。
   * @param metadata 附加数据，默认 `{}`，同上。
   */
  protected success<T>(
    data: T = {} as T,
    metadata: Record<string, unknown> = {},
  ): SuccessEnvelope<T> {
    return {
      success: true,
      data,
      metadata,
    };
  }

  /**
   * API 处理失败时统一返回结构。
   *
   * @param message 错误信息
   * @param code    业务错误码（50000 / 442 / 445 / 446 等）
   *
   * 1.0 的 fail 没有设置 status，靠 Koa 的 body setter 把 404 顶成 200；
   * Nest 里返回对象天然就是 200，所以行为一致。
   */
  protected fail(message: string, code: number): FailEnvelope {
    return {
      success: false,
      message,
      code,
    };
  }
}
