/**
 * Vite 基础配置（对照 app/webpack/config/webpack.base.js）
 *
 * 已实现：
 *   scanEntries()  扫两棵入口树，merge 成 allEntries（业务同名覆盖框架）
 *   baseConfig     rollupOptions.input · 18 条 alias · extensions · dedupe
 *
 * 注：用 module.exports 而非 ESM export —— 本文件不由 Vite 的配置文件加载器读取
 *     （dev.js 走 createServer(inlineConfig) 直接传对象），所以 CJS 完全可行。
 *     唯一必须 ESM 的是 libs/blank.js（被业务源码 import 消费，见该文件注释）。
 */
const fs = require('fs');
const glob = require('glob');
const path = require('path');

// @vitejs/plugin-vue 是 ESM 包；Node 22.12+ 的 require(ESM) 能拿到，
// 但不同版本可能给到命名空间对象，这里统一取 default。
const vuePluginModule = require('@vitejs/plugin-vue');
const vuePlugin = typeof vuePluginModule === 'function'
    ? vuePluginModule
    : vuePluginModule.default;

const { sep } = path;

// 框架自己的 pages 根目录
const elpisPages = path.resolve(__dirname, `..${sep}..${sep}pages`);

// 业务扩展位缺失时的兜底模块（ESM，见 libs/blank.js）
const blankModulePath = path.resolve(__dirname, `..${sep}libs${sep}blank.js`);

/**
 * 业务扩展位解析：业务仓提供了就用业务的，否则回落到 blank.js
 * @param {string} relPath 相对业务仓 cwd 的路径
 * @returns {string} 绝对路径
 */
function businessOrBlank(relPath) {
    const target = path.resolve(process.cwd(), relPath);
    return fs.existsSync(target) ? target : blankModulePath;
}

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
 * 顺序很重要：先框架、后业务，同名入口由业务覆盖框架（决策 D2）。
 *
 * windowsPathsNoEscape 不能省：glob v8 在 Windows 上默认把 \ 当转义符，
 * 用 path.resolve 拼出来的反斜杠 pattern 会匹配到 0 个文件。
 *
 * @returns {object} allEntries
 */
function scanEntries() {
    // 框架自己的入口
    const elpisEntryList = path.resolve(__dirname, `..${sep}..${sep}pages${sep}**${sep}entry.*.js`);
    glob.sync(elpisEntryList, { windowsPathsNoEscape: true }).forEach(handleFile);

    // 业务仓的入口（同名覆盖框架）
    const businessEntryList = path.resolve(process.cwd(), `.${sep}app${sep}pages${sep}**${sep}entry.*.js`);
    glob.sync(businessEntryList, { windowsPathsNoEscape: true }).forEach(handleFile);

    return allEntries;
}

/**
 * alias —— 与 webpack 侧一字不差（稳定面 #10）
 *
 * 18 条 = 1 条 vue + 12 条 $elpis* + 5 个业务扩展位
 * 注意：不含 4 条 @babel/runtime/*。本仓没装 @babel/runtime，
 *      加上去 require.resolve 会直接抛错（webpack 侧同样没有这 4 条）。
 */
const alias = {
    vue: require.resolve('vue'),

    $elpisPages: elpisPages,
    $elpisCommon: path.resolve(elpisPages, 'common'),
    $elpisCurl: path.resolve(elpisPages, `common${sep}curl.js`),
    $elpisUtils: path.resolve(elpisPages, `common${sep}utils.js`),
    $elpisWidgets: path.resolve(elpisPages, 'widgets'),
    $elpisHeaderContainer: path.resolve(elpisPages, `widgets${sep}header-container${sep}header-container.vue`),
    $elpisSiderContainer: path.resolve(elpisPages, `widgets${sep}sider-container${sep}sider-container.vue`),
    $elpisSchemaTable: path.resolve(elpisPages, `widgets${sep}schema-table${sep}schema-table.vue`),
    $elpisSchemaForm: path.resolve(elpisPages, `widgets${sep}schema-form${sep}schema-form.vue`),
    $elpisSchemaSearchBar: path.resolve(elpisPages, `widgets${sep}schema-search-bar${sep}schema-search-bar.vue`),
    $elpisStore: path.resolve(elpisPages, 'store'),
    $elpisBoot: path.resolve(elpisPages, `boot.js`),

    // 5 个业务扩展位（业务仓提供则覆盖，否则 blank.js）
    $businessDashboardRouterConfig: businessOrBlank(`.${sep}app${sep}pages${sep}dashboard${sep}router.js`),
    $businessComponentConfig: businessOrBlank(`.${sep}app${sep}pages${sep}dashboard${sep}complex-view${sep}schema-view${sep}components${sep}component-config.js`),
    $businessFormItemConfig: businessOrBlank(`.${sep}app${sep}pages${sep}widgets${sep}schema-form${sep}form-item-config.js`),
    $businessSearchItemConfig: businessOrBlank(`.${sep}app${sep}pages${sep}widgets${sep}schema-search-bar${sep}search-item-config.js`),
    // 注意 part1 原拼写就是 bussiness（多一个 s），改了就失效
    $bussinessHeaderConfig: businessOrBlank(`.${sep}app${sep}pages${sep}widgets${sep}header-container${sep}header-config.js`)
};

// 模块加载时即扫描（webpack 侧同样在模块顶层完成扫描）
scanEntries();

const baseConfig = {
    // 插件：Vue SFC 编译。elpis-tpl-plugin 由 dev.js / prod.js 各自追加，
    // 因为它需要知道自己跑在 dev 还是 prod（写不同形态的 .tpl）
    plugins: [vuePlugin()],

    resolve: {
        alias,

        // 取并集：webpack 的 4 个 + Vite 默认里必需的 .mjs / .json
        // 注意显式设 extensions 会完全覆盖 Vite 默认值，只写 4 个会丢掉 .json
        //（element-plus / moment 都 import .json）与 .mjs
        extensions: ['.js', '.vue', '.less', '.css', '.mjs', '.json'],

        // Vite 需要显式 dedupe；webpack 靠 alias.vue = require.resolve('vue') 就够了（B.1#15）
        dedupe: ['vue', 'element-plus']
    },

    build: {
        rollupOptions: {
            // 多入口：rollup 按 key 作为 chunk 名（entry.dashboard / entry.login ...）
            input: allEntries
        }
    }
};

module.exports = {
    allEntries,
    alias,
    baseConfig,
    scanEntries,
    blankModulePath
};
