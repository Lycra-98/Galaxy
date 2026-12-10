import { IsOptional, IsString } from 'class-validator';

/**
 * 分页查询的公共 DTO —— 「为 project 以外将迁移的 API 预留 DTO 模式」的落点。
 *
 * 迁移时要迁的 list 接口（1.0 的 router-schema 实证）：
 *   GET /api/proj/product/list   name / status / page / size      —— 全 string
 *   GET /api/proj/user/list      username / role / status / page / size —— 全 string
 * 它们共同的部分就是 page / size，且**必须声明成 string**。
 *
 * ────────────────────────────────────────────────────────────────
 * 三类参数怎么建 DTO（照着写即可）
 * ────────────────────────────────────────────────────────────────
 *
 * 【A】query —— 一律 string
 *   1.0 的 schema 注释原话：
 *     「query 里的值都是字符串，所以 id/page/size 要声明成 string，
 *       声明成 number 会被 Ajv 直接判失败（442）」
 *   所以 query 参数只用 @IsString()，不要用 @IsNumber()。
 *
 * 【B】body —— 按 JSON 的真实类型声明
 *   1.0 里 body 的数字字段确实是 number：
 *     POST   /api/proj/product   { name: string, price: number, status: string }
 *     PUT    /api/proj/product   { id: number, name, price, status }
 *     DELETE /api/proj/product   { id: number }
 *     PUT    /api/proj/user      { id: number, ... }
 *   所以 body 的 id / price 用 @IsNumber()。
 *
 *   ⚠️ 关键：**不要让 ValidationPipe 做隐式类型转换**。
 *      ajv（1.0）默认不 coerce —— 传 `{"id": "1"}` 会判 `should be number` → 442。
 *      如果开了 class-transformer 的 enableImplicitConversion，
 *      "1" 会被转成 1 然后放行 —— 那是**放宽**校验，与 1.0 不一致。
 *      所以 src/main.ts 里显式写了 `enableImplicitConversion: false`。
 *
 * 【C】header —— 需要时用 @Headers() + DTO
 *   1.0 的 schema 支持 `headers` 分组（api-params-verify.js:34 先校验 headers）。
 *   当前 project 的 schema 没用 headers，所以框架侧还没建对应的 DTO。
 *   将来某个接口要校验自定义头时，写一个 DTO 用 @Headers() 接：
 *     @Get('xxx')
 *     handler(@Headers() headers: SomeHeadersDto) { ... }
 *   注意 `s_t` / `s_sign` 已经由 ApiSignGuard 负责，不要在 DTO 里重复声明，
 *   否则等于两套机制校验同一件事。
 *
 * ────────────────────────────────────────────────────────────────
 * 什么时候用 @IsOptional
 * ────────────────────────────────────────────────────────────────
 *   1.0 的 schema 里写了 `required: [...]` 的才是必填，没写 required 的一律可选。
 *   对照现存的四份 schema：
 *     必填：/api/project 的 proj_key、/api/proj/product 的 id(name)、
 *           /api/proj/user 的 username/id、/api/auth/login 的 username/password
 *     可选：所有 list 接口的过滤字段与分页字段
 *   写成可选时用 @IsOptional()，它会让值为 undefined/null 时跳过后续校验器。
 *
 * ────────────────────────────────────────────────────────────────
 * 校验失败长什么样（与 1.0 一致）
 * ────────────────────────────────────────────────────────────────
 *   HTTP 200
 *   { success: false,
 *     message: "request validate fail: data/proj_key should be string",
 *     code: 442 }
 *   message 由 src/common/pipes/format-validation-errors.ts 生成，
 *   风格与 1.0 的 ajv.errorsText 相同（且**只报第一条**，因为 ajv 默认 allErrors:false）。
 */
export class ListQueryDto {
  /** 页码。1.0 里是 string（`page: { type: 'string' }`），不要改成 number。 */
  @IsOptional()
  @IsString()
  page?: string;

  /** 每页条数。同上，string。 */
  @IsOptional()
  @IsString()
  size?: string;
}
