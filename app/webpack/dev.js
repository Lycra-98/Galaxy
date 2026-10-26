const webpack = require('webpack');
const express = require('express');
const devMiddleware = require('webpack-dev-middleware');
const hotMiddleware = require('webpack-hot-middleware');

/**
 * 启动 webpack dev server
 *
 * 改成导出函数（与 part1 一致）：原来这里是顶层直接执行，
 * 导致 index.js 一被 require 就会启动 dev server、并顺带改动
 * webpack.base.js 的 entry（HMR client 注入），副作用不可控。
 */
module.exports = () => {
    // 从 webpack.dev.js 获取 webpack 配置和 devServer 配置
    // 注意 require 放在函数内：webpack.dev.js 会在加载时改动 baseConfig.entry
    const {
        webpackConfig,
        DEV_SERVER_CONFIG
    } = require('./config/webpack.dev.js');

    const app = express();

    const compiler = webpack(webpackConfig);

    // 指定静态文件目录
    // dev 不需要 express 指定静态文件目录，因为访问的是 8080 由 Koa 渲染的页面。
    // app.use(express.static(path.join(__dirname, '../public/dist')));

    // 引入 devMiddleware 中间件(监控文件改动)
    app.use(devMiddleware(compiler, {
        // 落地文件：只把 .tpl 写盘，JS/CSS 留在内存里由 9002 提供
        writeToDisk: (filePath) => filePath.endsWith('.tpl'),
        // 资源路径
        publicPath: webpackConfig.output.publicPath,

        // headers 配置（8080 的页面跨源取 9002 的脚本，必须放开）
        headers: {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, PATCH, OPTIONS',
            'Access-Control-Allow-Headers': 'X-Requested-With,content-type,Authorization',
        },

        stats: {
            colors: true
        }
    }));

    // 引用 hotMiddleware 中间件(实现热更新)
    app.use(hotMiddleware(compiler, {
        path: `/${DEV_SERVER_CONFIG.HMR_PATH}`,
        log: () => { }
    }));

    console.info('请等待webpack初次构建完成提示...');

    // 启动 dev server
    const port = DEV_SERVER_CONFIG.PORT;
    app.listen(port, () => {
        console.log(`webpack-dev-server is listening on port ${port}`);
    });
}
