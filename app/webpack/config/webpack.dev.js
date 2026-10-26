const path = require('path');
const { merge } = require('webpack-merge');
const webpack = require('webpack');

// 基类配置
const baseConfig = require('./webpack.base.js');

// dev-serveer 配置
// 端口对齐 part1 的 9002（原为 9092）：Vite 迁移的稳定面要求「9002 出脚本」不变
const DEV_SERVER_CONFIG = {
    HOST: '127.0.0.1',
    PORT: 9002,
    HMR_PATH: '__webpack_hmr',// 官方规则
    TIMEOUT: 20000
};

const { HOST, PORT, HMR_PATH, TIMEOUT } = DEV_SERVER_CONFIG;

// 开发阶段的 entry 配置需要加入 Hmr
Object.keys(baseConfig.entry).forEach((v) => {
    // 第三方包不作为hrm入口
    if (v !== 'vendor') {
        
        baseConfig.entry[v] = [
            // 主入口文件
            baseConfig.entry[v],
            // hmr更新入口，官方指定的hmr路径
            `webpack-hot-middleware/client?path=http://${HOST}:${PORT}/${HMR_PATH}?timeout=${TIMEOUT}&reload=true`
        ]
    }
});

// 开发环境 webpack配置
const webpackConfig = merge(baseConfig, {
    // 指定开发环境
    mode: 'development',
    // source-map 开发工具，呈现代码的映射关系，便于在开发过程中调试代码
    devtool: 'source-map',
    output: {
        // 这里开发环境不需要用hash，避免devServer写盘时与打包的不一致，这样浏览器请求的会是旧的hash
        filename: 'js/[name].bundle.js',
        path: path.resolve(process.cwd(), './app/public/dist/dev/'), // 输出文件存储路径
        publicPath: `http://${HOST}:${PORT}/dist/dev/`, // 外部资源公共路径
        globalObject: 'this'
    },
    module: {
        rules: [
            {
                test: /\.css$/,
                use: ['style-loader', 'css-loader']
            },
            {
                test: /\.less$/,
                use: ['style-loader', 'css-loader', 'less-loader']
            }
        ]
    },
    // 开发阶段插件
    plugins: [
        // HotModuleReplacementPlugin 用于实现热模块替换(简称HMR)
        // 模块热替换允许在业务程序运行时替换模块
        // 极大的提升开发效率, 因为能让应用程序一直保持运行状态

        new webpack.HotModuleReplacementPlugin({
            multiStep: false,
        })
    ]
});

module.exports = {
    // webpack配置
    webpackConfig,
    // devServer 配置，暴露给dev.js使用
    DEV_SERVER_CONFIG
}
