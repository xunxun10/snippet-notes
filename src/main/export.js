// 主进程：文档导出（HTML / PDF / Word）辅助

const fs = require('fs')
const path = require('path')
const { app, BrowserWindow } = require('electron')
const htmlToDocx = require('html-to-docx')
const JSZip = require('jszip')
const MyFile = require('../../util/my_file')
const MyLog = require('../../util/my_log')
const { ROOT_DIR } = require('./paths')

// ===== 文档导出辅助 =====
// 把 css 中 @font-face 的 url(KaTeX_*.woff2) 替换为 base64 内嵌，供自包含HTML使用。
// 只有文档确实含数学公式时(haveMath)才内嵌，且只内嵌 woff2（Chromium/浏览器/Word 均支持，
// 压缩率最高；woff/ttf 是冗余回退，剩余约 800KB 不内嵌）。
function EmbedFontsAsBase64(css, haveMath){
    if(!haveMath) return String(css);   // 无公式：完全不做字体内嵌，避免导出文件膨胀约1.4MB
    return String(css).replace(/url\(\s*["']?(\.\/)?(KaTeX_[^"')]+)["']?\s*\)/g, (all, prefix, name)=>{
        try{
            if(!/\.woff2$/.test(name)) return all;   // 仅内嵌 woff2
            let p = path.join(ROOT_DIR, 'lib/milkdown', name);
            let buf = fs.readFileSync(p);
            let mime = MimeFromExt(p);
            return 'url("data:' + mime + ';base64,' + buf.toString('base64') + '")';
        }catch(e){
            return all;   // 读取失败保留原引用，不阻断导出
        }
    });
}

// 文件扩展名 -> mime
function MimeFromExt(p){
    let ext = path.extname(String(p)).toLowerCase();
    if(ext === '.woff2') return 'font/woff2';
    if(ext === '.woff') return 'font/woff';
    if(ext === '.ttf') return 'font/ttf';
    if(ext === '.png') return 'image/png';
    if(ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
    if(ext === '.gif') return 'image/gif';
    if(ext === '.webp') return 'image/webp';
    if(ext === '.bmp') return 'image/bmp';
    if(ext === '.svg') return 'image/svg+xml';
    if(ext === '.ico') return 'image/x-icon';
    return 'application/octet-stream';
}

// file:/// URL 或裸路径 -> 本地文件路径（Windows: file:///C:/... 去掉开头的 /）
function FileUrlToPath(src){
    let s = String(src || '');
    if(s.indexOf('file://') === 0){
        s = s.slice('file://'.length);
        try{ s = decodeURIComponent(s); }catch(e){}
        if(/^\/[A-Za-z]:/.test(s)) s = s.slice(1);
    }
    return s;
}

// 导出文件名补扩展名（html直接追加，pdf追加.pdf，doc追加.docx）
function EnsureExportExt(filePath, format){
    let lower = String(filePath).toLowerCase();
    if(format === 'pdf') return lower.endsWith('.pdf') ? filePath : filePath + '.pdf';
    if(format === 'doc') return lower.endsWith('.docx') ? filePath : filePath + '.docx';
    if(lower.endsWith('.html') || lower.endsWith('.htm')) return filePath;
    return filePath + '.html';
}

// 用隐藏窗口把自包含HTML打印为PDF（零依赖，Electron内置printToPDF）
async function ExportToPdf(filePath, html){
    let tmpHtml = path.join(app.getPath('temp'), 'snipnote-export-' + Date.now() + '.html');
    fs.writeFileSync(tmpHtml, html, 'utf8');
    let win = new BrowserWindow({show:false, skipTaskbar:true, webPreferences:{nodeIntegration:false}});
    try{
        await new Promise((resolve, reject)=>{
            win.webContents.once('did-finish-load', () => resolve());
            win.webContents.once('did-fail-load', (e, code, desc) => reject(new Error('页面加载失败: ' + desc)));
            win.loadFile(tmpHtml);
        });
        // 等文档字体（已内嵌base64）就绪，保证公式字形打印完整
        await win.webContents.executeJavaScript('document.fonts.ready.then(()=>true)');
        let pdfBuf = await win.webContents.printToPDF({
            printBackground: true,
            pageSize: 'A4',
            margins: {top:0.4, bottom:0.4, left:0.4, right:0.4},
        });
        fs.writeFileSync(filePath, pdfBuf);
    }finally{
        try{ win.destroy(); }catch(e){}
        try{ fs.unlinkSync(tmpHtml); }catch(e){}
    }
}

// 用 html-to-docx 把自包含 HTML 转为原生的 .docx 并写入。相比 HTML 假装的 .doc，
// .docx 是标准 Word 文档，Word/WPS 能正常使用修订(Track Changes)模式。
async function ExportToDocx(filePath, html){
    if(html.length > 8 * 1024 * 1024){
        MyLog.Log('导出 .docx 内容较大(' + (html.length/1024/1024).toFixed(1) + 'MB)，转换可能较慢');
    }
    // 表格单元格给适当边距，避免内容紧贴边框；其余遵循 html-to-docx 默认排版
    let docx = await htmlToDocx(html, null, {
        table: { cell: { margin: { top: 20, bottom: 20, left: 60, right: 60 } } }
    });
    // html-to-docx 把 <pre>/<code> 渲染成 Courier 等宽，但不读取内联样式、也没有背景。
    // 这里对 docx 后处理：代码段落换成 Consolas 等宽并加浅灰底，接近编辑器里的代码块观感。
    docx = await StyleCodeDocx(docx);
    MyFile.SyncSave(filePath, docx);
}

// 后处理生成的 docx：识别 html-to-docx 标记的代码 run（Courier 字体），改等宽字体并给所在段落加浅灰底
async function StyleCodeDocx(docxBuf){
    try{
        let zip = await JSZip.loadAsync(docxBuf);
        let entry = zip.file('word/document.xml');
        if(!entry) return docxBuf;
        let xml = await entry.async('string');
        let changed = xml.split('<w:p>').map(block => {
            if(block.indexOf('w:ascii="Courier"') < 0) return block;
            // 段落级浅灰底
            block = block.split('</w:pPr>').join('<w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/></w:pPr>');
            // 等宽字体改为 Consolas
            block = block.replace(/w:ascii="Courier" w:hAnsi="Courier"/g, 'w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"');
            return block;
        }).join('<w:p>');
        zip.file('word/document.xml', changed);
        return await zip.generateAsync({type: 'nodebuffer', compression: 'DEFLATE'});
    }catch(e){
        MyLog.Log('docx 代码块样式处理失败: ' + e.message);
        return docxBuf;   // 后处理失败时退回未加工结果，避免导出失败
    }
}

module.exports = {
    EmbedFontsAsBase64,
    MimeFromExt,
    FileUrlToPath,
    EnsureExportExt,
    ExportToPdf,
    ExportToDocx,
}
