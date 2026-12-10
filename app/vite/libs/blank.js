/**
 * 业务扩展位兜底模块
 *
 * ⚠️ 必须是 ESM `export default {}`，不能写成 `module.exports = {}`。
 *
 * 原因：引用它的是 ESM 语法 ——
 *     import BusinessComponentConfig from '$businessComponentConfig';
 * webpack 能做 CJS→ESM 互操作，所以老写法没问题；
 * 但 Vite 的 dev 走原生 ESM、不做互操作，业务仓一旦没提供那 5 个 *-config.js，
 * 就会抛 "does not provide an export named 'default'"，整个入口 module graph 崩掉
 * → 整页白屏。
 */
export default {};
