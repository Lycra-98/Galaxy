import type { ValidationError } from 'class-validator';

/**
 * 把 class-validator 的错误翻译成 **ajv 风格的文案**，与 1.0 的 442 message 逐字对齐。
 *
 * 为什么需要这一层：1.0 的 `api-params-verify.js:65` 是
 *   message: `request validate fail: ${ajv.errorsText(validate.errors)}`
 * ajv 的 errorsText 输出的是它自己的语汇，例如：
 *   缺必填     → `data should have required property 'proj_key'`
 *   类型不符   → `data.proj_key should be string`
 *   数组长度   → `data.items should NOT have fewer than 1 items`
 * 而 class-validator 默认给的是人话：`proj_key must be a string`。
 * 两者前缀相同、后缀不同 —— 前端若做文案断言就判不等。这层负责把差距抹平。
 *
 * 另一个必须对齐的点：**只报第一个错误**。
 *   `new Ajv()` 的默认是 `allErrors: false`，所以 1.0 的 message 里永远只有一条。
 *   这里同样只取第一条（并在 ValidationPipe 里配 `stopAtFirstError: true`
 *   减少无谓计算，两者目标一致）。
 */

/** class-validator 的类型类约束 → ajv 里的类型名。 */
const TYPE_CONSTRAINT_TO_AJV: Record<string, string> = {
  isString: 'string',
  isNumber: 'number',
  isInt: 'integer',
  isBoolean: 'boolean',
  isArray: 'array',
  isObject: 'object',
  isDate: 'string',
};

/** 摊平嵌套错误，并带上属性路径（ajv v6 用 `.` 分隔）。 */
interface FlatError {
  property: string;
  path: string;
  error: ValidationError;
}

function flatten(errors: ValidationError[], parentPath = ''): FlatError[] {
  const flat: FlatError[] = [];

  for (const error of errors) {
    const path = parentPath ? `${parentPath}.${error.property}` : error.property;
    const hasConstraints = Object.keys(error.constraints ?? {}).length > 0;
    const hasChildren = (error.children?.length ?? 0) > 0;

    /**
     * 只在「这条错误自己带了约束」时才算一条错误。
     *
     * 原因：嵌套校验失败时，class-validator 会产出两层——
     *   父级 { property: 'items', constraints: {}, children: [...] }   ← 只是个包装
     *   子级 { property: 'id', constraints: { isNumber } }            ← 真正的问题
     * 如果无脑把父级也 push 进去，取第一条就会拿到包装层，输出变成
     *   `data.items is invalid`（没有信息量），而正确结果应该是
     *   `data.items.id should be number`。
     *
     * 既无约束又无子节点的情况仍然保留（极少数自定义校验器会这样），
     * 否则会静默丢失错误。
     */
    if (hasConstraints || !hasChildren) {
      flat.push({ property: error.property, path, error });
    }

    if (hasChildren) {
      flat.push(...flatten(error.children as ValidationError[], path));
    }
  }

  return flat;
}

/**
 * 生成与 ajv.errorsText 同风格的**单条**错误描述。
 *
 * 缺值 vs 类型错：ajv 把这两件事分开报（`required` 与 `type` 是两个关键字），
 * 所以文案也不同。这里用 `value === undefined` 判断"属性压根没给"，
 * 归到 required 那一类；否则按类型约束报 `should be xxx`。
 */
export function formatAjvLikeMessage(errors: ValidationError[]): string {
  const flat = flatten(errors);
  const first = flat[0];

  if (!first) {
    // 理论上不会走到：exceptionFactory 只在有错误时被调用
    return 'validation failed';
  }

  const { property, path, error } = first;
  const constraintKeys = Object.keys(error.constraints ?? {});

  // ① 值缺失 → 对齐 ajv 的 required 文案
  //    注意 ajv 报的是**顶层**对象缺属性，所以这里用 `data` 而不是 `data.x`。
  if (error.value === undefined) {
    return `data should have required property '${property}'`;
  }

  // ② 类型不符 → 对齐 ajv 的 type 文案
  for (const key of constraintKeys) {
    const ajvType = TYPE_CONSTRAINT_TO_AJV[key];
    if (ajvType) {
      return `data.${path} should be ${ajvType}`;
    }
  }

  // ③ 其余约束（minLength / pattern / enum 等）没有一一对应的 ajv 文案，
  //    退回 class-validator 的默认 message，并补上路径便于定位。
  const fallback = constraintKeys
    .map((key) => error.constraints?.[key])
    .filter((msg): msg is string => typeof msg === 'string' && msg.length > 0);

  return fallback.length > 0
    ? `data.${path} ${fallback[0]}`
    : `data.${path} is invalid`;
}

/**
 * 除 ajv.errorsText 风格的那一条之外，其余错误也想保留时用它（调试用）。
 * 生产路径只用上面那个单条版本 —— 与 1.0 保持一致。
 */
export function formatAllMessages(errors: ValidationError[]): string[] {
  return flatten(errors).map((item) => {
    const constraintKeys = Object.keys(item.error.constraints ?? {});
    if (item.error.value === undefined) {
      return `data should have required property '${item.property}'`;
    }
    for (const key of constraintKeys) {
      const ajvType = TYPE_CONSTRAINT_TO_AJV[key];
      if (ajvType) {
        return `data.${item.path} should be ${ajvType}`;
      }
    }
    return `data.${item.path} is invalid`;
  });
}
