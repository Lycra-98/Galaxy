const webpack = require('webpack');

/**
 * 执行一次生产构建
 *
 * 改成导出函数（与 part1 一致）：原来顶层直接执行，
 * index.js 一被 require 就会跑完整生产构建，副作用不可控。
 */
module.exports = () => {
    const webpackProdConfig = require('./config/webpack.prod.js');

    console.log('\nbuilding... \n');

    webpack(webpackProdConfig, (err, stats) => {
        if (err) { console.log(err); return; }
        process.stdout.write(`${stats.toString({
            colors: true, // 在控制台输出色彩信息
            modules: false, // 不显示每个模块的打包信息
            children: false, // 不显示子编译任务的信息
            chunks: false, // 不显示每个代码块的信息
            chunkModules: true // 显示代码块中模块的信息
        })}\n`)
    })
}
