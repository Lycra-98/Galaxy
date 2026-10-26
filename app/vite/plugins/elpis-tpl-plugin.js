/**
 * elpis-tpl-plugin —— 自研 Vite 插件，替代 HtmlWebpackPlugin 产出 .tpl
 *
 * 这是整条迁移链最关键的一块（B.1#4：Vite 无对应物，必须自研）。
 * 服务端渲染要的是 `.tpl`，不是 Vite 官方的 index.html。
 *
 * 两个分支：
 *   dev  （configureServer）  写 9002 的绝对 URL：/@vite/client + 入口模块 URL
 *   prod （generateBundle）   反查产物里的入口 chunk 与 CSS，写 /dist/prod/ 绝对路径
 *
 * 决策 D7 的三重防护：
 *   ① 验证互斥：prod 构建前必须先停 dev server（写进 prod 分支的调用方约定，不在这里实现）
 *   ② 哨兵注释：dev 写 `<!-- elpis-tpl dev -->`、prod 写 `<!-- elpis-tpl prod -->`，
 *      插在 `<!DOCTYPE html>` 之后第一行，`head -n 2` 即可辨别
 *   ③ 白名单清理：两分支写完都按 allEntries 清掉陈旧的 .tpl
 *      —— 1.0 的 CleanWebpackPlugin 是整目录清空，Vite 的 emptyOutDir 只清 dist/prod，
 *         父目录的 *.tpl 不会动，已删除入口的旧 tpl 会永久残留
 */
const fs = require('fs');
const path = require('path');

const { allEntries } = require('../config/vite.base.js');

const SENTINEL = {
    dev: '<!-- elpis-tpl dev -->',
    prod: '<!-- elpis-tpl prod -->'
};

/**
 * 入口文件 → 浏览器可请求的模块 URL
 * Vite 只把 root（= cwd）内的文件按相对路径提供；root 之外必须走 /@fs/<绝对路径>
 */
function toModuleUrl(file) {
    const abs = path.resolve(file);
    const rel = path.relative(process.cwd(), abs);
    const insideRoot = rel && !rel.startsWith('..') && !path.isAbsolute(rel);

    return insideRoot
        ? '/' + rel.split(path.sep).join('/')
        : '/@fs/' + abs.split(path.sep).join('/');
}

/** 模板源：业务仓提供则覆盖，否则用框架自带的 app/view/entry.tpl（稳定面 #7） */
function templatePath() {
    const businessTpl = path.resolve(process.cwd(), './app/view/entry.tpl');
    return fs.existsSync(businessTpl)
        ? businessTpl
        : path.resolve(__dirname, '../../view/entry.tpl');
}

/** .tpl 产物目录（稳定面 #6） */
function tplOutDir() {
    return path.resolve(process.cwd(), './app/public/dist');
}

function writeTpl(entryName, html) {
    const dir = tplOutDir();
    fs.mkdirSync(dir, { recursive: true });

    const file = path.resolve(dir, `${entryName}.tpl`);
    fs.writeFileSync(file, html, 'utf8');
    return file;
}

/**
 * D7-③：按 allEntries 白名单清理陈旧 .tpl
 * @returns {string[]} 被删掉的文件名
 */
function pruneStaleTpls(validNames) {
    const dir = tplOutDir();
    if (!fs.existsSync(dir)) { return []; }

    const removed = [];
    for (const fileName of fs.readdirSync(dir)) {
        if (!fileName.endsWith('.tpl')) { continue; }

        const entryName = fileName.slice(0, -'.tpl'.length);
        if (!validNames.includes(entryName)) {
            fs.unlinkSync(path.resolve(dir, fileName));
            removed.push(fileName);
        }
    }

    return removed;
}

/** 把哨兵插到第 2 行（第 1 行是 <!DOCTYPE html>） */
function withSentinel(html, mode) {
    const lines = html.split(/\r?\n/);
    lines.splice(1, 0, SENTINEL[mode]);
    return lines.join('\n');
}

/** 把脚本标签注入到 </head> 之前 */
function injectTags(html, tags) {
    return html.includes('</head>')
        ? html.replace('</head>', `${tags}\n</head>`)
        : `${tags}\n${html}`;
}

module.exports = (options = {}) => {
    const mode = options.mode === 'prod' ? 'prod' : 'dev';
    const origin = options.origin || 'http://127.0.0.1:9002';

    return {
        name: 'elpis-tpl-plugin',

        // dev 只在 serve 阶段生效，prod 只在 build 阶段生效
        apply: mode === 'dev' ? 'serve' : 'build',

        // ===== dev 分支 =====
        configureServer() {
            if (mode !== 'dev') { return; }

            const templateFile = templatePath();
            const template = fs.readFileSync(templateFile, 'utf8');
            const entryNames = Object.keys(allEntries);

            for (const entryName of entryNames) {
                const tags = [
                    `<script type="module" src="${origin}/@vite/client"></script>`,
                    `<script type="module" src="${origin}${toModuleUrl(allEntries[entryName])}"></script>`
                ].join('\n');

                writeTpl(entryName, withSentinel(injectTags(template, tags), 'dev'));
            }

            const removed = pruneStaleTpls(entryNames);

            console.log(`[elpis-tpl] dev 已生成 ${entryNames.length} 个 .tpl → ${tplOutDir()}`);
            console.log(`[elpis-tpl]   入口: ${entryNames.join(', ')}`);
            if (removed.length) {
                console.log(`[elpis-tpl]   清理陈旧 .tpl: ${removed.join(', ')}`);
            }
        }
    };
};
