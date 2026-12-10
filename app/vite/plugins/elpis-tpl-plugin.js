/**
 * elpis-tpl-plugin —— 自研 Vite 插件，替代 HtmlWebpackPlugin 产出 .tpl
 *
 * 这是整条迁移链最关键的一块：webpack 有 HtmlWebpackPlugin，Vite 没有对应物，必须自研。
 * 服务端渲染要的是 `.tpl`，不是 Vite 官方的 index.html。
 *
 * 两个分支：
 *   dev  （configureServer）  写 9002 的绝对 URL：/@vite/client + 入口模块 URL
 *   prod （generateBundle）   反查产物里的入口 chunk 与 CSS，写 /dist/prod/ 绝对路径
 *
 * 三重防护（dev 与 prod 会写同一个 .tpl 路径，必须靠这三条区分/兜底）：
 *   ① 验证互斥：prod 构建前必须先停 dev server（调用方约定，不在插件里实现）
 *   ② 哨兵注释：dev 写 `<!-- elpis-tpl dev -->`、prod 写 `<!-- elpis-tpl prod -->`，
 *      插在 `<!DOCTYPE html>` 之后第一行，`head -n 2` 即可辨别
 *   ③ 白名单清理：两分支写完都按 allEntries 清掉陈旧的 .tpl
 *      —— webpack 时代 CleanWebpackPlugin 是整目录清空，而 Vite 的 emptyOutDir
 *         只清 dist/prod，父目录的 *.tpl 不会动，已删除入口的旧 tpl 会永久残留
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

/** 模板源：业务仓提供则覆盖，否则用框架自带的 app/view/entry.tpl */
function templatePath() {
    const businessTpl = path.resolve(process.cwd(), './app/view/entry.tpl');
    return fs.existsSync(businessTpl)
        ? businessTpl
        : path.resolve(__dirname, '../../view/entry.tpl');
}

/** .tpl 产物目录：<cwd>/app/public/dist/ */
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

/**
 * 补齐 webpack 时代的清空语义
 * CleanWebpackPlugin 是**整目录**清空；Vite 的 emptyOutDir 只清 dist/prod，
 * 父目录 app/public/dist/*.tpl 不会被清，所以 prod 写入前自己清一遍。
 * @returns {string[]} 被删掉的文件名
 */
function clearAllTpls() {
    const dir = tplOutDir();
    if (!fs.existsSync(dir)) { return []; }

    const removed = [];
    for (const fileName of fs.readdirSync(dir)) {
        if (!fileName.endsWith('.tpl')) { continue; }
        fs.unlinkSync(path.resolve(dir, fileName));
        removed.push(fileName);
    }

    return removed;
}

/** prod: 用构建产物文件名拼脚本与样式标签（crossorigin 属性必须自己加，Vite 不会代劳） */
function buildProdTags(base, chunkFileName, cssFiles) {
    const tags = [`<script type="module" src="${base}${chunkFileName}" crossorigin></script>`];

    for (const cssFile of cssFiles) {
        tags.push(`<link rel="stylesheet" href="${base}${cssFile}" crossorigin />`);
    }

    return tags.join('\n');
}

/**
 * 收集某个入口 chunk 需要的全部 CSS
 *
 * 不能只看入口 chunk 自己的 viteMetadata.importedCss —— 入口通常会 import 其它 chunk
 * （vendor / 共享 chunk），这些 chunk 的 CSS 也必须进 .tpl，否则生产页面样式不全。
 * 所以沿 chunk.imports 做一次深度遍历。
 *
 * ⚠️ 顺序很重要：必须是**后序**（先依赖、后自己）。
 * 这样第三方库的 CSS（element-plus 那 350KB）排在框架/业务样式之前，
 * 与 webpack 时代 `vender.css` → `entry.*.css` 的层叠顺序一致。
 * 如果顺序反了，element-plus 的规则会盖掉同特异性的框架样式。
 *
 * @returns {string[]} CSS 文件名（依赖在前）
 */
function collectCssFiles(bundle, entryChunk) {
    const ordered = [];
    const visited = new Set();

    const walk = (chunk) => {
        if (!chunk || chunk.type !== 'chunk' || visited.has(chunk.fileName)) { return; }
        visited.add(chunk.fileName);

        // 先递归依赖（后序）
        for (const dep of (chunk.imports || [])) { walk(bundle[dep]); }

        // 再收自己的
        const imported = (chunk.viteMetadata && chunk.viteMetadata.importedCss) || [];
        for (const cssFile of imported) {
            if (!ordered.includes(cssFile)) { ordered.push(cssFile); }
        }
    };

    walk(entryChunk);

    return ordered;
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

    // prod 分支要用真实的 base（vite.prod.js 里是 '/dist/prod/'）
    let resolvedBase = '/dist/prod/';

    return {
        name: 'elpis-tpl-plugin',

        // dev 只在 serve 阶段生效，prod 只在 build 阶段生效
        apply: mode === 'dev' ? 'serve' : 'build',

        configResolved(config) {
            resolvedBase = config.base || resolvedBase;
        },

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
        },

        // ===== prod 分支 =====
        generateBundle(_outputOptions, bundle) {
            if (mode !== 'prod') { return; }

            const entryNames = Object.keys(allEntries);
            const template = fs.readFileSync(templatePath(), 'utf8');

            const cleared = clearAllTpls();
            const written = [];

            for (const entryName of entryNames) {
                // 找这个入口对应的 entry chunk
                const entryChunk = Object.values(bundle).find(
                    file => file.type === 'chunk' && file.isEntry && file.name === entryName
                );

                if (!entryChunk) {
                    console.warn(`[elpis-tpl] prod 未找到入口 chunk: ${entryName}（跳过）`);
                    continue;
                }

                // CSS：沿入口 chunk 的静态 import 图收集
                let cssFiles = collectCssFiles(bundle, entryChunk);

                // 兜底：图里拿不到时，按「入口名前缀」在产物里找
                if (!cssFiles.length) {
                    cssFiles = Object.values(bundle)
                        .filter(file => file.type === 'asset'
                            && file.fileName.endsWith('.css')
                            && path.basename(file.fileName).startsWith(entryName))
                        .map(file => file.fileName);
                }

                const tags = buildProdTags(resolvedBase, entryChunk.fileName, cssFiles);

                writeTpl(entryName, withSentinel(injectTags(template, tags), 'prod'));
                written.push(`${entryName} (js=${entryChunk.fileName}, css=${cssFiles.length})`);
            }

            const removed = pruneStaleTpls(entryNames);

            console.log(`[elpis-tpl] prod 已生成 ${written.length} 个 .tpl → ${tplOutDir()}`);
            written.forEach(line => console.log(`[elpis-tpl]   ${line}`));
            if (cleared.length) {
                console.log(`[elpis-tpl]   写入前清空旧 .tpl: ${cleared.length} 个`);
            }
            if (removed.length) {
                console.log(`[elpis-tpl]   清理陈旧 .tpl: ${removed.join(', ')}`);
            }
        }
    };
};
