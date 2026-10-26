/**
 * 业务扩展位兜底模块（对照 app/webpack/libs/blank.js）
 *
 * 业务仓没提供对应的 *-config.js 时，alias 会指向这里。
 * 必须是空对象：前端代码判 typeof xxx === 'function' / xxx?.field 都不会炸。
 */
module.exports = {};
