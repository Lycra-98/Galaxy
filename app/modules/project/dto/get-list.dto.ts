import { IsOptional, IsString } from 'class-validator';

/**
 * GET /api/project/list 的查询参数。
 *
 * 对照 Koa 1.0 的 `app/router-schema/project.js`：
 *   '/api/project/list': { get: { query: {
 *       type: 'object',
 *       properties: { proj_key: { type: 'string' } }
 *       // 没有 required —— 可选，不传就是全量
 *   } } }
 *
 * @IsOptional() 的语义：值为 undefined / null 时**跳过**其余校验器。
 *   所以三种情况：
 *     - 不传         → 跳过 → 通过 → service 收到 undefined → 返回全量
 *     - `?proj_key=demo` → 校验 string → 通过 → 只取 demo 所在模型
 *     - `?proj_key=`     → 空串是 string → 通过 → service 用 '' 做过滤键
 *   与 1.0 的 ajv 行为一致（ajv 里没写 required 就是可选，空串也合法）。
 *
 * 注意 @IsOptional 与 @IsString 的书写顺序不影响结果，
 * 但装饰器执行顺序是从下往上，可读性上把 @IsOptional 放上面更符合"先判断要不要校验"。
 */
export class GetListDto {
  /** 项目标识。可选：不传则取全量。 */
  @IsOptional()
  @IsString()
  proj_key?: string;
}
