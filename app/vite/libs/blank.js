/**
 * 业务扩展位兜底模块（对照 app/webpack/libs/blank.js）
 *
 * ⚠️ 必须是 ESM `export default {}`，不能是 `module.exports = {}`。
 *
 * 原因（B.5-③）：引用它的是 ESM ——
 *     import BusinessComponentConfig from '$businessComponentConfig';
 * webpack 能做 CJS→ESM 互操作，所以 1.0 的 CJS 版没问题；
 * 但 Vite dev 走原生 ESM、不做互操作，业务仓一旦没提供那 5 个 *-config.js，
 * 就会抛 "does not provide an export named 'default'"，整个入口 module graph 崩掉 → 整页白屏。
 *
 * 注意：app/webpack/libs/blank.js 保持 CJS 不动（T1–T7 并存期两者互不影响，决策 D3）。
 */
export default {};
