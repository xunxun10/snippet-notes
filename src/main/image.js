// 主进程：远程图片过滤与图片存放目录

const path = require('path')
const { session } = require('electron')
const ctx = require('./ctx')

// 根据MD配置决定是否在网络层过滤远程图片请求。
// 拦截器实例存放在 ctx.imgFilter（见 src/main/ctx.js），配置变更需重启进程生效
// 默认(img_remote=false)过滤所有 http/https 图片，规避第三方请求/隐私跟踪/内网探测(SSRF式)。
// 开启后放行，供 MD 文档显示远程图片。CSP meta 已静态放开 http/https，故关闭态必须在此拦掉。
function SetupRemoteImageFilter(){
    let ses = session.defaultSession;
    // 移除旧拦截器，避免 Init 被重复调用时叠加
    if(ctx.imgFilter){
        ses.webRequest.onBeforeRequest(null, ctx.imgFilter);
        ctx.imgFilter = null;
    }
    let cfg = ctx.conf.GetOrSet('md_config', {});
    if(typeof cfg == 'string'){ try{ cfg = JSON.parse(cfg); }catch(e){ cfg = {}; } }
    if(cfg.img_remote){ return; }   // 已允许远程图片，不拦截
    ctx.imgFilter = (details, cb) => {
        if(details.resourceType === 'image' && /^https?:/i.test(details.url)){
            cb({ cancel: true });
        }else{
            cb({});
        }
    };
    ses.webRequest.onBeforeRequest(ctx.imgFilter);
}

// 解析图片存放目录：默认 md 所在目录/images/<md名>；仅识别 {mdname} 占位符，
// 其余字符清洗为安全字符，解析失败或越界时统一回落默认，确保不写出 md 目录之外
function ResolveImageDir(mdDir, mdName, dirRule){
    let rule = (dirRule && typeof dirRule === 'string') ? dirRule : 'images/{mdname}';
    let safe;
    if(rule.indexOf('{mdname}') >= 0){
        safe = rule.split('{mdname}')
            .map(seg => seg.replace(/[^A-Za-z0-9_\-\s./]/g, '_').replace(/\s+/g, '_').trim())
            .join(mdName || 'note');
    }else{
        safe = rule.replace(/[^A-Za-z0-9_\-\s./]/g, '_').replace(/\s+/g, '_').trim();
    }
    // 去掉空段/前后中括路径分隔，防 .. 越界（清洗后不应含 / \ ..）
    let parts = safe.split(/[\\/]+/).filter(p => p && p !== '.' && p !== '..');
    safe = parts.join('/');
    if(!safe) safe = 'images/' + (mdName || 'note');
    let full = path.resolve(mdDir, safe);
    let rel = path.relative(path.resolve(mdDir), full);
    if(rel.startsWith('..') || path.isAbsolute(rel)){
        // 越界回落默认
        full = path.resolve(mdDir, 'images', mdName || 'note');
    }
    return path.resolve(full);
}

// 从 dataUrl 解析图片扩展名
function ExtFromDataUrl(dataUrl){
    let m = /^data:image\/([A-Za-z0-9+\-]+);/.exec(String(dataUrl||''));
    let ext = m ? m[1].toLowerCase() : '';
    if(ext === 'jpeg') ext = 'jpg';
    if(ext === 'svg+xml') ext = 'svg';
    return ext ? '.' + ext : '.png';
}

module.exports = {
    SetupRemoteImageFilter,
    ResolveImageDir,
    ExtFromDataUrl,
}
