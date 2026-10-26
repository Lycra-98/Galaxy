const fs = require('fs');
const glob = require('glob');
const path = require('path');
const webpack = require('webpack');
const { VueLoaderPlugin } = require('vue-loader');
const HtmlWebpackPlugin = require('html-webpack-plugin');

// 动态构造 pageEntries 和 htmlWebpackPluginList
const pageEntries = {};
const htmlWebpackPluginList = [];

// 扫两棵入口树：框架自己的 pages + 业务仓的 pages
//   框架树：path.resolve(__dirname, '../../pages/**/entry.*.js')
//   业务树：path.resolve(process.cwd(), './app/pages/**/entry.*.js')
//
// 用 Map 按「入口名」去重，保证两点：
//   ① 同名入口 → 业务覆盖框架（与 part1 的 Object.assign 语义一致）
//   ② 每个入口名只生成一个 HtmlWebpackPlugin
//      —— 否则两棵树指向同一目录时，同一个 .tpl 会被两个插件实例写，
//         webpack 会报 "Conflict: Multiple chunks emit assets to the same filename"
const entryMap = new Map();

// 框架自己的入口
const elpisEntryList = path.resolve(__dirname, '../../pages/**/entry.*.js');
glob.sync(elpisEntryList, { windowsPathsNoEscape: true }).forEach(file => {
    entryMap.set(path.basename(file, '.js'), file);
});

// 业务仓的入口（同名覆盖框架）
const businessEntryList = path.resolve(process.cwd(), './app/pages/**/entry.*.js');
glob.sync(businessEntryList, { windowsPathsNoEscape: true }).forEach(file => {
    entryMap.set(path.basename(file, '.js'), file);
});

// 模板来源：业务仓有就用业务仓的（可覆盖），否则用框架自带的
// 注意这里不能用 process.cwd()：框架被独立业务仓引用时，
// cwd 是业务仓，那里不一定有 app/view/entry.tpl
const businessEntryTpl = path.resolve(process.cwd(), './app/view/entry.tpl');
const elpisEntryTpl = path.resolve(__dirname, '../../view/entry.tpl');
const entryTplPath = fs.existsSync(businessEntryTpl) ? businessEntryTpl : elpisEntryTpl;

entryMap.forEach((file, entryName) => {
    // 构造entry
    pageEntries[entryName] = file;
    // 构造最终渲染的页面文件
    htmlWebpackPluginList.push(
        // html-webpack-plugin 辅助注入打包后的 bundle文件到epl文件中
        new HtmlWebpackPlugin({
            // 产物（最终模板）输出路径
            filename: path.resolve(process.cwd(), './app/public/dist/', `${entryName}.tpl`),
            // 指定要使用的模版文件
            template: entryTplPath,
            // 要注入的代码块
            chunks: [entryName]
        }),
    );
});

/**
 * webpack 基础配置
 */
