const Koa = require('koa');

// koa 实例
const app = new Koa();

const a = 1

// 启动服务
try {
    const prot = process.env.PORT || 8080;
    const host = process.env.IP || '0.0.0.0';
    app.listen(prot, host);
    console.log(`Server running at http://${host}:${prot}/`);
} catch (error) {
    console.error(e);
}