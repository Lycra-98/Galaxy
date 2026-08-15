const webpack = require('webpack');
const express = require('express');
// const path = require('path');
const devMiddleware = require('webpack-dev-middleware');
const hotMiddleware = require('webpack-hot-middleware');

// 从webpack.dev.js 获取webpack配置和devServer配置
const {
    webpackConfig,
    DEV_SERVER_CONFIG
} = require('./config/webpack.dev.js');

const app = express();

const compiler = webpack(webpackConfig);

// 指定静态文件目录
// dev不需要express指定静态文件目录，因为访问的是8080是通过KOA渲染的。
// app.use(express.static(path.join(__dirname, '../public/dist')));

// 引入 devMiddleware 中间件(监控文件改动)
app.use(devMiddleware(compiler, {
    // 落地文件
    writeToDisk: (filePath) => filePath.endsWith('.tpl'),
    // 资源路径
    publicPath: webpackConfig.output.publicPath,

    // headers 配置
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

console.info('请等待webpack初次构建完成提示...')

// 启动服务启动dev
const port = DEV_SERVER_CONFIG.PORT;
app.listen(port, () => {
    console.log(`webpack-dev-server is listening on port ${port}`);
})


