// 渲染进程：拖入/粘贴图片的持久化（blob 链接转 base64 或本地路径）


// ===== 拖入/粘贴图片持久化 =====
// Crepe 默认把图片转成 blob:file:/// 临时链接（仅当前窗口有效，保存即失效）。
// 这里在 markdown 输出时把 blob 链接"现实化"为持久链接（base64 或本地相对路径），
// 只更新底层 #last-note 参与保存；不回写编辑器，避免与 Crepe 产生更新死循环。
let g_blobCache = new Map();        // blobUrl -> finalUrl
let g_pendingImgs = new Map();      // blobUrl -> {resolve, reject, dataUrl}

// 提取文件路径中的目录与文件名（renderer 禁用 Node，不用 path 模块）
function SplitFilePath(fp){
    let m = /^(.*)[\\/]([^\\/]+)$/.exec(fp || '');
    if(!m) return { dir: fp || '', mangled:false };
    let name = m[2].replace(/\.md$/i, '');
    return { dir: m[1] || '', name: name };
}

// ===== 编辑器内相对图片路径补全 =====
// Crepe WYSIWYG 渲染的 <img src="images/..."> 会相对页面(index.html)解析，导致本地 md 文档
// 里的相对图片加载不到。这里把相对路径按"当前 md 文件所在目录"补全为绝对 file 路径。
function GetCurMdImageDir(){
    if(!file_data.mode) return '';
    let f = CurFile();
    if(!f || !f.path) return '';
    return String(f.path).replace(/[\\/]+[^\\/]*$/, '');
}

// 修复单个 img 的相对 src（绝对/内嵌路径不做处理）
function FixImageSrc(el){
    try{
        let src = el.getAttribute('src');
        if(!src) return;
        if(/^(file:|data:|blob:|https?:)/i.test(src)) return;
        if(src.indexOf('..') === 0) return;      // 越界相对路径不自动补全
        let dir = GetCurMdImageDir();
        if(!dir) return;
        let clean = src.replace(/^[.\/\\]+/, '');
        el.setAttribute('src', 'file:///' + dir.replace(/\\/g, '/') + '/' + clean);
    }catch(e){}
}

// 收集节点自身及后代中的所有 img
function CollectImgs(node){
    let out = [];
    if(node && node.tagName === 'IMG') out.push(node);
    if(node && node.querySelectorAll){
        node.querySelectorAll('img').forEach(i => out.push(i));
    }
    return out;
}

// 监听 Crepe 容器的图片渲染，自动补全相对路径
function InitImageSrcFix(){
    const root = document.getElementById('md-editor');
    if(!root || root._imgFixObs) return;
    let ob = new MutationObserver(muts => {
        for(let m of muts){
            if(m.type === 'attributes' && m.attributeName === 'src' && m.target && m.target.tagName === 'IMG'){
                FixImageSrc(m.target);
            }else if(m.type === 'childList'){
                m.addedNodes.forEach(n => CollectImgs(n).forEach(FixImageSrc));
            }
        }
    });
    ob.observe(root, {childList:true, subtree:true, attributes:true, attributeFilter:['src']});
    root._imgFixObs = ob;
}

// 点击图片时选中描边高亮，点击空白处取消选中
function InitImageSelection(){
    const root = document.getElementById('md-editor');
    if(!root || root._imgSelInit) return;
    root._imgSelInit = true;
    root.addEventListener('click', function(e){
        let img = e.target && e.target.tagName === 'IMG' ? e.target : (e.target.closest ? e.target.closest('img') : null);
        root.querySelectorAll('img.md-img-selected').forEach(i => i.classList.remove('md-img-selected'));
        if(img && root.contains(img)){
            img.classList.add('md-img-selected');
        }
    });
}

