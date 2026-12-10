import { IsString } from 'class-validator';

/**
 * GET /api/project 的查询参数。
 *
 * 对照 Koa 1.0 的 `app/router-schema/project.js`：
 *   '/api/project': { get: { query: {
 *       type: 'object',
 *       properties: { proj_key: { type: 'string' } },
 *       required: ['proj_key'],        // ← 必填
 *   } } }
 * 由 `app/middleware/api-params-verify.js` 用 ajv 校验，失败返回 HTTP 200 + code 442。
 *
 * 为什么字段名直接叫 `proj_key`（下划线）而不是 `projKey`：
 *   查询串里的键就是 `proj_key`。DTO 属性同名时 class-transformer 直接按名匹配，
 *   不需要额外的 @Expose({ name: 'proj_key' }) 或自定义命名策略。
 *   换成驼峰就必须加一层改名映射 —— 多一个可能出错的地方，收益只是"看着像 TS"。
 *
 * 为什么只写 @IsString()、不加 @IsNotEmpty()：
 *   1.0 的 schema 只声明 `type: 'string'` + `required`，语义是
 *      「**必须有这个参数**，且是字符串」，并不限制空串。
 *   所以：
 *     - 不传               → undefined，不是 string → 442（与 1.0 的 required 对应）
 *     - `?proj_key=`       → 空串，是 string     → 通过校验 → 控制器拿 '' → service 取不到 → 50000
 *   这与 1.0 逐条对得上。如果加了 @IsNotEmpty()，第二种会变成 442 —— 那是**行为变更**。
 *
 * 为什么是 class 不是 interface：
 *   interface 编译后就没了，运行时拿不到元数据，ValidationPipe 无从校验。
 */
export class GetProjectDto {
  /** 项目标识。必填（由 @IsString 对 undefined 不成立来保证"必填"）。 */
  @IsString()
  proj_key!: string;
}