module.exports = {
    // 入口配置
    entry: pageEntries,
    // 模块解析配置(决定了要加载解析哪些模块，以及用什么方式去解析)
    module: {
        rules: [{
            test: /\.vue$/,
            use: {
                loader: 'vue-loader'
            }
        },
        // 去掉babel，项目中已经使用了vue3，不需要支持老的浏览器使用babel进行语法降级，去掉之后能提升构建速度缩小打包产物
        // {
        //     test: /\.js$/,
        //     include: [
        //         // 只对业务代码进行 babel，加快webpack打包速度
        //         path.resolve(process.cwd(), './app/pages')
        //     ],
        //     use: {
        //         loader: 'babel-loader'
        //     }
        // }, 
        {
            test: /\.(png|jpe?g|gif)(\?.+)?$/,
            // webpack5 自带asset/resource解析资源
            type: 'asset/resource',
            generator: {
                // 通过import引入的资源文件最后会被输出到的文件路径,output.path下
                filename: 'images/[name]_[hash:8][ext]'
            }
            // use: {
            //     loader: 'url-loader',
            //     options: {
            //         limit: 300,
            //         esModule: false
            //     }
            // }
        }, {
            test: /\.(eot|svg|ttf|woff|woff2)(\?\S*)?$/,
            type: 'asset/resource',
            generator: {
                // 通过import引入的资源文件最后会被输出到的文件路径,output.path下
                filename: 'fonts/[name]_[hash:8][ext]'
            }
        }]
    },
    // 产物输出路径，因为开发和生产环境输出不一致，所以在各自环境中自行配置
    output: {},
    // 配置模块解析的具体行为(定义webpack在打包时,如何找到并解析具体模块的路径)
    resolve: {
        extensions: ['.js', '.vue', '.less', '.css'],
        alias: (() => {
            const aliasMap = {};
            // 5 个业务扩展位的兜底模块：业务仓没提供文件时就加载它（module.exports = {}）
            const blankModulePath = path.resolve(__dirname, '../libs/blank.js');

            // dashboard 路由扩展配置
            const businessDashboardRouterConfig = path.resolve(process.cwd(), './app/pages/dashboard/router.js');
            aliasMap['$businessDashboardRouterConfig'] = fs.existsSync(businessDashboardRouterConfig) ? businessDashboardRouterConfig : blankModulePath;

            // schema-view 动态组件扩展配置
            const businessComponentConfig = path.resolve(process.cwd(), './app/pages/dashboard/complex-view/schema-view/components/component-config.js');
            aliasMap['$businessComponentConfig'] = fs.existsSync(businessComponentConfig) ? businessComponentConfig : blankModulePath;

            // schema-form 控件扩展配置
            const businessFormItemConfig = path.resolve(process.cwd(), './app/pages/widgets/schema-form/form-item-config.js');
            aliasMap['$businessFormItemConfig'] = fs.existsSync(businessFormItemConfig) ? businessFormItemConfig : blankModulePath;

            // schema-search-bar 控件扩展配置
            const businessSearchItemConfig = path.resolve(process.cwd(), './app/pages/widgets/schema-search-bar/search-item-config.js');
            aliasMap['$businessSearchItemConfig'] = fs.existsSync(businessSearchItemConfig) ? businessSearchItemConfig : blankModulePath;

            // header-container 扩展配置（注意 part1 原拼写就是 bussiness，多一个 s，改了就失效）
            const bussinessHeaderConfig = path.resolve(process.cwd(), './app/pages/widgets/header-container/header-config.js');
            aliasMap['$bussinessHeaderConfig'] = fs.existsSync(bussinessHeaderConfig) ? bussinessHeaderConfig : blankModulePath;

            // 框架自己的资源必须用 __dirname 定位，不能用 process.cwd()：
            // 框架被独立业务仓引用时，cwd 是业务仓，那里没有 app/pages
            const elpisPages = path.resolve(__dirname, '../../pages');

            return {
                'vue': require.resolve('vue'),
                // 说明：part1 还有 4 条 @babel/runtime/* 的 alias，
                // 本项目已去掉 babel（上面 babel-loader 规则被注释掉），且没装 @babel/runtime，
                // 加进来只会在 require.resolve 时直接抛错，所以不引入。
                $elpisPages: elpisPages,
                $elpisCommon: path.resolve(elpisPages, 'common'),
                $elpisCurl: path.resolve(elpisPages, 'common/curl.js'),
                $elpisUtils: path.resolve(elpisPages, 'common/utils.js'),
                $elpisWidgets: path.resolve(elpisPages, 'widgets'),
                $elpisHeaderContainer: path.resolve(elpisPages, 'widgets/header-container/header-container.vue'),
                $elpisSiderContainer: path.resolve(elpisPages, 'widgets/sider-container/sider-container.vue'),
                $elpisSchemaTable: path.resolve(elpisPages, 'widgets/schema-table/schema-table.vue'),
                $elpisSchemaForm: path.resolve(elpisPages, 'widgets/schema-form/schema-form.vue'),
                $elpisSchemaSearchBar: path.resolve(elpisPages, 'widgets/schema-search-bar/schema-search-bar.vue'),
                $elpisStore: path.resolve(elpisPages, 'store'),
                $elpisBoot: path.resolve(elpisPages, 'boot.js'),
                ...aliasMap
            }
        })()
    },
    // 配置webpack插件
    plugins: [
        // 处理.vue文件这个插件是必须的
        // 它的职能是在使用vue-loader的时候如果有匹配/\.js$/ 、/\.css$/的规则，就会将其克隆一份并应用到.vue文件里的script标签和style标签内。
        // 例如，如果有一条匹配规则 /\.js$/ 的规则，那么他将会应用到.vue文件中的<script>板块中 
        new VueLoaderPlugin(),
        // 把第三方库暴露到 window context 下
        // ⚠️ axios 必须留：app/pages/common/curl.js 里直接用全局 axios，没有 import
        //    （part1 原样如此，去掉这行 curl.js 会在运行时报 axios is not defined）
        //
        // ⚠️ 必须写成 ['axios', 'default']：
        //    axios 1.x 有 "module" 字段指向 ESM 产物，webpack 会优先解析到它，
        //    直接写 'axios' 注入的是模块命名空间对象（不是那个函数），
        //    导致 curl.js 里 axios.request 报 "is not a function"。
        //    part1 当年用 axios 0.19（纯 CJS）所以没这个问题。
        new webpack.ProvidePlugin({
            Vue: 'vue',
            axios: ['axios', 'default'],
            _: 'lodash'
        }),
        // 定义全局常量
        new webpack.DefinePlugin({
            __VUE_OPTIONS_API__: true, // 支持vue 解析 optionsApi
            __VUE_PROD_DEVTOOLS__: false, //禁用Vue调试工具
            __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: false, // 禁用生产环境显示 "水合" 信息
        }),
        // 构造最终渲染页面模板
        ...htmlWebpackPluginList,
    ],
    // 配置打包输出优化(配置代码分割、模块合并、缓存、treeshake、压缩等优化策略)
    optimization: {
        /**
         * 把 js 文件打包成3种类型
         * 1. vender: 第三方lib 库，基本不会改动，除非依赖版本升级
         * 2. common: 业务组件代码的公共部分抽取出来，改动较少
         * 3. entry.{page}: 不用页面entry里的业务组件代码的差异部分，会经常改动
         * 目的: 把改动和引用频率不一样的 js 区分出来，以达到更好利用浏览器缓存的效果
         */
        splitChunks: {
            chunks: 'all', // 对同步和异步模块都进行分割
            maxAsyncRequests: 10, // 每次异步加载的最大并行请求数
            maxInitialRequests: 10, // 入口点的最大并行请求数
            cacheGroups: {
                vender: { // 第三方依赖库
                    test: /[\\/]node_modules[\\/]/, // 打包node_modules的文件
                    name: 'vender', // 模块名称
                    priority: 20, // 优先级，数字越大优先级越高
                    enforce: true, // 强制执行
                    reuseExistingChunk: true // 复用已有的公共的 Chunk
                },
                // 遇到的问题，一个文件既是node_nodules又是common应该调整优先级
                common: { // 公共模块
                    test: /[\\/](common|widgets)[\\/]/, // 只把 pages/common 与 pages/widgets 归入公共块
                    name: 'common', // 模块名称
                    minChunks: 2, // 被至少两处引用即归为公共模块
                    minSize: 1, // 最小分割文件大小(1 byte)
                    priority: 10, // 优先级
                    reuseExistingChunk: true // 复用已有的公共的 Chunk
                },
            }
        },
        // 将webpack运行时的代码打包到runtime.js
        runtimeChunk: true
    }
}