// 同步把 md 中已缓存的 blob 链接替换为持久链接
// 同时处理 Markdown 图片语法与 raw HTML <img src="blob:...">（块级 HTML / 行内图片）
const HTML_IMG_BLOB_RE = /(<img\b[^>]*?\bsrc\s*=\s*)(["'])(blob:[^"']+)\2/gi;

function RealizeCacheOnString(md){
    if(!md) return md;
    let out = md.replace(/!\[([^\]]*)\]\((blob:[^)\s]+)\)/g, (all, alt, url)=>{
        return g_blobCache.has(url) ? ('![' + alt + '](' + g_blobCache.get(url) + ')') : all;
    });
    out = out.replace(HTML_IMG_BLOB_RE, (all, pre, quote, url)=>{
        return g_blobCache.has(url) ? (pre + quote + g_blobCache.get(url) + quote) : all;
    });
    return out;
}

// 发起单个 blob 链接的现实化（已缓存/处理中则跳过）
function EnsureBlobRealized(url){
    if(!url || g_blobCache.has(url) || g_pendingImgs.has(url)) return;
    RealizeOneBlob(url).then(final=>{
        if(!g_blobCache.has(url)) g_blobCache.set(url, final);
        OnImageCacheUpdated();
    }).catch(()=>{
        if(!g_blobCache.has(url)) g_blobCache.set(url, '');
        OnImageCacheUpdated();
    });
}

// 用最新编辑器 markdown 重新应用缓存，写入 #last-note 并驱动保存/TOC（不回写编辑器）
function OnImageCacheUpdated(){
    let md = '';
    try{ md = GetMdEditorMarkdown(); }catch(e){ md = ''; }
    if(!md) md = $("#last-note").val();
    let out = RealizeCacheOnString(md);
    if(out === $("#last-note").val()) return;
    $("#last-note").val(out);
    MdToc.update(out);
    TriggerNoteInput();
}

// 把 blob url 读成 dataURL
function BlobUrlToDataUrl(blobUrl){
    return fetch(blobUrl).then(r=>{
        if(!r.ok) throw new Error('读取图片失败');
        return r.blob();
    }).then(blob=>new Promise((resolve,reject)=>{
        let fr = new FileReader();
        fr.onload = ()=>{ resolve(fr.result); };
        fr.onerror = ()=>{ reject(new Error('图片转码失败')); };
        fr.readAsDataURL(blob);
    }));
}

// 现实化单个 blob url：返回最终持久链接（写文件失败自动回退 base64）
function RealizeOneBlob(blobUrl){
    return BlobUrlToDataUrl(blobUrl).then(dataUrl=>{
        // 本地文件模式且配置为本地图片时写盘；内嵌笔记（数据库）强制 base64
        if(file_data.mode && g_md_config.img_store === 'local'){
            let f = CurFile();
            let parts = f && f.path ? SplitFilePath(f.path) : null;
            if(parts && parts.dir){
                return new Promise((resolve,reject)=>{
                    g_pendingImgs.set(blobUrl, {resolve:resolve, reject:reject, dataUrl:dataUrl});
                    CallSys('save-md-image', {token:blobUrl, mdDir:parts.dir, mdName:parts.name, dirRule:g_md_config.img_dir_rule, dataUrl:dataUrl});
                }).catch(()=>{
                    // 写盘失败回退 base64
                    return dataUrl;
                });
            }
        }
        return dataUrl;
    });
}

// markdown 输出拦截入口：现实化新出现的 blob 链接
function RealizeBlobLinks(md){
    if(GetFileReadonly()) return md;   // 只读模式不处理
    let out = RealizeCacheOnString(md);
    // 收集未处理的 blob 链接并发起异步现实化（Markdown 图片语法 + raw HTML img）
    if(/\]\((blob:[^)\s]+)\)/.test(md)){
        md.replace(/!\[([^\]]*)\]\((blob:[^)\s]+)\)/g, (all, alt, url)=>{
            EnsureBlobRealized(url);
            return all;
        });
    }
    if(/<img\b[^>]*?\bsrc\s*=\s*["']blob:/i.test(md)){
        md.replace(HTML_IMG_BLOB_RE, (all, pre, quote, url)=>{
            EnsureBlobRealized(url);
            return all;
        });
    }
    // 已缓存部分立即同步写回
    if(out !== md){
        $("#last-note").val(out);
        MdToc.update(out);
        TriggerNoteInput();
    }
    return out;
}
