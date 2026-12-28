// 主进程：处理前台过来的消息

const fs = require('fs')
const path = require('path')
const { spawn } = require('child_process')
const { app, dialog } = require('electron')
const Notes = require('../../notes')
const MyFile = require('../../util/my_file')
const { MyDate } = require('../../util/my_util')
const ctx = require('./ctx')
const { ROOT_DIR } = require('./paths')
const { CallWeb, SendInfoToWeb, SendErrorToWeb } = require('./messaging')
const { EnsureNotesReady, UpdateLastAndIDx } = require('./notes_api')
const { WatchLocalFile, UnwatchLocalFile } = require('./file_watch')
const { ResolveImageDir, ExtFromDataUrl } = require('./image')
const {
    EmbedFontsAsBase64, MimeFromExt, FileUrlToPath,
    EnsureExportExt, ExportToPdf, ExportToDocx,
} = require('./export')
const { GetWindowIconPath, SetWindowMode } = require('./window')

// ==================================================== 处理前台过来的消息 ====================================================
/**
 * 处理前端网页过来的消息
 * @param {*} event 
 * @param {*} msg 
 */
function HandleWebMsg(event, msg){
    // 初始化未完成时暂存消息
    if (!ctx.initDone) {
        ctx.pendingMsgs.push({event, msg});
        return;
    }
    let value = msg.data;

    console.debug(MyDate.Now() + " handle from web: " + msg.type)

    try{
        var ProcessWebCall = {
            "get-last-note":async function(v){
                if(ctx.skipFirstNoteLoad && v == null){
                    // 带文件启动的进程：跳过首次自动笔记加载，仅在返回笔记模式时按需加载
                    ctx.skipFirstNoteLoad = false;
                    return;
                }
                await EnsureNotesReady();
                let note_id;
                if(v != null){
                    // 获取指定id的note
                    note_id = v;
                    ctx.sysParams.last_note = ctx.conf.Set('last_note', note_id)
                }else{
                    // 优先使用上次打开的笔记ID，如果不存在则使用默认笔记ID
                    note_id = ctx.sysParams.last_note || ctx.sysParams.default_note;
                }
                var note = await Notes.ReadNote(note_id);
                CallWeb('modify-last-note', note)
            },
            "search":async function(search_obj){
                await EnsureNotesReady();
                CallWeb('show_search_results', await Notes.Search(search_obj))
            },
            "save_note":async function(note){
                await EnsureNotesReady();
                let new_note = await Notes.Save(note)
                SendInfoToWeb("'"+ new_note.name +"'已保存")
                await UpdateLastAndIDx(note)
                SendInfoToWeb("'"+ new_note.name +"'已更新索引")
                CallWeb('modify-last-note', new_note)
            },
            "get-note-detail":async function(note_id){
                await EnsureNotesReady();
                let note = await Notes.ReadNote(note_id);
                CallWeb('update-note-detail', note)
            },
            "save_and_up_note":async function({note, new_note_id}) {
                await EnsureNotesReady();
                let new_note = await Notes.Save(note)
                SendInfoToWeb("'"+ new_note.name +"'已保存")
                await UpdateLastAndIDx(note)
                SendInfoToWeb("'"+ new_note.name +"'已更新索引")

                // 获取指定id的note
                var load_note = await Notes.ReadNote(new_note_id);
                ctx.sysParams.last_note = ctx.conf.Set('last_note', load_note.id)

                CallWeb('modify-last-note', load_note)
            },
            "close-app":function(v){
                // 收到前台检查后的退出消息，直接退出
                app.quit();
            },
            "get_all_note_names":async function(v){
                await EnsureNotesReady();
                let note_names = await Notes.GetAllNoteNames();
                CallWeb('show-all-note-names', note_names)
            },
            "get_history_notes":async function(v){
                await EnsureNotesReady();
                let notes_info = await Notes.GetNoteHistoryInfo(v);
                CallWeb('show-history-notes', notes_info)
            },
            "get-note-his-diff":async function(v){
                await EnsureNotesReady();
                let his_note = await Notes.GetNoteHistory(v);
                CallWeb('show-note-his-diff', his_note)
            },
            "set-default-note":async function(v){
                await EnsureNotesReady();
                let note_id = v.note_id;
                await Notes.SetDefaultNoteId(note_id);
                ctx.sysParams.default_note = note_id;
                console.log(MyDate.Now() + " set default note id: " + note_id);
            },
            "show-default-note":async function(v){
                // 返回默认笔记ID给前端
                CallWeb('show-default-note', ctx.sysParams.default_note);
            },
            "open-file-dialog":async function(v){
                // 弹出文件选择对话框，只支持md文件，可多选
                const { canceled, filePaths } = await dialog.showOpenDialog(ctx.mainWindow, {
                    title: '打开本地md文件',
                    filters: [{ name: 'Markdown', extensions: ['md'] }],
                    properties: ['openFile', 'multiSelections']
                });
                if(!canceled && filePaths && filePaths.length > 0){
                    CallWeb('open-local-files', filePaths);
                }
            },
            "new-file-dialog":async function(v){
                // 弹出保存对话框，选择目录并命名新md文件，创建后打开
                const { canceled, filePath } = await dialog.showSaveDialog(ctx.mainWindow, {
                    title: '新建md文件',
                    defaultPath: 'new.md',
                    filters: [{ name: 'Markdown', extensions: ['md'] }]
                });
                if(canceled || !filePath) return;
                try{
                    // 未带.md后缀时自动补全
                    let finalPath = filePath.toLowerCase().endsWith('.md') ? filePath : filePath + '.md';
                    if(!MyFile.IsExist(finalPath)){
                        // 不存在时创建空文件
                        MyFile.SyncSave(finalPath, '');
                        SendInfoToWeb("已创建 " + path.basename(finalPath));
                    }else{
                        // 已存在时不覆盖（避免误替换丢内容），直接打开原文件
                        SendInfoToWeb("文件已存在，直接打开: " + path.basename(finalPath));
                    }
                    CallWeb('open-local-files', [finalPath]);
                }catch(e){
                    SendErrorToWeb("创建文件失败: " + e.message);
                }
            },
            "open-files-new-process":function(paths){
                // 以文件路径为启动参数新开一个独立进程（当前为笔记模式时使用，不影响当前笔记界面）
                try{
                    // 开发模式execPath为electron.exe，需附带应用目录；打包后execPath即应用exe
                    let args = app.isPackaged ? paths.slice() : [ROOT_DIR].concat(paths);
                    let child = spawn(process.execPath, args, {detached: true, stdio: 'ignore'});
                    child.on('error', (e) => { SendErrorToWeb("新开进程失败: " + e.message); });
                    child.unref();
                    SendInfoToWeb("已在新进程中打开 " + paths.length + " 个文件");
                }catch(e){
                    SendErrorToWeb("新开进程失败: " + e.message);
                }
            },
            "set-window-title":function(v){
                // 设置窗口标题（文件模式下以文件名开头，便于区分多个进程窗口）
                if(ctx.mainWindow && v){
                    ctx.mainWindow.setTitle(v);
                }
            },
            "set-window-icon":function(v){
                // 设置窗口图标（文件模式/笔记模式切换时动态更换，与标题同步；v: 'file'/'note'）
                if(ctx.mainWindow && v){
                    ctx.mainWindow.setIcon(GetWindowIconPath(v));
                    SetWindowMode(v);   // 同步当前模式，窗口尺寸记忆也随之区分
                }
            },
            "read-local-file":async function(v){
                try{
                    let content = MyFile.SyncRead(v.path);
                    let mtime = fs.statSync(v.path).mtimeMs;
                    CallWeb('load-local-file', {path: v.path, content: content, mtime: mtime, reload: !!v.reload});
                }catch(e){
                    SendErrorToWeb("读取文件失败 [" + v.path + "]: " + e.message);
                }
            },
            "list-md-dir":async function(v){
                // 列出目录下的子目录与 md 文件（文件树使用，懒加载单层）
                let dir = v && v.path;
                try{
                    if(!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()){
                        throw new Error('目录不存在');
                    }
                    let dirs = [], files = [];
                    for(let it of fs.readdirSync(dir, {withFileTypes:true})){
                        if(it.name.startsWith('.')){ continue; }   // 忽略隐藏项
                        let full = path.join(dir, it.name);
                        if(it.isDirectory()){
                            dirs.push({name: it.name, path: full, isDir: true});
                        }else if(it.isFile() && /\.md$/i.test(it.name)){
                            files.push({name: it.name, path: full, isDir: false});
                        }
                    }
                    let byName = (a, b) => a.name.localeCompare(b.name, undefined, {numeric:true, sensitivity:'base'});
                    dirs.sort(byName);
                    files.sort(byName);
                    CallWeb('md-dir-listed', {path: dir, entries: dirs.concat(files)});
                }catch(e){
                    CallWeb('md-dir-listed', {path: dir, error: e.message});
                }
            },
            "watch-file":function(v){
                // 监听本地文件变化，检测外部修改（磁盘一变立即回调，无需轮询）
                if(v && v.path) WatchLocalFile(v.path);
            },
            "unwatch-file":function(v){
                if(v && v.path) UnwatchLocalFile(v.path);
            },
            "save-local-file":async function(v){
                try{
                    MyFile.SyncSave(v.path, v.content);
                    let mtime = fs.statSync(v.path).mtimeMs;
                    CallWeb('local-file-saved', {path: v.path, content: v.content, mtime: mtime});
                }catch(e){
                    SendErrorToWeb("保存文件失败 [" + v.path + "]: " + e.message);
                }
            },
            "md-config-get":function(v){
                // 返回MD配置（不存在时返回空对象，由前端合并默认值）
                // ini存储为JSON字符串，读取时反序列化
                let cfg = ctx.conf.GetOrSet('md_config', {});
                if(typeof cfg == 'string'){
                    try{ cfg = JSON.parse(cfg); }catch(e){ cfg = {}; }
                }
                CallWeb('md-config-value', cfg);
            },
            "md-config-set":function(v){
                // 保存MD配置到 sys.conf
                ctx.conf.Set('md_config', v);
            },
            "ui-config-get":function(v){
                // 返回界面字体设置（不存在时返回空对象，由前端合并默认值）
                // ini存储为JSON字符串，读取时反序列化
                let cfg = ctx.conf.GetOrSet('ui_config', {});
                if(typeof cfg == 'string'){
                    try{ cfg = JSON.parse(cfg); }catch(e){ cfg = {}; }
                }
                CallWeb('ui-config-value', cfg);
            },
            "ui-config-set":function(v){
                // 保存界面字体设置到 sys.conf
                ctx.conf.Set('ui_config', v);
            },
            "diff-config-get":function(v){
                // 返回diff面板设置（不存在时返回空对象，由前端合并默认值）
                // ini存储为JSON字符串，读取时反序列化
                let cfg = ctx.conf.GetOrSet('diff_config', {});
                if(typeof cfg == 'string'){
                    try{ cfg = JSON.parse(cfg); }catch(e){ cfg = {}; }
                }
                CallWeb('diff-config-value', cfg);
            },
            "diff-config-set":function(v){
                // 保存diff面板设置到 sys.conf
                ctx.conf.Set('diff_config', v);
            },
            "save-md-image":async function(v){
                // 把拖入MD编辑器的图片保存为本地文件，回调相对路径给前端替换blob链接
                // 参数: {token, mdDir, mdName, dirRule, dataUrl}；token为blob url，用于回调关联
                try{
                    if(!v || !v.mdDir || !v.dataUrl){
                        throw new Error('保存图片参数不完整');
                    }
                    let dir = ResolveImageDir(v.mdDir, v.mdName||'', v.dirRule);
                    let ext = ExtFromDataUrl(v.dataUrl);
                    // 时间戳+序号生成文件名，避免覆盖已有图片
                    let base = 'img_' + Date.now();
                    let idx = 1;
                    let filePath = path.join(dir, base + ext);
                    while(fs.existsSync(filePath)){
                        filePath = path.join(dir, base + '_' + (idx++) + ext);
                    }
                    fs.mkdirSync(dir, {recursive:true});
                    let base64 = String(v.dataUrl).split(',')[1] || '';
                    fs.writeFileSync(filePath, Buffer.from(base64, 'base64'));
                    // 相对路径以 md 文件所在目录为基准，反斜杠统一转正斜杠写入markdown
                    let relPath = path.relative(v.mdDir, filePath).split(path.sep).join('/');
                    CallWeb('md-image-saved', {token: v.token, relPath: relPath});
                }catch(e){
                    // 失败回传error，由前端自行回退base64；不用SendErrorToWeb避免全局弹错
                    CallWeb('md-image-saved', {token: v && v.token, error: e.message});
                }
            },
            "export-assets":function(v){
                // 返回导出所需的静态资源：milkdown.min.css（含公式时才内嵌 KaTeX 字体）+ 导出专用样式
                try{
                    let milkdownCss = MyFile.SyncRead(path.join(ROOT_DIR, 'lib/milkdown/milkdown.min.css'));
                    let exportCss = MyFile.SyncRead(path.join(ROOT_DIR, 'res/export-embed.css'));
                    CallWeb('export-assets-result', {
                        milkdownCss: EmbedFontsAsBase64(milkdownCss, !!(v && v.math)),
                        exportCss: exportCss,
                    });
                }catch(e){
                    CallWeb('export-assets-result', {error: e.message});
                }
            },
            "img-read-base64":function(v){
                // 把图片路径批量读取为base64 dataUrl，供导出HTML内嵌（失败项带error，不回退全局弹错）
                let token = v && v.token;
                let paths = (v && v.paths) || [];
                let results = paths.map(src => {
                    try{
                        let p = FileUrlToPath(src);
                        let buf = fs.readFileSync(p);
                        let mime = MimeFromExt(p);
                        return {src: src, dataUrl: 'data:' + mime + ';base64,' + buf.toString('base64')};
                    }catch(e){
                        return {src: src, error: e.message};
                    }
                });
                CallWeb('img-base64-result', {token: token, results: results});
            },
            "export-dialog":async function(v){
                // 弹出导出保存对话框
                let format = v && v.format;
                let defaultName = v && v.defaultName;
                let defaultDir = v && v.defaultDir;
                let title, filters;
                if(format === 'pdf'){
                    title = '导出为 PDF'; filters = [{name: 'PDF', extensions: ['pdf']}];
                }else if(format === 'doc'){
                    title = '导出为 Word (.docx)'; filters = [{name: 'Word 文档', extensions: ['docx']}];
                }else{
                    title = '导出为 HTML'; filters = [{name: 'HTML', extensions: ['html', 'htm']}];
                }
                let defaultPath = path.join(defaultDir || app.getPath('documents'), defaultName || 'export');
                const { canceled, filePath } = await dialog.showSaveDialog(ctx.mainWindow, {
                    title: title,
                    defaultPath: defaultPath,
                    filters: filters,
                });
                CallWeb('export-dialog-result', {canceled: canceled, filePath: filePath || ''});
            },
            "export-save":async function(v){
                // 把组装好的HTML导出为指定格式文件（html直接写文件，doc用html-to-docx转成原生.docx，pdf走隐藏窗口printToPDF）
                let format = v && v.format;
                let filePath = v && v.filePath;
                let html = v && v.html;
                try{
                    if(!filePath || html == null){
                        throw new Error('导出参数不完整');
                    }
                    let finalPath = EnsureExportExt(filePath, format);
                    if(format === 'pdf'){
                        await ExportToPdf(finalPath, html);
                    }else if(format === 'doc'){
                        await ExportToDocx(finalPath, html);
                    }else{
                        MyFile.SyncSave(finalPath, html);
                    }
                    CallWeb('export-result', {ok: true, filePath: finalPath});
                }catch(e){
                    CallWeb('export-result', {ok: false, error: e.message});
                }
            },
        }
        ProcessWebCall[msg.type](value);
    } catch (error) {
        SendErrorToWeb(error.message)
    }
}

module.exports = { HandleWebMsg }
