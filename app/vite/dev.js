/**
 * Vite 开发服务器入口（对照 app/webpack/dev.js）
 *
 * 最终形态：vite.createServer() 起 9002，由 elpis-tpl-plugin 把 .tpl 写盘，
 *           JS/CSS 留在 Vite 内存里由 9002 提供，8080 的 Koa 只负责渲染页面。
 *
 * 当前状态：T1 空壳，只保证能被 require。
 */
module.exports = () => {
    console.log('[vite] dev server placeholder');
};
