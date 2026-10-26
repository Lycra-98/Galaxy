/**
 * Vite 基础配置（对照 app/webpack/config/webpack.base.js）
 *
 * 本步（T1 · 扫入口）已实现：
 *   scanEntries()  扫两棵入口树，merge 成 allEntries
 *   baseConfig.build.rollupOptions.input = allEntries
 *
 * 尚未做（留给后续任务）：
 *   alias（$elpis* / $business*）对齐、resolve.dedupe、Vue/Less 插件、elpis-tpl-plugin 接入
 *
 * 注：用 module.exports 而非 ESM export，因为 package.json 没有 "type": "module"，
 *     ESM 语法会让 require 直接抛 SyntaxError。
 */
const glob = require('glob');
const path = require('path');

// 入口表：{ entryName: 绝对路径 }
const allEntries = {};

/**
 * 单个入口文件 → allEntries
 * @param {string} file 入口文件的绝对路径
 */
function handleFile(file) {
    // app/pages/dashboard/entry.dashboard.js => entry.dashboard
    const entryName = path.basename(file, '.js');
    allEntries[entryName] = path.resolve(file);
}

/**
 * 扫两棵入口树：
 *   ① 框架自己的 pages：path.resolve(__dirname, '../../pages/**\/entry.*.js')
 *   ② 业务仓的 pages：  path.resolve(process.cwd(), './app/pages/**\/entry.*.js')
 *
 * 顺序很重要：先框架、后业务，同名入口由业务覆盖框架
 *（与 webpack 侧 Map.set 的覆盖语义一致）。
 *
 * windowsPathsNoEscape 不能省：glob v8 在 Windows 上默认把 \ 当转义符，
 * 用 path.resolve 拼出来的反斜杠 pattern 会匹配到 0 个文件。
 *
 * @returns {object} allEntries
 */
function scanEntries() {
    // 框架自己的入口
    const elpisEntryList = path.resolve(__dirname, '../../pages/**/entry.*.js');
    glob.sync(elpisEntryList, { windowsPathsNoEscape: true }).forEach(handleFile);

    // 业务仓的入口（同名覆盖框架）
    const businessEntryList = path.resolve(process.cwd(), './app/pages/**/entry.*.js');
    glob.sync(businessEntryList, { windowsPathsNoEscape: true }).forEach(handleFile);

    return allEntries;
}

// 模块加载时即扫描：webpack 侧同样是在模块顶层完成扫描，
// 只要 dev.js / prod.js 是「被调用时」才 require 本文件，cwd 就是业务仓根目录。
scanEntries();

const baseConfig = {
    build: {
        rollupOptions: {
            // 多入口：rollup 按 key 作为 chunk 名（entry.dashboard / entry.login ...）
            input: allEntries
        }
    }
};

module.exports = {
    allEntries,
    baseConfig
};
