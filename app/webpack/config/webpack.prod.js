const path = require('path');
const { merge } = require('webpack-merge');

// webpack5不在需要happypack进行多线程打包，这个包已经停止维护，并且开辟的每一个worker进程消耗的内存非常大
// const os = require('os');
// const HappyPack = require('happypack');

const MiniCssExtractPlugin = require('mini-css-extract-plugin');
const { CleanWebpackPlugin } = require('clean-webpack-plugin');
const CSSMinimizerPlugin = require('css-minimizer-webpack-plugin');
const HtmlWebpackInjectAttributesPlugin = require('html-webpack-inject-attributes-plugin');
// 不再需要terser-webpack-plugin这个插件，webpack5的production模式下默认使用terser压缩
// const TerserWebpackPlugin = require('terser-webpack-plugin')

// 多线程build设置
// const happypackCommonConfig = {
//     debug: false,
//     threadPool: HappyPack.ThreadPool({ size: os.cpus().length })
// }

// 基类配置
const baseConfig = require('./webpack.base.js');

// 生产环境 webpack配置
const webapackConfig = merge(baseConfig, {
    // 指定生产环境
    mode: 'production',
    // 生产环境的output配置
    output: {
        filename: 'js/[name]_[chunkhash:8].bundle.js',
        path: path.join(process.cwd(), './app/public/dist/prod'),
        // ⚠️ 结尾斜杠不能少：webpack 运行时用 publicPath + chunkFilename 做字符串拼接，
        // 少一个斜杠会拼成 /dist/prodjs/xxx → 异步 chunk 404 → 被路由兜底成 HTML
        // → 浏览器报 ChunkLoadError 与 Unexpected token '<'
        publicPath: '/dist/prod/',
        crossOriginLoading: 'anonymous',
    },
    module: {
        rules: [{
            test: /\.css$/,
            use: [
                MiniCssExtractPlugin.loader,
                'css-loader' // 比较轻量暂时不需要放到多线程中执行
            ]
        },
        {
            test: /\.less$/,
            use: [
                MiniCssExtractPlugin.loader,
                'css-loader',
                'thread-loader',
                'less-loader'
            ]
        }
            // 只需要支持现代浏览器不进行js的降级转译不再使用babel，提高构建速度，减少打包体积
            // {
            //     test: /\.js$/,
            //     include: [
            //         // 只对业务代码进行 babel，加快webpack打包速度
            //         path.resolve(process.cwd(), './app/pages')
            //     ],
            //     use: [
            //         'happypack/loader?id=js'
            //     ]
            // }
        ]
    },
    // webpack 不会有大量的 hints信息，默认为warning
    performance: {
        hints: false
    },
    plugins: [
        // 每次build前，清空public/dist目录
        new CleanWebpackPlugin({
            cleanOnceBeforeBuildPatterns: ['**/*'],
            verbose: true
        }),
        // 将.css文件从js文件中分离出来，如果没有这个插件，css文件会内联在bundle.js文件中
        new MiniCssExtractPlugin({
            chunkFilename: 'css/[name]_[chunkhash:8].bundle.css'
        }),
        // 优化并压缩css资源
        new CSSMinimizerPlugin(),
        // 多线程打包JS，加快打包速度，不再需要happypack
        // new HappyPack({
        //     ...happypackCommonConfig,
        //     id: 'js',
        //     loaders: [
        //         `babel-loader?${JSON.stringify({
        //             presets: ['@babel/preset-env'],
        //             plugins: [
        //                 '@babel/plugin-transform-runtime'
        //             ]
        //         })}`
        //     ]
        // }),
        // 多线程打包CSS，加快打包速度
        // new HappyPack({
        //     ...happypackCommonConfig,
        //     id: 'css',
        //     loaders: [
        //         {
        //             path: 'css-loader',
        //             options: {
        //                 importLoaders: 1
        //             }
        //         }
        //     ]
        // }),
        // 浏览器在请求资源时不发送用户的身份凭证
        new HtmlWebpackInjectAttributesPlugin({
            crossorigin: 'anonymous'
        })
    ],
    optimization: {
        // 使用TerserWebpackPlugin的并发和缓存，提升压缩阶段的性能
        // 清除 console.log


        // webpack5的production模式下默认使用terser压缩，不需要再使用TerserWebpackPlugin
        // 生成环境可能需要去打印一些日志排查问题，因此不去掉console.log，如果需要去掉就重新下载terser-webpack-plugin并打开注释


        // minimize: true,
        // minimizer: [
        //     new TerserWebpackPlugin({
        //         cache: true, // 启用缓存来加速构建工程
        //         parallel: true, // 利用多核CPU的优势来加快压缩速度
        //         terserOptions: {
        //             compress: {
        //                 drop_console: true // 去掉console.log内容
        //             }
        //         }
        //     })
        // ]
    }
});

module.exports = webapackConfig;
