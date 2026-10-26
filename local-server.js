/**
 * 本地启动入口 —— 模拟「业务仓」的 server.js
 *
 * 说明：index.js 现在是「框架库入口」，只导出 serverStart / frontendBuild，
 * 自身不启动服务（这样业务仓 require 它时不会连累启动）。
 * 本地开发时就跑这个文件，等同于业务仓里那三行。
 *
 * 对应 part1 之后的用法：业务仓 server.js 里写
 *   const { serverStart } = require('@fsiaonma/elpis');
 *   serverStart({ name: 'xxx', homePage: '/' });
 */
process.env._ENV = process.env._ENV || 'local';

const { serverStart } = require('./index.js');

serverStart({
    name: 'Elpis',
    homePage: '/'
});
