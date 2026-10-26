/**
 * elpis-tpl-plugin —— 自研 Vite 插件，负责产出 .tpl
 *
 * 这是整条迁移链的关键机制（见 plan.md「关键机制」）：
 *   服务端渲染要的是 .tpl，不是 Vite 官方的 index.html。
 *   dev  阶段：写 9002 的绝对 URL（脚本在 Vite 内存里）
 *   prod 阶段：写构建产物的真实路径
 *
 * 当前状态：T1 只给最小插件对象，钩子留到 T2/T3。
 */
module.exports = {
    name: 'elpis-tpl-plugin'
};
