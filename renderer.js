/// <reference path="./util/my_util.js" />

// 页面渲染逻辑
// 注意：多进程运行且各文件进程使用独立Chromium档案目录（见main.js槽位方案说明），
// localStorage/cookie等浏览器存储跨进程不可见，禁止用于保存应用数据（仅可用内存变量）

let note_data = { last_note_range:null, last_note:{}, first_open:true };
// 本地文件编辑模式状态（只支持md文件）
// files: [{path, name, content(磁盘已保存内容), working(编辑中内容), md_shown(该文件的编辑器模式)}]
// readonly: 文件模式下是否只读（默认只读；只读时禁止保存/替换/新建，编辑器不可编辑）
let file_data = { mode:false, files:[], cur_index:-1, readonly:true };
// MD 编辑器配置（持久化到 sys.conf，键名 md_config）
// bullet: 无序列表控制符；bulletOrdered: 有序列表后缀；emphasis/strong: 强调/加粗符
// latex: 数学公式开关；toc: 目录显示开关；escape_chars: 是否自动转义 _ * 等符号
// img_store: 图片存储方式 'base64'|'local'；img_dir_rule: 本地图片存放规则（仅文件模式，{mdname}为md文件名）
let g_md_config = { bullet:'-', bulletOrdered:'.', emphasis:'*', strong:'*', latex:true, toc:true, escape_chars:false, img_remote:false, img_store:'local', img_dir_rule:'images/{mdname}' };
// 同步符号类配置到打包库的运行时全局，md编辑器序列化时读取（见milkdown.min.js补丁）
function SyncMdCfgGlobal(){
    globalThis.__MD_CFG = {
        bullet: g_md_config.bullet,
        bulletOrdered: g_md_config.bulletOrdered,
        emphasis: g_md_config.emphasis,
        strong: g_md_config.strong,
        escapeChars: g_md_config.escape_chars,
    };
}
SyncMdCfgGlobal();

// diff 面板设置（持久化到 sys.conf，键名 diff_config）
// mode: 比对模式 'char'|'word'|'line'；regex: 行文本过滤正则；excludeRegex: 排除正则
// onlyChanges: 是否只显示变更行（默认false，即显示全部内容）
let g_diff_config = {};

// 界面字体设置（持久化到 sys.conf，键名 ui_config）
// font_family: 字体白名单 id；font_size: 字号档位 small|normal|large|xlarge
let g_ui_config = { font_family:'system', font_size:'normal' };
const UI_FONT_FAMILIES = ['system', 'yahei', 'pingfang', 'sourcehan', 'songti', 'kaiti'];
const UI_FONT_SIZES = ['small', 'normal', 'large', 'xlarge'];
// 各字体选项用于检测的候选字体名：任一存在即视为可用（覆盖不同系统的常见别名）
const UI_FONT_FAMILY_CANDIDATES = {
    yahei: ['Microsoft YaHei', 'Microsoft YaHei UI'],
    pingfang: ['PingFang SC', 'PingFang TC', 'PingFang HK'],
    sourcehan: ['Source Han Sans SC', 'Source Han Sans CN', 'Source Han Sans', 'Noto Sans CJK SC', 'Noto Sans SC'],
    songti: ['SimSun', 'Songti SC', 'STSong', 'Noto Serif CJK SC', 'Noto Serif SC', 'AR PL UMing CN'],
    kaiti: ['KaiTi', 'Kaiti SC', 'STKaiti', 'AR PL UKai CN'],
};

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
function RealizeCacheOnString(md){
    if(!md) return md;
    return md.replace(/!\[([^\]]*)\]\((blob:[^)\s]+)\)/g, (all, alt, url)=>{
        return g_blobCache.has(url) ? ('![' + alt + '](' + g_blobCache.get(url) + ')') : all;
    });
}

// 用最新编辑器 markdown 重新应用缓存，写入 #last-note 并驱动保存/TOC（不回写编辑器）
function OnImageCacheUpdated(){
    let md = '';
    try{ md = (md_editor_state.crepe ? md_editor_state.crepe.getMarkdown() : '') || ''; }catch(e){ md = ''; }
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
    // 收集未处理的 blob 链接并发起异步现实化
    if(/\]\((blob:[^)\s]+)\)/.test(md)){
        md.replace(/!\[([^\]]*)\]\((blob:[^)\s]+)\)/g, (all, alt, url)=>{
            if(!g_blobCache.has(url) && !g_pendingImgs.has(url)){
                RealizeOneBlob(url).then(final=>{
                    if(!g_blobCache.has(url)) g_blobCache.set(url, final);
                    OnImageCacheUpdated();
                }).catch(()=>{
                    if(!g_blobCache.has(url)) g_blobCache.set(url, '');
                    OnImageCacheUpdated();
                });
            }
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

// 缓存上一次 gutter 的行文本，用于增量更新
// 缓存上一次 gutter 的内容（用于快速跳过无变更情况）
// (moved into function-private closure below)

// 监听后台发来的事件
if(typeof window.electronAPI != 'undefined'){
    window.electronAPI.OnBgErrorMsg((_event, value) => {
        MyModal.Alert("Error: " + value);
    })
    window.electronAPI.OnSysCall((_event, msg) => {
        let value = msg.data;
    
        console.debug("handle from sys: " + msg.type + ' ' + JSON.stringify(value).substring(0, 100))
    
        var ProcessSysCall = {
            "compare-text":function(v){
                // 进行文本对比
                ShowDiffToolPanel();
            },
            "modify-last-note":function(v){
                if(file_data.mode){
                    // 文件模式下只记录笔记数据（如保存完成通知），返回笔记模式时恢复显示
                    note_data.last_note = v;
                    return;
                }
                UpdateLastNote(v);
            },
            "show_search_results":function(v){
                ShwoResult(v);
            },
            "info-on-bg":function(v){
                Info(v);
            },
            "modal-to-web":function(v){
                // 从后台发来的消息，弹出模态框
                MyModal.Alert("<div class='ModalInfoDiv'>" + value + "</div>", null, 800);
            },
            "save-note":function(v){
                if(file_data.mode){
                    // 文件模式下保存当前本地文件
                    SaveCurLocalFile();
                }else{
                    SaveAndUpdateNote();
                }
            },
            "update-note-detail":function(v){
                UpdateDetail(v.name, v.id, v.content);
            },
            "check-modify-before-close":function(v){
                if(file_data.mode){
                    // 文件模式：检查所有打开文件的未保存修改
                    if(HasUnsavedFiles()){
                        MyModal.Confirm("是否丢弃修改,直接退出 ？", function(){
                            CallSys("close-app");
                        }, function(){
                            Info("请先保存修改再退出");
                        }, null, "文件内容已被修改", 600, 100);
                    }else{
                        CallSys("close-app");
                    }
                }else if(IsLastModify()){
                    MyModal.Confirm("是否丢弃修改,直接退出 ？", function(){
                        CallSys("close-app");
                    }, function(){
                        Info("请先保存修改再退出");
                    }, null, "笔记内容已被修改", 600, 100);
                }else{
                    CallSys("close-app");
                }
            },
            "trigger-open-file":function(v){
                // 菜单触发打开本地文件
                OpenLocalFileDialog();
            },
            "open-local-files":function(paths){
                // 文件选择对话框选择的文件：文件模式直接在当前窗口打开，笔记模式新开独立进程
                if(!Array.isArray(paths) || paths.length == 0) return;
                if(file_data.mode){
                    DoOpenFiles(paths);
                }else{
                    // 笔记模式：新开进程打开文件，当前笔记界面不受影响
                    CallSys('open-files-new-process', paths);
                }
            },
            "startup-open-local-files":function(paths){
                // 本进程启动参数携带的文件（即新开的文件进程），直接进入文件模式
                if(!Array.isArray(paths) || paths.length == 0) return;
                DoOpenFiles(paths);
            },
            "load-local-file":function(v){
                // 后台读取本地文件完成
                if(v.reload){
                    // 外部修改重载：更新已打开文件的缓存
                    let f = file_data.files.find(x => x.path === v.path);
                    if(f){ ReloadLocalFile(f, v.content, v.mtime); return; }
                }
                AddLocalFile(v.path, v.content, v.mtime);
            },
            "md-dir-listed":function(v){
                // 文件树目录读取结果
                if(window.FileTree){ FileTree.onDirListed(v); }
            },
            "local-file-saved":function(v){
                // 后台保存本地文件完成
                let f = file_data.files.find(x => x.path === v.path);
                if(!f) return;
                f.content = v.content;
                f.mtime = v.mtime;   // 保存后的mtime，避免触发外部修改检测
                if(file_data.files[file_data.cur_index] === f){
                    // 当前文件：working取编辑器实时内容（保存期间可能继续编辑）
                    f.working = GetCurModifyNoteContent();
                }else{
                    f.working = v.content;
                }
                Info("已保存《" + f.name + "》");
                RenderFileTabs();
            },
            "file-external-changed":function(v){
                // 主进程fs.watch监听到文件变化：比较mtime判断是否为外部修改
                if(!file_data.mode) return;
                HandleFileMtimeChanged(v.path, v.mtime);
            },
            "md-image-saved":function(v){
                // save-md-image 写盘回调：完成 blob 链接现实化（失败则由 RealizeOneBlob 回退 base64）
                let p = v && g_pendingImgs.get(v.token);
                if(!p) return;
                g_pendingImgs.delete(v.token);
                if(v && v.relPath && !v.error){
                    p.resolve(v.relPath.replace(/\\/g, '/'));
                }else{
                    p.reject((v && v.error) || '图片保存失败');
                }
            },
            'show-all-note-names':function(note_names){
                ShowNoteList(note_names);
            },
            'show-history-notes':function(notes_info){
                ShowHistoryNoteList(notes_info);
            },
            "show-note-his-diff":function(his_note){
                // 历史记录可能已被清理
                if(!his_note){
                    MyModal.Alert("历史笔记不存在或已被清理");
                    return;
                }
                // 如果内容相同则提示
                if(his_note.content == note_data.last_note.content){
                    MyModal.Alert("历史笔记与当前笔记最新保存内容相同");
                    return;
                }
                ShowDiff(his_note.content, note_data.last_note.content);
            },
            "show-default-note":function(default_note_id){
                EditSearchDetail(default_note_id);
                note_data.first_open = true;
            },
            "md-config-value":function(v){
                // 后台返回MD配置，合并到默认值并应用
                if(v && typeof v == 'object'){
                    for(let k in g_md_config){
                        if(v[k] !== undefined){ g_md_config[k] = v[k]; }
                    }
                }
                SyncMdCfgGlobal();
                ApplyMdConfigUI();
                // 编辑器可能已按默认配置创建（如Latex开关），需按配置重建以生效
                if(md_editor_state.shown && md_editor_state.crepe){
                    ShowMdEditor('self');
                }
            },
            "md-config-open":function(v){
                // 顶部菜单 Settings > MD 配置 触发
                ShowMdConfigModal();
            },
            "ui-config-value":function(v){
                // 后台返回字体设置：非法值回退默认，避免样式属性出现未知值
                let cfg = NormalizeUiConfig(v);
                g_ui_config.font_family = cfg.font_family;
                g_ui_config.font_size = cfg.font_size;
                ApplyUiConfig();
            },
            "ui-config-open":function(v){
                // 顶部菜单 Settings > 字体设置 触发
                ShowUiConfigModal();
            },
            "diff-config-value":function(v){
                // 后台返回diff面板设置，合并到内存（之后打开的对比窗口生效）
                if(v && typeof v == 'object'){
                    for(let k in v){
                        if(v[k] !== undefined){ g_diff_config[k] = v[k]; }
                    }
                }
            },
        }
        if(ProcessSysCall[msg.type]){
            ProcessSysCall[msg.type](value);
        }
    })
}


// 向后台发送消息
function CallSys(type, obj=null){
    var msg = {type:type, data:obj}

    console.debug("send to sys: " + type + ' ' + MyString.LogData(obj, 200))

    if(typeof window.electronAPI != 'undefined'){
        window.electronAPI.CallSys(msg);
    }
}

function SaveAndUpdateNote(new_id = null){
    let content = GetCurModifyNoteContent();
    if(content == note_data.last_note.content){
        Info("数据未修改，无需保存");
        return;
    }
    Info('开始保存 ...');
    function GetTitle(content){
        let pos = content.indexOf('\n');
        return content.substr(0, pos == -1 ? content.length : pos)
    }
    if(new_id != null){
        // 修改当前并跳转到新笔记
        CallSys("save_and_up_note", {note:{
            id:note_data.last_note.id,
            name:GetTitle(content),
            content:content,
        }, new_note_id:new_id});
    }else{
        // 修改当前笔记
        CallSys("save_note", {
            id:note_data.last_note.id,
            name:GetTitle(content),
            content:content,
        });
    }
}


function Info(str){
    $('#bottom-info').text(MyDate.Now() + " " + str);
}

function ShowError(str){   
    MyModal.Alert("Error: " + str);
    // Info("Error: " + str);
}

function ShwoResult(v){
    $("#search-res").empty();
    for (var i = 0; i <v.length; i++) {
        let new_item = $('<pre class="res-item"></pre>');
        new_item.text( v[i].str);
        new_item.attr('nid', v[i].id);
        new_item.attr('key', v[i].key.join('|'));
        new_item.attr('range', v[i].range);
        let item_div = $('<fieldset class="snippet-item"> <legend class="res-item-title">' + v[i].name + '</legend></fieldset>');
        item_div.append(new_item)
        $("#search-res").append(item_div);
    }
    ShowBoard("#search-res-board");

    $(".res-item").dblclick(function(e) {
        let item_dom = $(e.target);
        ShowDetail(item_dom.attr("nid"), item_dom.attr("key"), item_dom.attr("range"));
        // EditSearchDetail(item_dom.attr("nid"), item_dom.attr("range"));
    });

    // 创建右键菜单
    $.contextMenu({
        // define which elements trigger this menu
        selector: ".res-item",
        // define the elements of the menu
        items: {
            edit: { name: "编辑", callback: function(key, opt){
                EditSearchDetail($(this).attr("nid"), $(this).attr("range"));
            }},
            detail: { name: "查看详情", callback: function(key, opt){
                var item_dom = $(this);
                ShowDetail(item_dom.attr("nid"), item_dom.attr("key"), item_dom.attr("range"));
            }},
        }
    });

    // 关键字着色,对每个res-item元素进行关键字着色，关键字为key属性
    $(".res-item").each(function(index, ele_dom){
        let ele = $(ele_dom);
        let key = ele.attr('key').split('|');
        for(var cur_key of key) {
            ele.mark(cur_key, {
                className: "mark-highlight",
                separateWordSearch:false,
            });
        }
    });

    Info("已更新" + v.length + "条搜索结果");
}

function ShowBoard(dom_str){
    $(".board").hide();
    $(dom_str).show();
}

// 首次打开及后续保存后更新界面显示数据
function UpdateLastNote(v){
    // 数据更新必须放在最前面，否则md编辑器打开会报异常
    note_data.last_note = v;
    var last_note_ele = $("#last-note");
    $("#last-note-title").text(v.name);
    last_note_ele.val(v.content)

    // 字体类型切换需在行号测量前完成，否则测量使用旧字体导致折行不准
    if(v.name[0] == '#'){
        // 设置字体为等宽字体
        last_note_ele.addClass('equal-width-font');
    }else{
        // 设置字体为默认字体
        last_note_ele.removeClass('equal-width-font');
    }

    // 同步左侧行号列
    // 大笔记的全量折行测量需模拟排版、较耗时，延后到首帧渲染后空闲时执行：
    // 先让笔记文本显示出来，行号列稍后跟上（完成后再补一次滚动同步对齐）。
    // 延迟执行时读取当前文本而非快照，期间若有编辑/模式切换也能测量到最新内容
    if(v.content && v.content.length > 50000){
        var run_gutter = function(){
            UpdateLastNoteGutter($("#last-note").val());
            $("#last-note").trigger('scroll');
        };
        if(window.requestIdleCallback){
            requestIdleCallback(run_gutter, {timeout: 500});
        }else{
            setTimeout(run_gutter, 50);
        }
    }else{
        UpdateLastNoteGutter(v.content);
        // 触发滚动同步
        $("#last-note").trigger('scroll');
    }

    // 根据文件标题自动确定编辑器类型
    if(note_data.first_open){
        // 首次打开时的逻辑
        // 文件加载或切换时如果当前标题以#开头则切换到md模式
        if(v.name[0] == '#'){
            ShowMdEditor();
            // 设置一定延时后重置界面大小，避免md还未初始化就绪
            setTimeout(InitSize, 1000);
        }else{
            // 文件加载或切换时如果当前标题不以#开头则切换到非md模式
            if(md_editor_state.shown){
                // 由于md中的文本有可能被自动格式化，因此不能更新到#last-note
                HideMdEditor(false);
            }
            InitSize();
        }
    }else{
        // 软件已打开，只是更新数据时的逻辑
        // 如果是md模式则重建编辑器以更新内容（#last-note 已在上面更新为 v.content）
        if(md_editor_state.shown){
            ShowMdEditor();
        }
    }

    // 触发input
    TriggerNoteInput();

    if(note_data.last_note_range){
        // 跳转到指定位置
        setTimeout(()=>{
            MyScroll.ToTextareaPosition('#last-note', note_data.last_note_range[0]);
            note_data.last_note_range = null;
        }, 300);
    }else{
        // 默认滚动到文件末尾
        if(note_data.first_open){
            // 大文本布局是渐进完成的，且行号列渲染会改变文本区宽度使内容重新换行，
            // 滚动后scrollHeight仍会增长，需监测并补滚至布局稳定
            var scroll_to_end = function(){
                last_note_ele.animate({scrollTop: last_note_ele.prop("scrollHeight") + 'px'}, 200, function(){
                    // 动画完成后重新同步行号滚动（animate 不触发 scroll 事件）
                    $("#last-note").trigger('scroll');
                });
            };
            scroll_to_end();
            var prev_h = last_note_ele.prop("scrollHeight");
            var watch_growth = function(left){
                var h = last_note_ele.prop("scrollHeight");
                if(h > prev_h + 5){
                    prev_h = h;
                    scroll_to_end();
                }
                if(left > 0) setTimeout(function(){ watch_growth(left - 1); }, 250);
            };
            setTimeout(function(){ watch_growth(7); }, 300);
            note_data.first_open = false;
        }
    }

    $("#edit-flag").removeClass('visible');
    Info("已重新加载《" + v.name + "》");
}


// 初始化上一次测量相关数据 (moved into function-private closure below)
// 更新左侧行号列（从0开始计数），保持与文本内容行数同步
/**
 * 更新编辑器左侧行号列
 * 
 * 标准做法（CodeMirror/Ace/Monaco 均采用此策略）：
 *   - 测量阶段：用隐藏 div 模拟 textarea 换行，计算每逻辑行的可视行数
 *   - 渲染阶段：从首个变更行开始全量重建 DOM（DOM 创建开销远小于测量开销）
 *   - 缓存：上次每行的可视行数 + 内容 + 宽度，用于增量跳过
 * 
 * 性能关键：offsetHeight 触发强制重排，只有内容/宽度变化时才需要重新测量。
 * 优化手段：通过正反向比较找到最小变更区间，只测变更行。
 */
const UpdateLastNoteGutter = (function(){
    var _prevContent = null;        // 上次完整内容
    var _prevWidth = null;           // 上次 textarea 可用宽度（px）
    var _prevVisualCounts = [];      // 上次每逻辑行的可视行数
    var _measureDiv = null;          // 复用的测量用隐藏 div
    var _prevFontSig = null;         // 上次测量时的字体签名（字体变化需重新测量）
    var _prevBase = null;            // 上次渲染的行号起始值（模式切换时需强制重绘）

    return function(content){
        var gutter = document.getElementById('last-note-gutter');
        var ta = document.getElementById('last-note');
        if (!gutter || !ta) return;

        // 行号列宽度随行号字号缩放（字体设置可改变侧栏字号）
        var CalcGutterWidth = function(digits){
            var gs = window.getComputedStyle(gutter);
            var font_size = parseFloat(gs.fontSize) || 12;
            return Math.min(140, Math.max(20, Math.round(digits * font_size * 0.667 + 8))) + 'px';
        };

        // 行号起始值：文件模式从1开始，笔记模式保持从0开始
        var lineNoBase = file_data.mode ? 1 : 0;

        // 0. 分割逻辑行（提前，用于估算 gutter 宽度）
        var lines = (content == null) ? [''] : content.split('\n');

        // 0a. 预先估算 gutter 宽度并设置，稳定 flex 布局后再测量 clientWidth
        //     估算值偏保守（按逻辑行数算位数），精确值在步骤 9 修正
        var estDigits = String(Math.max(0, lines.length - 1)).length;
        gutter.style.width = CalcGutterWidth(estDigits);

        var style = window.getComputedStyle(ta);

        // 1. 计算当前可用宽度（textarea 内容区宽度）
        var paddingLeft = parseFloat(style.paddingLeft) || 0;
        var paddingRight = parseFloat(style.paddingRight) || 0;
        var contentWidth = Math.max(0, ta.clientWidth - paddingLeft - paddingRight);

        // 1a. 编辑区隐藏时（md模式下last-note-wrapper不可见）clientWidth为0，
        //     此时按0宽度测量会产生错误的折行缓存，直接跳过等待可见时再测量
        if (contentWidth <= 0) return;

        // 5. 初始化/更新测量用隐藏 div
        if (!_measureDiv) {
            _measureDiv = document.createElement('div');
            _measureDiv.style.position = 'absolute';
            _measureDiv.style.visibility = 'hidden';
            _measureDiv.style.top = '-9999px';
            _measureDiv.style.left = '-9999px';
            _measureDiv.style.whiteSpace = 'pre-wrap';
            // 与 textarea 折行行为完全一致（textarea 无 word-break/overflow-wrap 设置）
            _measureDiv.style.wordBreak = 'normal';
            _measureDiv.style.overflowWrap = 'normal';
            _measureDiv.style.boxSizing = 'content-box';
            _measureDiv.style.padding = '0px';
            _measureDiv.style.border = '0';
            _measureDiv.style.margin = '0';
            document.body.appendChild(_measureDiv);
        }

        // 5a. 字体变化时（笔记/文件模式切换等宽字体、md笔记自动切换字体等）
        //     同步测量div字体并使缓存失效，否则折行测量全部不准
        var fontSig = style.fontFamily + '|' + style.fontSize + '|' + style.lineHeight + '|' + style.fontWeight;
        if (_prevFontSig !== fontSig) {
            _prevFontSig = fontSig;
            _measureDiv.style.font = style.font;
            _measureDiv.style.fontSize = style.fontSize;
            _measureDiv.style.fontFamily = style.fontFamily;
            _measureDiv.style.lineHeight = style.lineHeight;
            _measureDiv.style.fontWeight = style.fontWeight;
            _prevContent = null;
            _prevVisualCounts = [];
        }

        // 2. 字体、内容、宽度和行号起始值都没变 → 无需任何操作
        if (_prevWidth === contentWidth && content === _prevContent && _prevBase === lineNoBase) return;

        _measureDiv.style.width = contentWidth + 'px';

        // 3.5 从测量 div 实测单行实际高度（比解析 style.lineHeight 精确）
        _measureDiv.textContent = 'x';
        var actualLineHeight = _measureDiv.offsetHeight;

        // 批量测量 [from, to) 行的可视行数：拼HTML一次性写入再统一读取高度，
        // 全程只触发一次强制布局（逐行 set+read 会每行都强制布局，大文件时慢一个数量级）
        var MeasureLines = function(from, to){
            var counts = new Array(Math.max(0, to - from));
            if(to <= from) return counts;
            var parts = new Array(to - from);
            for(var i = from; i < to; i++){
                // 转义文本避免内容中的标签被解析（& < > 足够，引号在文本节点无影响）
                parts[i - from] = '<div>' + String(lines[i] == '' ? ' ' : lines[i]).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') + '</div>';
            }
            _measureDiv.innerHTML = parts.join('');
            var nodes = _measureDiv.childNodes;
            for(var i = 0; i < nodes.length; i++){
                counts[i] = Math.max(1, Math.ceil(nodes[i].offsetHeight / actualLineHeight - 0.001));
            }
            _measureDiv.textContent = '';
            return counts;
        };

        // 4. 计算每逻辑行的可视行数（行号起始值变化时走全量重建，否则内容未变时增量路径会跳过重绘）
        var cacheValid = (_prevWidth === contentWidth && _prevVisualCounts.length > 0 && _prevBase === lineNoBase);
        var visualCounts = new Array(lines.length);
        var totalVisual = 0;      // 总可视行数
        var startIdx = 0;         // 第一个需要重建 DOM 的逻辑行索引
        var suffixStart, oldSuffixStart; // 变更区间结束位置（增量渲染用）

        if (cacheValid) {
            // ----- 6a. 缓存有效：增量计算，只测变更行 -----
            var prevLines = _prevContent.split('\n');

            // 正向查找第一个变更行
            startIdx = 0;
            var minLen = Math.min(prevLines.length, lines.length);
            while (startIdx < minLen && prevLines[startIdx] === lines[startIdx]) startIdx++;

            if (startIdx < lines.length || lines.length !== prevLines.length) {
                // 反向查找最后一个变更行（从末尾向 startIdx 比较）
                suffixStart = lines.length;
                oldSuffixStart = prevLines.length;
                var li = prevLines.length - 1;
                var ci = lines.length - 1;
                while (li >= startIdx && ci >= startIdx && prevLines[li] === lines[ci]) {
                    li--;
                    ci--;
                }
                suffixStart = ci + 1;
                oldSuffixStart = li + 1;

                // 复制未变化的前缀
                for (var i = 0; i < startIdx; i++) {
                    visualCounts[i] = _prevVisualCounts[i];
                    totalVisual += visualCounts[i];
                }

                // 测量变更区间 [startIdx, suffixStart)
                var m_counts = MeasureLines(startIdx, suffixStart);
                for (var i = startIdx; i < suffixStart; i++) {
                    visualCounts[i] = m_counts[i - startIdx];
                    totalVisual += visualCounts[i];
                }

                // 复制未变化的后缀
                var offset = oldSuffixStart - suffixStart;
                for (var i = suffixStart; i < lines.length; i++) {
                    visualCounts[i] = _prevVisualCounts[i + offset];
                    totalVisual += visualCounts[i];
                }
            } else {
                // 完全没变化（极罕见，前面的 early-exit 应已拦截）
                return;
            }
        } else {
            // ----- 6b. 缓存无效：全量测量所有行 -----
            var m_counts = MeasureLines(0, lines.length);
            for (var i = 0; i < lines.length; i++) {
                visualCounts[i] = m_counts[i];
                totalVisual += visualCounts[i];
            }
        }

        // 7. 渲染 gutter 行号 DOM
        if (cacheValid) {
            // ----- 7a. 增量更新：只重建变更区间 [startIdx, suffixStart)，保留未变化后缀节点 -----
            // 删除旧变更区间节点 [startIdx, oldSuffixStart)
            var delEnd = Math.min(oldSuffixStart, gutter.childNodes.length);
            if (startIdx < delEnd) {
                var range = document.createRange();
                range.setStart(gutter, startIdx);
                range.setEnd(gutter, delEnd);
                range.deleteContents();
            }
            // 创建新变更区间节点 [startIdx, suffixStart)（空区间则不创建）
            var frag = document.createDocumentFragment();
            for (var i = startIdx; i < suffixStart; i++) {
                var cnt = visualCounts[i];
                var lnDiv = document.createElement('div');
                lnDiv.className = 'gutter-line';
                lnDiv.textContent = String(i + lineNoBase);
                lnDiv.style.height = (cnt * actualLineHeight) + 'px';
                frag.appendChild(lnDiv);
            }
            // 插入到 startIdx 位置（旧后缀节点之前）
            if (startIdx < gutter.childNodes.length) {
                gutter.insertBefore(frag, gutter.childNodes[startIdx]);
            } else {
                gutter.appendChild(frag);
            }
            // 若行数变化，更新后缀节点的行号和高度
            if (lines.length !== _prevContent.split('\n').length) {
                for (var i = suffixStart; i < lines.length; i++) {
                    var node = gutter.childNodes[i];
                    if (node) {
                        node.textContent = String(i + lineNoBase);
                        node.style.height = (visualCounts[i] * actualLineHeight) + 'px';
                    }
                }
            }
        } else {
            // ----- 7b. 全量重建：拼HTML一次性写入（比逐个createElement快数倍，行号为纯数字无转义问题） -----
            var html_parts = new Array(lines.length);
            for (var i = 0; i < lines.length; i++) {
                html_parts[i] = '<div class="gutter-line" style="height:' + (visualCounts[i] * actualLineHeight) + 'px">' + (i + lineNoBase) + '</div>';
            }
            gutter.innerHTML = html_parts.join('');
        }

        // 8. 缓存当前状态
        _prevContent = content;
        _prevWidth = contentWidth;
        _prevVisualCounts = visualCounts;
        _prevBase = lineNoBase;

        // 9. 自动调整 gutter 宽度（依据最大行号位数）
        try {
            var digits = String(Math.max(0, totalVisual - 1)).length;
            gutter.style.width = CalcGutterWidth(digits);
        } catch(e) { /* ignore */ }
    };
})();

var detail_data = {};
async function ShowDetail(note_id, key, range){
    CallSys("get-note-detail", note_id);
    detail_data.key = key.split('|');
    detail_data.range = range.split(',');
    ShowBoard("#res-detail-board");
}

function UpdateDetail(title, nid, content){
    $('#res-detail').prop('title', title)
    $('#res-detail').attr('nid', nid)
    $('#res-detail').attr('range', detail_data.range)
    $('#res-detail').text(content)

    // 跳转到指定位置
    setTimeout(()=>{ 
        MyScroll.ScrollToTextPosition('#res-detail', detail_data.range[0], detail_data.range[1], false);

        // 关键字着色
        for(var cur_key of detail_data.key) {
            $("#res-detail").mark(cur_key, {
                className: "mark-highlight",
                separateWordSearch:false,
            });
        }
    }, 200);
}

function GetCurModifyNoteContent(){
    // 只读文件模式：md编辑器可能已自动格式化内容，直接返回保存的原始内容，避免误报"变更"
    if(GetFileReadonly()){
        return $("#last-note").val();
    }
    if (md_editor_state.shown && md_editor_state.crepe){
        try {
            // 编辑器内图片仍是 blob 临时链接，导出前统一现实化为持久链接（base64/相对路径），
            // 避免 blob 反向覆盖 #last-note 与已保存内容
            return RealizeCacheOnString(md_editor_state.crepe.getMarkdown());
        } catch (error) {
            //ShowError("get md editor error, " + error);
            return $("#last-note").val();
        }
    }else{
        return $("#last-note").val();
    }
}

function IsLastModify(){
    if(file_data.mode){
        let f = CurFile();
        return f ? (GetCurModifyNoteContent() != f.content) : false;
    }
    return GetCurModifyNoteContent() != note_data.last_note.content;
}

async function EditSearchDetail(detail_id, range = null){
    function LoadAndJupmToNote(note_id, range){
        if(range != null){
            note_data.last_note_range = range.split(',');
        }
    
        HideMdEditor(false);
        // 拉取最新的note进行编辑
        CallSys('get-last-note', note_id)
    
        ShowBoard('#last-note-board');
    }

    if(IsLastModify()){
        MyModal.Confirm("笔记内容本地变更尚未保存，是否保存后跳转（取消按钮表示既不保存也不跳转）？", function(){
            // 保存last note并拉取选中的笔记
            SaveAndUpdateNote(detail_id);
            LoadAndJupmToNote(detail_id, range);
        }, function(){
            Info("需要保存修改内容后才能进行新内容编辑，已取消进入新内容编辑");
        },{ text:"丢弃变更", fun:function(){
            Info("已丢弃当前笔记变更");
            LoadAndJupmToNote(detail_id, range);
        }});
    }else{
        LoadAndJupmToNote(detail_id, range);
    }
}

function InitSize(){
    if(file_data.mode){
        // 文件模式无搜索区，编辑区更高（顶部只保留 body 的 10px 间距）
        $(".board").css('height', ($(window).height() - 41) + 'px');
    }else{
        $(".board").css('height', ($(window).height() - 98) + 'px');
    }
    $("#res-detail").css('max-height', ($(window).height() - 120) + 'px');
    // 如果为md编辑器模式则重置md编辑器大小
    if(md_editor_state.shown){
        // 当前内容同步到textarea后重建，以应用新的高度；'self'保持重建前的浏览位置
        $("#last-note").val(GetCurModifyNoteContent());
        ShowMdEditor('self');
    }
    // 同步左侧各列位置（导航栏高度可能随标签换行变化）
    ApplySideColumns();
}

// 触发last-note input事件，以设置edit-flag的显示状态等
function TriggerNoteInput(){
    // 设置1秒定时器，防止频繁触发input事件
    MyTimer.Debounce(()=>{
        $("#last-note").trigger('input');
    }, 500, 'triggrt-input')();
}

let md_editor_state = { shown: false, crepe: null };

// ==================================================== 左侧栏：文件树 + 大纲（支持拖动调整宽度） ====================================================
let toc_width = 200;        // 当前目录宽度(px)，默认与CSS一致
const TOC_MIN_WIDTH = 200;  // 目录最小宽度（不低于默认宽度）
const TOC_MAX_WIDTH = 400;  // 目录最大宽度
let tree_width = 220;       // 文件树列宽度(px)
const TREE_MIN_WIDTH = 150; // 文件树最小宽度
const TREE_MAX_WIDTH = 400; // 文件树最大宽度
let tree_shown = true;      // 文件树列是否展开（默认展开）

// 应用左侧各列宽度与位置：文件树（可选）+ 大纲 + 编辑区
function ApplySideColumns(){
    let tw = (file_data.mode && tree_shown) ? tree_width : 0;
    let nav_h = GetNavTabsHeight();
    let board_h = $("#last-note-board").height() || 0;
    // 编辑区/文本区高度跟随页签栏实际高度（文件模式的页签栏更高，标签换行时还会变高）
    if(board_h > 0){
        if(md_editor_state.shown){
            $("#md-editor").css('height', (board_h - nav_h) + 'px');
        }
        if(file_data.mode){
            // +1 抵消 wrapper 的 margin-top:-1px，使其恰好铺到 board 底部
            $(".last-note-wrapper").css('height', (board_h - nav_h + 1) + 'px');
        }
    }
    if(!file_data.mode){
        // 笔记模式沿用 CSS 里的固定高度
        $(".last-note-wrapper").css('height', '');
    }
    // 文件树列
    $("#file-tree").css({ top: nav_h + 'px', width: tree_width + 'px' });
    $("#file-tree-resizer").css({ top: nav_h + 'px', left: tw + 'px' });
    // 伸缩开关：展开时贴在文件树右边界，收起时贴在最左侧
    $("#file-tree-toggle").css({ top: nav_h + 'px', left: (tree_shown ? tree_width : 0) + 'px' });
    // 大纲列右移文件树宽度
    $("#md-toc").css({ top: nav_h + 'px', left: tw + 'px', width: toc_width + 'px' });
    $("#md-toc-resizer").css({ top: nav_h + 'px', left: (tw + toc_width) + 'px' });
    // md 编辑器右移两列
    $("#md-editor").css('margin-left', (tw + toc_width) + 'px');
    // 文本模式编辑区右移文件树宽度（大纲在文本模式隐藏）
    let wrapper = $(".last-note-wrapper");
    if(tw > 0){
        wrapper.css({ marginLeft: tw + 'px', width: 'calc(100% - ' + tw + 'px)' });
    }else{
        wrapper.css({ marginLeft: '0px', width: '100%' });
    }
}

// 应用目录宽度：同步目录侧栏、编辑器左移、拖拽手柄位置
function ApplyTocWidth(w){
    toc_width = w;
    ApplySideColumns();
}

// 初始化目录宽度拖拽：按住目录右边界手柄左右拖动调整
function InitTocResizer(){
    $("#md-toc-resizer").on('mousedown', function(e){
        e.preventDefault();
        let start_x = e.clientX;
        let start_w = toc_width;
        function OnMove(ev){
            let w = start_w + (ev.clientX - start_x);
            ApplyTocWidth(Math.max(TOC_MIN_WIDTH, Math.min(TOC_MAX_WIDTH, w)));
        }
        function OnUp(){
            $(document).off('mousemove', OnMove).off('mouseup', OnUp);
            $('body').removeClass('toc-resizing');
        }
        $(document).on('mousemove', OnMove).on('mouseup', OnUp);
        $('body').addClass('toc-resizing');
    });
}

// 初始化文件树宽度拖拽：按住文件树右边界手柄左右拖动调整
function InitTreeResizer(){
    $("#file-tree-resizer").on('mousedown', function(e){
        e.preventDefault();
        let start_x = e.clientX;
        let start_w = tree_width;
        function OnMove(ev){
            let w = start_w + (ev.clientX - start_x);
            tree_width = Math.max(TREE_MIN_WIDTH, Math.min(TREE_MAX_WIDTH, w));
            ApplySideColumns();
        }
        function OnUp(){
            $(document).off('mousemove', OnMove).off('mouseup', OnUp);
            $('body').removeClass('tree-resizing');
        }
        $(document).on('mousemove', OnMove).on('mouseup', OnUp);
        $('body').addClass('tree-resizing');
    });
}

// 同步文件树列的显示状态与布局
function ApplyFileTreeUI(){
    let on = !!(file_data.mode && tree_shown);
    $("#file-tree").toggle(on);
    $("#file-tree-resizer").toggle(on);
    // 伸缩开关：仅文件模式显示，箭头指向收起/展开方向
    let toggle = $("#file-tree-toggle");
    toggle.toggle(!!file_data.mode)
        .toggleClass('collapsed', !on)
        .attr('title', on ? '收起文件树' : '展开文件树');
    $("#file-tree-toggle-btn")
        .toggleClass('glyphicon-chevron-left', on)
        .toggleClass('glyphicon-chevron-right', !on)
        .attr('title', on ? '收起文件树' : '展开文件树');
    ApplySideColumns();
    if(window.FileTree){ FileTree.setVisible(on); }
}

// 展开/收起文件树列（默认展开）
function ToggleFileTree(){
    if(!file_data.mode){ return; }
    tree_shown = !tree_shown;
    ApplyFileTreeUI();
}
// 计算当前可见导航栏高度（笔记模式与文件模式使用不同导航栏）
function GetNavTabsHeight(){
    return (file_data.mode ? $("#file-nav-tabs") : $("#note-nav-tabs")).outerHeight();
}
// 计算 md 编辑器高度：board 可用空间 = board高度 - nav-tabs高度
function GetEditorHeight(){
    return $("#last-note-board").height() - GetNavTabsHeight();
}

// ================= md/文本模式切换时的位置互相同步 =================
// 归一化锚点文本：去除空白与常见md语法字符，使源码行与渲染块文本可互相对应匹配
function MdPosNormalize(s){
    return String(s || "").replace(/[\s#*_`~>$|\[\]()!+-]/g, "");
}
// 去掉 md 行首/行内语法，保留可见文字（含空格），用于源码行与渲染块之间的位置换算
function MdBlockPrefixLen(line){
    const m = /^(\s{0,3})(#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)/.exec(String(line || ""));
    return m ? m[0].length : 0;
}
function MdStripInlineBody(s){
    s = String(s || "");
    // 链接/图片只保留可见文字
    s = s.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1");
    // 强调、行内代码、删除线、表格竖线
    return s.replace(/[*_`~|]/g, "");
}
// 表格单元格可见文字：去掉 md 标记，并把空单元格的 <br /> 占位视为空
function MdCellVisible(s){
    return MdStripInlineBody(String(s || "").replace(/<br\s*\/?>/gi, "")).trim();
}
function MdStripInline(s){
    s = String(s || "");
    return MdStripInlineBody(s.substring(MdBlockPrefixLen(s)));
}
// 源码行内某位置之前的可见字符数（行首块级标记不计入可见文字）
function MdVisibleCol(line, rawCol){
    line = String(line || "");
    const pre = MdBlockPrefixLen(line);
    rawCol = Math.max(0, rawCol);
    if(rawCol <= pre){ return 0; }
    return MdStripInlineBody(line.substring(pre, rawCol)).length;
}
// 可见字符位置对应的源码行内下标（用于把渲染块内的光标位置换算回源码）
function MdRawCol(line, visibleCol){
    line = String(line || "");
    const pre = MdBlockPrefixLen(line);
    if(visibleCol <= 0){ return pre; }
    const body = line.substring(pre);
    for(let i = 1; i <= body.length; i++){
        if(MdStripInlineBody(body.substring(0, i)).length >= visibleCol){ return pre + i; }
    }
    return line.length;
}
// 解析 md 表格行（要求有外侧竖线），返回每个单元格内容在行内的起止位置（去掉两端空白）
function ParseTableRow(line){
    const s = String(line || "");
    if(!/^\s*\|/.test(s)){ return null; }
    const pipes = [];
    for(let i = 0; i < s.length; i++){
        if(s[i] === "|" && s[i - 1] !== "\\"){ pipes.push(i); }
    }
    if(pipes.length < 2){ return null; }
    const cells = [];
    for(let k = 0; k < pipes.length - 1; k++){
        let a = pipes[k] + 1;
        let b = pipes[k + 1];
        while(a < b && /\s/.test(s[a])){ a++; }
        while(b > a && /\s/.test(s[b - 1])){ b--; }
        cells.push({ start: a, end: b, text: s.substring(a, b) });
    }
    return cells;
}
// 在源码中查找表格块；优先匹配表头文字，多个候选时取离预估行最近的
function FindSourceTable(val, tableKey, estLine){
    const lines = val.split("\n");
    const starts = [];
    let offset = 0;
    for(const line of lines){
        starts.push(offset);
        offset += line.length + 1;
    }
    const groups = [];
    for(let i = 0; i < lines.length; i++){
        if(/^\s*\|/.test(lines[i])){
            let j = i;
            while(j + 1 < lines.length && /^\s*\|/.test(lines[j + 1])){ j++; }
            groups.push({ groupStart: i, groupEnd: j });
            i = j;
        }
    }
    if(!groups.length){ return null; }
    const key = MdPosNormalize(tableKey || "");
    let list = groups;
    if(key){
        const matched = groups.filter(function(g){
            const cells = ParseTableRow(lines[g.groupStart]) || [];
            return MdPosNormalize(cells.map(function(c){ return MdCellVisible(c.text); }).join("")).indexOf(key) >= 0;
        });
        if(matched.length){ list = matched; }
    }
    let best = list[0];
    if(estLine != null){
        let bestDist = Infinity;
        for(const g of list){
            const dist = Math.abs(g.groupStart - estLine);
            if(dist < bestDist){ bestDist = dist; best = g; }
        }
    }
    return { groupStart: best.groupStart, groupEnd: best.groupEnd, lines: lines, starts: starts };
}
// 用隐藏 div 估算 textarea 内某个字符位置的像素坐标（相对内容顶部，含 padding）
function TextareaCaretPoint(ta, idx){
    if(!ta){ return { top: 0, left: 0 }; }
    const cs = window.getComputedStyle(ta);
    const div = document.createElement("div");
    div.style.cssText = [
        "position:absolute", "left:-99999px", "top:0", "visibility:hidden",
        "box-sizing:border-box", "overflow:hidden", "white-space:pre-wrap",
        "word-wrap:break-word", "word-break:break-all", "border:0",
        "width:" + ta.clientWidth + "px",
        "padding:" + cs.padding,
        "font:" + cs.font,
        "line-height:" + cs.lineHeight,
        "letter-spacing:" + cs.letterSpacing,
    ].join(";");
    div.textContent = (ta.value || "").substring(0, Math.max(0, idx));
    const mark = document.createElement("span");
    mark.textContent = "\u200b";
    div.appendChild(mark);
    document.body.appendChild(div);
    const point = { top: mark.offsetTop, left: mark.offsetLeft };
    document.body.removeChild(div);
    return point;
}
function TextareaCaretTop(ta, idx){
    return TextareaCaretPoint(ta, idx).top;
}
// 在源码中查找与锚点文字对应的行；优先在预估行附近查找，降低重复段落误匹配
function FindSourceLine(val, anchor, estChar, estLine){
    const key = MdPosNormalize(MdStripInline(anchor));
    if(key.length < 2){ return null; }
    const probe = key.substring(0, 12);
    const lines = val.split("\n");
    const starts = [];
    let offset = 0;
    for(const line of lines){
        starts.push(offset);
        offset += line.length + 1;
    }
    let center = estLine;
    if(center == null && estChar != null){
        center = val.substring(0, Math.min(estChar, val.length)).split("\n").length - 1;
    }
    const order = [];
    if(center != null && center >= 0){
        center = Math.min(center, lines.length - 1);
        for(let d = 0; d < lines.length; d++){
            if(center - d >= 0){ order.push(center - d); }
            if(d > 0 && center + d < lines.length){ order.push(center + d); }
        }
    }else{
        for(let i = 0; i < lines.length; i++){ order.push(i); }
    }
    for(const i of order){
        if(MdPosNormalize(MdStripInline(lines[i])).indexOf(probe) >= 0){
            return { index: i, start: starts[i], line: lines[i] };
        }
    }
    return null;
}

// 捕获文本编辑器当前位置：光标在可视区内时精确到行内字符，否则以可视区行锚点为准
function CaptureTextPos(){
    const pos = { anchor: "", col: 0, ratio: 0, yFrac: 0.5, lineIndex: null, fromText: true };
    const ta = document.getElementById("last-note");
    if(!ta){ return pos; }
    const val = ta.value || "";
    const scrollable = ta.scrollHeight - ta.clientHeight;
    if(scrollable > 0){
        pos.ratio = ta.scrollTop / scrollable;
    }
    let idx = -1;
    if(ta.selectionStart != null && val.length > 0){
        // 光标在可视区内时同步精确光标；不在可视区时只同步当前视口，避免视图跳回光标处
        const caretTop = TextareaCaretTop(ta, ta.selectionStart);
        const y = caretTop - ta.scrollTop;
        if(y >= 0 && y <= ta.clientHeight){
            idx = ta.selectionStart;
            pos.yFrac = ta.clientHeight > 0 ? y / ta.clientHeight : 0.5;
        }
    }
    let anchorIdx = idx;
    if(anchorIdx < 0 && val.length > 0){
        // 光标不在可视区：取视口顶部附近的行走锚点，纵向固定在顶部
        anchorIdx = Math.round(pos.ratio * (scrollable > 0 ? scrollable + ta.clientHeight : val.length));
        anchorIdx = Math.max(0, Math.min(val.length, anchorIdx));
        pos.yFrac = 0.03;
    }
    if(anchorIdx >= 0){
        const lineStart = anchorIdx > 0 ? val.lastIndexOf("\n", anchorIdx - 1) + 1 : 0;
        let lineEnd = val.indexOf("\n", anchorIdx);
        if(lineEnd < 0){ lineEnd = val.length; }
        const line = val.substring(lineStart, lineEnd);
        pos.anchor = MdStripInline(line).trim().substring(0, 60);
        pos.col = idx >= 0 ? MdVisibleCol(line, idx - lineStart) : 0;
        pos.lineIndex = val.substring(0, lineStart).split("\n").length - 1;
        // 光标在表格行内：记录单元格与行信息，切到 md 时按表格结构定位
        if(idx >= 0 && /^\s*\|/.test(line)){
            const cells = ParseTableRow(line);
            if(cells && cells.length){
                const visibleCells = cells.map(function(c){ return MdCellVisible(c.text); });
                const isSeparator = cells.every(function(c){ return /^\s*:?-+:?\s*$/.test(c.text); });
                if(!isSeparator){
                    const rawCol = idx - lineStart;
                    let ci = cells.length - 1;
                    for(let k = 0; k < cells.length; k++){
                        if(rawCol <= cells[k].end){ ci = k; break; }
                    }
                    const cell = cells[ci];
                    const cellRaw = Math.max(0, Math.min(rawCol, cell.end) - cell.start);
                    const allLines = val.split("\n");
                    let gs = pos.lineIndex;
                    while(gs > 0 && /^\s*\|/.test(allLines[gs - 1])){ gs--; }
                    const headerCells = ParseTableRow(allLines[gs]) || [];
                    pos.table = {
                        cellText: MdCellVisible(cell.text),
                        col: MdVisibleCol(cell.text, cellRaw),
                        cellIndex: ci,
                        rowIndex: pos.lineIndex > gs ? pos.lineIndex - gs - 1 : 0,
                        rowKey: MdPosNormalize(visibleCells.join("")).substring(0, 40),
                        tableKey: MdPosNormalize(headerCells.map(function(c){ return MdCellVisible(c.text); }).join("")).substring(0, 20),
                    };
                }
            }
        }
    }
    return pos;
}
// 在md源文本中查找锚点位置：渲染文本与源码可能存在内联语法差异（如**加粗**），
// 逐级缩短前缀重试（前缀去尾随空格，兼容中文等无空格语言）；并优先在滚动比例
// 预估位置附近查找，降低重复段落误匹配
function FindMdAnchorIndex(md, anchor, est){
    const a = String(anchor || "").trim();
    if(a.length < 3){ return -1; }
    const lens = [30, 20, 12, 8, 5, 3];
    for(const len of lens){
        if(len > a.length){ continue; }
        const pre = a.substring(0, len).trim();
        if(pre.length < 2){ continue; }
        if(est != null){
            const i = md.indexOf(pre, Math.max(0, est - 2500));
            if(i >= 0 && i <= est + 2500){ return i; }
        }
        const j = md.indexOf(pre);
        if(j >= 0){ return j; }
    }
    return -1;
}
// 取md编辑器可视区顶部的首个内容块（与目录高亮判定线一致：视口顶部下方40px）
function MdViewTopBlockEl(root, pm){
    const line = root.getBoundingClientRect().top + 40;
    for(const c of pm.children){
        const cr = c.getBoundingClientRect();
        if(cr.height > 0 && cr.bottom > line){ return c; }
    }
    return null;
}
// 捕获md编辑器当前位置：光标所在文本块 + 块内字符偏移 + 纵向相对位置
function CaptureMdPos(){
    const pos = { anchor: "", col: 0, ratio: 0, yFrac: 0.5, lineIndex: null };
    const root = document.getElementById("md-editor");
    if(!root){ return pos; }
    if(root.scrollHeight > root.clientHeight){
        pos.ratio = root.scrollTop / (root.scrollHeight - root.clientHeight);
    }
    const view = (md_editor_state.crepe && typeof md_editor_state.crepe.getEditorView === "function")
        ? md_editor_state.crepe.getEditorView() : null;
    if(!view || !view.state){ return pos; }
    const sel = view.state.selection;
    const rr = root.getBoundingClientRect();
    let caretTop = null;
    try{ caretTop = view.coordsAtPos(sel.from).top; }catch(e){ caretTop = null; }
    let useCaret = caretTop != null && caretTop - rr.top >= 0 && caretTop - rr.top <= root.clientHeight;
    let target = sel.from;
    if(useCaret){
        pos.yFrac = (caretTop - rr.top) / root.clientHeight;
    }else{
        // 光标不在可视区时，以视口顶部内容块为锚点
        const pm = root.querySelector(".ProseMirror");
        const el = pm ? MdViewTopBlockEl(root, pm) : null;
        if(el){
            try{ target = view.posAtDOM(el, 0); }catch(e){ target = sel.from; }
        }
        pos.yFrac = 0.03;
    }
    let $pos = null;
    try{ $pos = view.state.doc.resolve(target); }catch(e){ $pos = null; }
    if($pos){
        let d = $pos.depth;
        while(d > 0 && !$pos.node(d).isTextblock){ d--; }
        if(d > 0){
            const node = $pos.node(d);
            const start = $pos.start(d);
            pos.anchor = node.textContent.trim().replace(/\s+/g, " ").substring(0, 60);
            if(useCaret){
                try{
                    pos.col = view.state.doc.textBetween(start, target, "\n", "\n").replace(/\s+/g, " ").length;
                }catch(e){
                    pos.col = Math.max(0, target - start);
                }
            }
            // 光标在表格单元格内：记录单元格/行信息，切回文本时按表格结构定位
            let dCell = d;
            while(dCell > 0){
                const name = $pos.node(dCell).type.name;
                if(name === "table_cell" || name === "table_header"){ break; }
                dCell--;
            }
            if(dCell > 1){
                const cellNode = $pos.node(dCell);
                const rowNode = $pos.node(dCell - 1);
                const tableNode = $pos.node(dCell - 2);
                if(rowNode && (rowNode.type.name === "table_row" || rowNode.type.name === "table_header_row")){
                    const cellIndex = $pos.index(dCell - 1);
                    const rowIndex = $pos.index(dCell - 2);
                    const rowCells = [];
                    rowNode.forEach(function(c){ rowCells.push(c.textContent.trim()); });
                    const firstRow = tableNode && tableNode.firstChild ? tableNode.firstChild.textContent : "";
                    pos.table = {
                        cellText: cellNode.textContent.trim(),
                        col: pos.col,
                        cellIndex: cellIndex,
                        rowIndex: rowIndex,
                        rowKey: MdPosNormalize(rowCells.join("")).substring(0, 40),
                        tableKey: MdPosNormalize(firstRow).substring(0, 20),
                    };
                }
            }
        }
    }
    // 供失败时按比例兜底
    const val = $("#last-note").val() || "";
    if(val){
        pos.lineIndex = Math.round(pos.ratio * (val.split("\n").length - 1));
    }
    return pos;
}
// 切回文本模式后，恢复到md编辑器对应位置（同一行内字符 + 相同纵向相对位置）
function RestoreTextPos(pos){
    if(!pos){ return; }
    const ta = document.getElementById("last-note");
    if(!ta){ return; }
    const val = ta.value || "";
    const est = pos.ratio > 0 ? Math.round(pos.ratio * val.length) : null;
    let target = null;
    // 表格内光标：按源码表格的行/单元格结构定位，避免整行文字匹配把光标放到别的单元格
    if(pos.table){
        const table = FindSourceTable(val, pos.table.tableKey, pos.lineIndex);
        if(table){
            const lines = table.lines;
            let rowLine = table.groupStart + (pos.table.rowIndex > 0 ? pos.table.rowIndex + 1 : 0);
            if(rowLine > table.groupEnd){ rowLine = table.groupEnd; }
            let cells = ParseTableRow(lines[rowLine]);
            const rowKey = MdPosNormalize(pos.table.rowKey || "");
            if(rowKey){
                const currentKey = cells ? MdPosNormalize(cells.map(function(c){ return MdCellVisible(c.text); }).join("")) : "";
                if(currentKey.indexOf(rowKey) < 0){
                    for(let li = table.groupStart; li <= table.groupEnd; li++){
                        if(li === table.groupStart + 1){ continue; } // 表头分隔行
                        const rc = ParseTableRow(lines[li]);
                        if(!rc){ continue; }
                        const rk = MdPosNormalize(rc.map(function(c){ return MdCellVisible(c.text); }).join(""));
                        if(rk.indexOf(rowKey) >= 0){ rowLine = li; cells = rc; break; }
                    }
                }
            }
            if(cells && cells.length){
                const cellKey = MdPosNormalize(pos.table.cellText || "");
                let cell = cells[pos.table.cellIndex];
                if(cellKey && (!cell || MdPosNormalize(MdCellVisible(cell.text)).indexOf(cellKey) < 0)){
                    cell = cells.find(function(c){ return MdPosNormalize(MdCellVisible(c.text)).indexOf(cellKey) >= 0; }) || cell;
                }
                if(cell){
                    const rawCol = MdRawCol(cell.text, pos.table.col || 0);
                    target = { idx: Math.min(val.length, table.starts[rowLine] + cell.start + rawCol) };
                }
            }
        }
    }
    if(!target && pos.anchor){
        const found = FindSourceLine(val, pos.anchor, est, pos.lineIndex);
        if(found){
            const rawCol = MdRawCol(found.line, pos.col || 0);
            target = { idx: Math.min(val.length, found.start + rawCol) };
        }
    }
    if(!target && pos.anchor){
        // 兼容旧锚点：直接按源码前缀查找，定位到行首
        const idx = FindMdAnchorIndex(val, pos.anchor, est);
        if(idx >= 0){ target = { idx: val.lastIndexOf("\n", idx) + 1 }; }
    }
    if(!target && pos.lineIndex != null && pos.lineIndex >= 0){
        // 锚点为空（如光标在空行）时保留原行号，至少回到同一行
        const lines = val.split("\n");
        if(pos.lineIndex < lines.length){
            let start = 0;
            for(let i = 0; i < pos.lineIndex; i++){ start += lines[i].length + 1; }
            target = { idx: Math.min(val.length, start) };
        }
    }
    if(target){
        ta.focus();
        try{ ta.setSelectionRange(target.idx, target.idx); }catch(e){}
        const caretTop = TextareaCaretTop(ta, target.idx);
        const yFrac = (pos.yFrac == null) ? 0.5 : pos.yFrac;
        const maxTop = Math.max(0, ta.scrollHeight - ta.clientHeight);
        ta.scrollTop = Math.max(0, Math.min(caretTop - yFrac * ta.clientHeight, maxTop));
        FlashTextCaret(ta, target.idx);
    }else if(pos.ratio > 0 && ta.scrollHeight > ta.clientHeight){
        ta.scrollTop = Math.round(pos.ratio * (ta.scrollHeight - ta.clientHeight));
    }
    // 程序设置scrollTop不触发scroll事件，手动同步行号列
    $(ta).trigger("scroll");
}
// 把块内可见字符偏移换算为 ProseMirror 文档位置
function TextPosInBlock(block, visibleCol){
    let remain = Math.max(0, visibleCol | 0);
    let result = null;
    // block.node.descendants 的 pos 相对块内容起点，文档位置需再加块自身的起始偏移 1
    block.node.descendants((node, pos)=>{
        if(result != null){ return false; }
        if(node.isText){
            if(remain <= node.text.length){ result = block.pos + 1 + pos + remain; return false; }
            remain -= node.text.length;
        }else if(node.isLeaf){
            if(remain <= 0){ result = block.pos + 1 + pos; return false; }
            remain -= 1;
        }
        return true;
    });
    if(result == null){
        result = block.pos + Math.max(1, block.node.nodeSize - 1);
    }
    return result;
}
// 多个候选块时，按切换前的滚动比例选择位置最接近的块
function PickNearestBlock(view, blocks, root, pos){
    if(blocks.length <= 1){ return blocks[0] || null; }
    const maxScroll = Math.max(0, root.scrollHeight - root.clientHeight);
    const desired = pos.ratio * maxScroll + ((pos.yFrac == null) ? 0.5 : pos.yFrac) * root.clientHeight;
    let best = null, bestDist = Infinity;
    const rr = root.getBoundingClientRect();
    for(const b of blocks){
        let top;
        try{ top = view.coordsAtPos(b.pos + 1).top - rr.top + root.scrollTop; }catch(e){ continue; }
        const dist = Math.abs(top - desired);
        if(dist < bestDist){ bestDist = dist; best = b; }
    }
    return best || blocks[0];
}
// 切换到 md 模式后短暂高亮光标所在行：md 编辑器里没有系统鼠标光标，用作位置提示
// 用浮层实现，避免 ProseMirror 重建 DOM 时把直接加在节点上的标记冲掉
let md_caret_flash_nodes = [];
let md_caret_flash_timer = null;
function ClearMdCaretFlash(){
    if(md_caret_flash_timer){
        clearTimeout(md_caret_flash_timer);
        md_caret_flash_timer = null;
    }
    for(const n of md_caret_flash_nodes){ n.remove(); }
    md_caret_flash_nodes = [];
}
function FlashMdCaret(view, root){
    ClearMdCaretFlash();
    if(!view || !root){ return; }
    let coords = null;
    try{ coords = view.coordsAtPos(view.state.selection.from); }catch(e){ coords = null; }
    if(!coords){ return; }
    const lineH = Math.max(14, coords.bottom - coords.top);
    // 找光标所在块，横向范围按块宽度取；找不到时只画光标竖线
    const pm = root.querySelector(".ProseMirror");
    let blockEl = null;
    try{
        const at = view.domAtPos(view.state.selection.from);
        const node = at && at.node;
        blockEl = node ? (node.nodeType === 3 ? node.parentElement : node) : null;
    }catch(e){ blockEl = null; }
    while(blockEl && blockEl !== pm){
        const tag = blockEl.tagName ? blockEl.tagName.toUpperCase() : "";
        if(/^(P|H[1-6]|LI|TD|TH|PRE)$/.test(tag)){ break; }
        blockEl = blockEl.parentElement;
    }
    if(blockEl === pm){ blockEl = null; }
    let left = coords.left, width = 0;
    if(blockEl){
        const br = blockEl.getBoundingClientRect();
        left = br.left;
        width = br.width;
    }
    const hint = document.createElement("div");
    hint.className = "caret-flash-hint";
    hint.style.cssText = "left:" + left + "px;top:" + coords.top + "px;width:" + width + "px;height:" + lineH + "px;";
    const bar = document.createElement("div");
    bar.className = "caret-flash-bar";
    bar.style.cssText = "left:" + coords.left + "px;top:" + coords.top + "px;height:" + lineH + "px;";
    document.body.appendChild(hint);
    document.body.appendChild(bar);
    md_caret_flash_nodes = [hint, bar];
    md_caret_flash_timer = setTimeout(ClearMdCaretFlash, 1600);
}
// 切回文本模式后同样短暂高亮光标所在行（textarea 行高亮 + 光标竖线）
function FlashTextCaret(ta, idx){
    ClearMdCaretFlash();
    if(!ta){ return; }
    const point = TextareaCaretPoint(ta, idx);
    const cs = window.getComputedStyle(ta);
    const rect = ta.getBoundingClientRect();
    const padL = parseFloat(cs.paddingLeft) || 0;
    const padR = parseFloat(cs.paddingRight) || 0;
    let lineH = parseFloat(cs.lineHeight);
    if(!lineH || isNaN(lineH)){ lineH = 18; }
    const top = rect.top + ta.clientTop + point.top - ta.scrollTop;
    const caretX = rect.left + ta.clientLeft + point.left;
    const left = rect.left + ta.clientLeft + padL;
    const width = Math.max(0, ta.clientWidth - padL - padR);
    if(top + lineH < rect.top || top > rect.bottom){ return; }
    const hint = document.createElement("div");
    hint.className = "caret-flash-hint";
    hint.style.cssText = "left:" + left + "px;top:" + top + "px;width:" + width + "px;height:" + lineH + "px;";
    const bar = document.createElement("div");
    bar.className = "caret-flash-bar";
    bar.style.cssText = "left:" + caretX + "px;top:" + top + "px;height:" + lineH + "px;";
    document.body.appendChild(hint);
    document.body.appendChild(bar);
    md_caret_flash_nodes = [hint, bar];
    md_caret_flash_timer = setTimeout(ClearMdCaretFlash, 1600);
}
// 文本模式表格行 → md 表格：找到对应单元格内的文本块，供恢复光标使用
function FindMdTableBlocks(view, pos){
    const info = pos.table || {};
    const cellKey = MdPosNormalize(info.cellText || "");
    const rowKey = MdPosNormalize(info.rowKey || "");
    const rowIndexMatched = [], rowTextMatched = [], allIndexMatched = [], allTextMatched = [];
    view.state.doc.descendants(function(rowNode, rowPos){
        if(rowNode.type.name !== "table_row" && rowNode.type.name !== "table_header_row"){ return; }
        const rowNorm = MdPosNormalize(rowNode.textContent);
        const isRowMatch = !rowKey || rowNorm.indexOf(rowKey) >= 0;
        let cellIdx = 0;
        rowNode.forEach(function(cell, cellOffset){
            if(cell.type.name !== "table_cell" && cell.type.name !== "table_header"){ return; }
            const curIdx = cellIdx++;
            const cellNorm = MdPosNormalize(cell.textContent);
            if(cellKey && cellNorm.indexOf(cellKey) < 0){ return; }
            const indexOk = info.cellIndex == null || curIdx === info.cellIndex;
            cell.forEach(function(child, childOffset){
                if(!child.isTextblock){ return; }
                const block = { node: child, pos: rowPos + 1 + cellOffset + 1 + childOffset };
                allTextMatched.push(block);
                if(indexOk){ allIndexMatched.push(block); }
                if(isRowMatch){
                    rowTextMatched.push(block);
                    if(indexOk){ rowIndexMatched.push(block); }
                }
            });
        });
    });
    if(rowIndexMatched.length){ return rowIndexMatched; }
    if(rowTextMatched.length){ return rowTextMatched; }
    if(allIndexMatched.length){ return allIndexMatched; }
    return allTextMatched;
}
// 切到md模式后，恢复到文本编辑器对应位置（同一行内字符 + 相同纵向相对位置）
function RestoreMdPos(pos){
    const root = document.getElementById("md-editor");
    if(!pos || !root){ return; }
    const view = (md_editor_state.crepe && typeof md_editor_state.crepe.getEditorView === "function")
        ? md_editor_state.crepe.getEditorView() : null;
    const pm = root.querySelector(".ProseMirror");
    if(!view || !view.state || !pm){ return; }
    const key = MdPosNormalize(pos.anchor || "").substring(0, 12);
    let placed = false;
    // 表格内光标：优先按单元格定位，避免整行文字匹配落到别的单元格
    if(pos.table){
        const blocks = FindMdTableBlocks(view, pos);
        const block = PickNearestBlock(view, blocks, root, pos);
        if(block){
            const target = TextPosInBlock(block, pos.table.col || 0);
            try{
                const Sel = view.state.selection.constructor;
                view.dispatch(view.state.tr.setSelection(Sel.near(view.state.doc.resolve(target))));
                view.focus();
                placed = true;
            }catch(e){ placed = false; }
        }
    }
    if(!placed && key.length >= 2){
        const blocks = [];
        view.state.doc.descendants((node, nodePos)=>{
            if(node.isTextblock && node.textContent && MdPosNormalize(node.textContent).indexOf(key) >= 0){
                blocks.push({ node: node, pos: nodePos });
            }
        });
        const block = PickNearestBlock(view, blocks, root, pos);
        if(block){
            const target = TextPosInBlock(block, pos.col || 0);
            try{
                const Sel = view.state.selection.constructor;
                view.dispatch(view.state.tr.setSelection(Sel.near(view.state.doc.resolve(target))));
                view.focus();
                placed = true;
            }catch(e){ placed = false; }
        }
    }
    if(!placed && pos.lineIndex != null){
        // 空行等没有文字锚点的情况：按原行号比例选择最近的文本块，光标落在块首
        const lines = ($("#last-note").val() || "").split("\n");
        if(lines.length > 0){
            const hint = {
                ratio: Math.max(0, Math.min(1, pos.lineIndex / Math.max(1, lines.length - 1))),
                yFrac: pos.yFrac,
            };
            const blocks = [];
            view.state.doc.descendants((node, nodePos)=>{
                if(node.isTextblock){ blocks.push({ node: node, pos: nodePos }); }
            });
            const block = PickNearestBlock(view, blocks, root, hint);
            if(block){
                try{
                    const Sel = view.state.selection.constructor;
                    view.dispatch(view.state.tr.setSelection(Sel.near(view.state.doc.resolve(block.pos + 1))));
                    view.focus();
                    placed = true;
                }catch(e){ placed = false; }
            }
        }
    }
    if(placed){
        try{
            const caretTop = view.coordsAtPos(view.state.selection.from).top - root.getBoundingClientRect().top + root.scrollTop;
            const yFrac = (pos.yFrac == null) ? 0.5 : pos.yFrac;
            const maxTop = Math.max(0, root.scrollHeight - root.clientHeight);
            root.scrollTop = Math.max(0, Math.min(caretTop - yFrac * root.clientHeight, maxTop));
        }catch(e){}
        if(pos.fromText){ FlashMdCaret(view, root); }
        return;
    }
    if(pos.ratio > 0 && root.scrollHeight > root.clientHeight){
        root.scrollTop = Math.round(pos.ratio * (root.scrollHeight - root.clientHeight));
    }
}

// milkdown.min.js 在 index.html 中同步加载，md模式下可立即使用
// restore：位置恢复参数。传CaptureTextPos()结果表示切到md后恢复到文本对应位置；
// 传'self'表示重建场景（窗口调整等）自动保持当前md编辑器位置；不传则不恢复（内容已变化）
function ShowMdEditor(restore){
    // 切到 md 模式时移除文本模式残留的光标位置提示
    ClearMdCaretFlash();
    if(restore === 'self'){
        restore = (md_editor_state.shown && md_editor_state.crepe) ? CaptureMdPos() : null;
    }
    let mdDiv = $("#md-editor");
    // 显示md编辑器，隐藏 last-note 包裹容器（含行号）
    $(".last-note-wrapper").hide();
    mdDiv.show();
    // 显示左侧目录，top 对齐当前可见导航栏下方
    $("#md-toc").css('top', GetNavTabsHeight() + 'px').show();
    // 同步显示拖拽手柄并按当前宽度定位
    $("#md-toc-resizer").css('top', GetNavTabsHeight() + 'px').show();
    ApplyTocWidth(toc_width);
    MdToc.update($("#last-note").val());
    if(!g_md_config.toc){ $("#md-toc").hide(); $("#md-toc-resizer").hide(); }
    $("#md-mode-btn").addClass('active');
    $("#file-md-mode-btn").addClass('active').attr('title', '切换为文本模式');
    // 设置编辑器高度后重建 Crepe（所见即所得），数据源为 #last-note
    mdDiv.css('height', GetEditorHeight() + 'px');
    // 关闭原生拼写检查，避免英文单词下方出现红色波浪线
    mdDiv.attr('spellcheck', 'false');
    md_editor_state.shown = true;
    InitImageSrcFix();   // 编辑器内相对图片路径按当前md文件目录补全
    InitImageSelection(); // 点击图片选中描边高亮
    if(md_editor_state.crepe){
        try{ md_editor_state.crepe.destroy(); }catch(e){}
        md_editor_state.crepe = null;
    }
    md_editor_state.crepe = new MilkdownCrepe({
        root: mdDiv[0],
        defaultValue: $("#last-note").val(),
        features: {
            [MilkdownCrepe.Feature.AI]: false,
            // 只读模式下隐藏工具栏（禁用一切编辑入口）
            [MilkdownCrepe.Feature.Toolbar]: !GetFileReadonly(),
            [MilkdownCrepe.Feature.CodeMirror]: true,
            [MilkdownCrepe.Feature.Table]: true,
            [MilkdownCrepe.Feature.Latex]: g_md_config.latex,
        },
    });
    let crepe = md_editor_state.crepe;
    // 编辑内容变化时同步回 #last-note，驱动 edit-flag 等原有逻辑
    md_editor_state.crepe.on((listener)=>{
        listener.markdownUpdated((_, md)=>{
            // 只读模式下编辑器可能自动格式化内容（如补全末尾换行、规范化原始格式），
            // 此时不写回 #last-note，否则关闭时与磁盘内容比较会出现差异，误报"文档已修改"
            if(GetFileReadonly()){ return; }
            // 把 blob 图片链接现实化为持久链接（base64/本地相对路径）
            md = RealizeBlobLinks(md);
            $("#last-note").val(md);
            MdToc.update(md);
            TriggerNoteInput();
        });
    });
    md_editor_state.crepe.create().then(()=>{
        // 直接禁用编辑区自身的原生拼写检查（继承自 mdDiv，双重保险）
        const pmEl = mdDiv[0].querySelector('.ProseMirror');
        if(pmEl){ pmEl.setAttribute('spellcheck', 'false'); }
        // 只读模式下禁用md编辑器编辑（ProseMirror view editable:false）
        if(GetFileReadonly()){
            try{ crepe.setReadonly(true); }catch(e){}
        }
        // markdownUpdated 在初次创建时不触发，md编辑器加载后可能已自动格式化内容
        //（如补全末尾换行），文件模式下将实际内容同步回 #last-note 与 working，
        // 使tab上的变更标记与保存/关闭检查一致；仅当本实例仍为当前编辑器且非只读时同步
        //（只读模式下不反馈格式化，避免误报变更标记）
        if(file_data.mode && !GetFileReadonly() && md_editor_state.crepe === crepe){
            try{ $("#last-note").val(RealizeCacheOnString(crepe.getMarkdown())); }catch(e){}
        }
        TriggerNoteInput();
        if(restore && md_editor_state.crepe === crepe){
            // 等待一帧确保布局完成后，恢复到切换前文本编辑器的对应位置
            requestAnimationFrame(function(){ RestoreMdPos(restore); });
        }
        // 编辑器就绪后补绑目录跟随并刷新高亮：前面的 MdToc.update 执行时 ProseMirror
        // 尚未创建（BindFollow 找不到滚动容器会直接跳过），且 markdownUpdated 在初次
        // 创建时不触发，本地文件模式打开首个文件后目录将完全失去跟随
        MdToc.bind();
        // 查找框打开时，编辑器重建后旧 Range 已失效，重新计算匹配
        if(window.FindBox){ FindBox.refresh(); }
    });
}
function HideMdEditor(update_last_note = true){
    let mdDiv = $("#md-editor");
    // 隐藏md编辑器，显示 last-note 包裹容器（含行号）
    $(".last-note-wrapper").show();
    mdDiv.hide();
    // 切回文本模式时移除 md 光标位置提示浮层
    ClearMdCaretFlash();
    $("#md-toc").hide();
    $("#md-toc-resizer").hide();
    md_editor_state.shown = false;
    $("#md-mode-btn").removeClass('active');
    $("#file-md-mode-btn").removeClass('active').attr('title', 'markdown编辑器');
    // 更新last-note为md编辑器的内容（只读模式下编辑器内容可能已被自动格式化，不写回，避免误报变更）
    if(update_last_note && md_editor_state.crepe && !GetFileReadonly()){
        try{ $("#last-note").val(RealizeCacheOnString(md_editor_state.crepe.getMarkdown())); }catch(e){}
        TriggerNoteInput();
    }
    // 释放 Crepe 实例
    if(md_editor_state.crepe){
        try{ md_editor_state.crepe.destroy(); }catch(e){}
        md_editor_state.crepe = null;
    }
    // 切回文本模式后同步行号列（md模式期间的变更需反映到行号）
    UpdateLastNoteGutter($("#last-note").val());
    // 文本模式编辑区需按文件树宽度右移
    ApplySideColumns();
    // 查找框打开时按当前模式重新计算匹配
    if(window.FindBox){ FindBox.refresh(); }
}
function SwitchMdEditor(){
    if(md_editor_state.shown){
        // 切换前捕获md编辑器位置，切回文本模式后恢复到对应位置
        let pos = CaptureMdPos();
        HideMdEditor();
        RestoreTextPos(pos);
    }else{
        // 笔记模式：首行不是 # 开头的标题行时，先弹框确认再切换
        if(!file_data.mode){
            let first_line = ($("#last-note").val() || "").split('\n')[0];
            if(!first_line.startsWith('#')){
                MyModal.Confirm("当前笔记首行不是以 # 开头的标题行，转换可能会导致格式错乱，是否仍要切换到 markdown 编辑器 ？", function(){
                    $("#my-confirm").modal('hide');
                    ShowMdEditor(CaptureTextPos());
                }, null, null, "提示", 600, 100);
                return;
            }
        }
        // 切换前捕获文本编辑器位置，切到md模式后恢复到对应位置
        ShowMdEditor(CaptureTextPos());
    }
    // 文件模式下记录当前文件的编辑器模式，切换文件时恢复
    let f = CurFile();
    if(f){ f.md_shown = md_editor_state.shown; }
};

// ==================================================== MD 配置 ====================================================
// 应用配置中即时生效的部分（目录开关），符号类配置在序列化时经 __MD_CFG 生效，Latex 由 ShowMdEditor 重建应用
function ApplyMdConfigUI(){
    if(md_editor_state.shown){
        if(g_md_config.toc){
            $("#md-toc").show();
            $("#md-toc-resizer").show();
        }else{
            $("#md-toc").hide();
            $("#md-toc-resizer").hide();
        }
    }
}

// 打开MD配置弹框，回显当前配置
function ShowMdConfigModal(){
    $("#md-cfg-bullet").val(g_md_config.bullet);
    $("#md-cfg-bullet-ordered").val(g_md_config.bulletOrdered);
    $("#md-cfg-emphasis").val(g_md_config.emphasis);
    $("#md-cfg-strong").val(g_md_config.strong);
    $("#md-cfg-latex").prop('checked', g_md_config.latex);
    $("#md-cfg-toc").prop('checked', g_md_config.toc);
    $("#md-cfg-escape").prop('checked', g_md_config.escape_chars);
    // 图片存储方式
    if(g_md_config.img_store === 'local'){
        $("#md-cfg-img-local").prop('checked', true);
    }else{
        $("#md-cfg-img-base64").prop('checked', true);
    }
    $("#md-cfg-img-dir").val(g_md_config.img_dir_rule || 'images/{mdname}');
    $("#md-cfg-img-remote").prop('checked', !!g_md_config.img_remote);
    $('input[name="md-cfg-img-store"]').off('change', SynchImageDirVis).on('change', SynchImageDirVis);
    SynchImageDirVis();
    $("#md-config-modal").modal('show');
}

// 根据图片存储方式选择，显示/隐藏"存放规则"输入框
function SynchImageDirVis(){
    let local = $("#md-cfg-img-local").prop('checked');
    $("#md-cfg-img-dir").toggle(!!local);
}

// 保存MD配置并应用
function SaveMdConfig(){
    let old_latex = g_md_config.latex;
    let old_img_remote = g_md_config.img_remote;
    g_md_config.bullet = $("#md-cfg-bullet").val();
    g_md_config.bulletOrdered = $("#md-cfg-bullet-ordered").val();
    g_md_config.emphasis = $("#md-cfg-emphasis").val();
    g_md_config.strong = $("#md-cfg-strong").val();
    g_md_config.latex = $("#md-cfg-latex").prop('checked');
    g_md_config.toc = $("#md-cfg-toc").prop('checked');
    g_md_config.escape_chars = $("#md-cfg-escape").prop('checked');
    g_md_config.img_store = $("#md-cfg-img-local").prop('checked') ? 'local' : 'base64';
    g_md_config.img_dir_rule = ($("#md-cfg-img-dir").val() || '').trim() || 'images/{mdname}';
    g_md_config.img_remote = $("#md-cfg-img-remote").prop('checked');
    SyncMdCfgGlobal();
    CallSys('md-config-set', g_md_config);
    ApplyMdConfigUI();
    // Latex 开关变化需重建md编辑器（保持当前位置）
    if(old_latex != g_md_config.latex && md_editor_state.shown && md_editor_state.crepe){
        ShowMdEditor('self');
    }
    $("#md-config-modal").modal('hide');
    Info("MD 配置已保存");
    if(old_img_remote !== g_md_config.img_remote){
        Info("远程图片开关已变更，重启应用后生效");
    }
}

// ==================================================== 界面字体设置 ====================================================
// 合并默认值并过滤非法配置，避免 html 上出现未知的字体/字号属性
function NormalizeUiConfig(cfg){
    let out = { font_family:'system', font_size:'normal' };
    if(cfg && typeof cfg === 'object'){
        if(UI_FONT_FAMILIES.indexOf(cfg.font_family) >= 0){ out.font_family = cfg.font_family; }
        if(UI_FONT_SIZES.indexOf(cfg.font_size) >= 0){ out.font_size = cfg.font_size; }
    }
    return out;
}

// 检测某个字体选项在当前主机是否可用：候选名任一存在即可（system 始终可用）
function IsUiFontAvailable(font_family){
    let names = UI_FONT_FAMILY_CANDIDATES[font_family];
    if(!names || !names.length){ return true; }
    if(!document.fonts || typeof document.fonts.check !== 'function'){ return true; }
    for(let i = 0; i < names.length; i++){
        try{
            if(document.fonts.check('16px "' + names[i] + '"')){ return true; }
        }catch(e){ /* ignore */ }
    }
    return false;
}

// 读取/设置字体下拉框。注意：当前选中项可能因“未安装”而 disabled，
// 此时 jQuery .val() 会返回 null，需直接按 selectedIndex 读取。
function GetUiFontSelectValue(){
    let el = document.getElementById('ui-cfg-font-family');
    if(!el){ return 'system'; }
    let opt = el.options[el.selectedIndex];
    return (opt && opt.value) || 'system';
}
function SetUiFontSelectValue(value){
    let el = document.getElementById('ui-cfg-font-family');
    if(!el){ return; }
    for(let i = 0; i < el.options.length; i++){
        if(el.options[i].value === value){
            el.selectedIndex = i;
            return;
        }
    }
    el.selectedIndex = 0;
}

// 刷新字体下拉框：未安装的字体置灰并标注，当前选中项不可用时提示回退
function RefreshUiFontAvailability(){
    let current = g_ui_config.font_family || 'system';
    $("#ui-cfg-font-family option").each(function(){
        let $opt = $(this);
        if($opt.attr('data-label') === undefined){ $opt.attr('data-label', $opt.text()); }
        let label = $opt.attr('data-label');
        let id = $opt.val();
        let available = (id === 'system') || IsUiFontAvailable(id);
        $opt.prop('disabled', !available);
        $opt.text(available ? label : label + '（未安装）');
        $opt.attr('title', available ? '' : '当前系统未检测到该字体，实际显示会回退到可用字体');
    });
    if(GetUiFontSelectValue() !== current){
        SetUiFontSelectValue(current);
    }
    UpdateUiFontHint();
}

// 下拉框下方的提示语：当前字体不可用时改为回退提示
function UpdateUiFontHint(){
    let id = GetUiFontSelectValue();
    let available = (id === 'system') || IsUiFontAvailable(id);
    $("#ui-cfg-font-hint")
        .toggleClass('ui-cfg-hint-warn', !available)
        .text(available ? '字体未安装时会自动回退到系统可用字体' : '当前选择的字体未安装，实际显示会回退到可用字体');
}

// 应用字体设置：通过 html 的 data 属性切换 CSS 变量
function ApplyUiConfig(){
    document.documentElement.setAttribute('data-font-family', g_ui_config.font_family);
    document.documentElement.setAttribute('data-font-size', g_ui_config.font_size);

    // 字体/行高变化后行号需要重新测量；尽量保持原来的滚动位置
    let ta = document.getElementById('last-note');
    if(ta && ta.clientWidth > 0){
        let scroll_top = ta.scrollTop;
        UpdateLastNoteGutter(ta.value);
        ta.scrollTop = scroll_top;
        $("#last-note").trigger('scroll');
    }

    // 目录高亮缓存的是标题相对位置，字体变化后需标记失效
    if(window.MdToc && typeof MdToc.refreshLayout === 'function'){
        MdToc.refreshLayout();
    }

    // 通知编辑器/CodeMirror 等组件重新计算布局
    window.dispatchEvent(new Event('resize'));
}

// 打开字体设置弹框，回显当前配置
function ShowUiConfigModal(){
    // 每次打开时重新检测，字体可能在程序运行期间安装
    RefreshUiFontAvailability();
    SetUiFontSelectValue(g_ui_config.font_family);
    $("input[name='ui-cfg-font-size']").prop('checked', false);
    $("input[name='ui-cfg-font-size'][value='" + g_ui_config.font_size + "']").prop('checked', true);
    UpdateUiConfigPreview();
    UpdateUiFontHint();
    $("#ui-config-modal").modal('show');
}

// 弹框内预览：在预览容器上覆盖字体/字号属性，不影响主界面
function UpdateUiConfigPreview(){
    let family = GetUiFontSelectValue();
    let size = $("input[name='ui-cfg-font-size']:checked").val() || 'normal';
    $("#ui-cfg-preview").attr('data-font-family', family).attr('data-font-size', size);
    UpdateUiConfigPreviewSummary(size);
}

// 预览摘要：显示当前档位下各区域的字号（直接读预览容器的 CSS 变量，避免和样式表里的数值重复维护）
function UpdateUiConfigPreviewSummary(size){
    let el = document.getElementById('ui-cfg-preview');
    let label = document.getElementById('ui-cfg-preview-summary');
    if(!el || !label){ return; }
    let names = { small:'小', normal:'标准', large:'大', xlarge:'极大' };
    let cs = window.getComputedStyle(el);
    let content = (cs.getPropertyValue('--content-font-size') || '').trim();
    let sidebar = (cs.getPropertyValue('--sidebar-font-size') || '').trim();
    let name = names[size] || names.normal;
    label.textContent = '预览 · ' + name + '（正文 ' + content + ' / 目录、文件树、行号 ' + sidebar + '）';
}

// 恢复默认（先改表单和预览，点保存后才真正生效）
function ResetUiConfigForm(){
    SetUiFontSelectValue('system');
    $("input[name='ui-cfg-font-size']").prop('checked', false);
    $("input[name='ui-cfg-font-size'][value='normal']").prop('checked', true);
    UpdateUiConfigPreview();
    UpdateUiFontHint();
}

// 保存字体设置并立即应用
function SaveUiConfig(){
    let cfg = NormalizeUiConfig({
        font_family: GetUiFontSelectValue(),
        font_size: $("input[name='ui-cfg-font-size']:checked").val(),
    });
    g_ui_config.font_family = cfg.font_family;
    g_ui_config.font_size = cfg.font_size;
    CallSys('ui-config-set', g_ui_config);
    ApplyUiConfig();
    $("#ui-config-modal").modal('hide');
    Info("字体设置已保存");
}

// ==================================================== 本地文件编辑模式（只支持md文件） ====================================================
// 是否处于文件只读状态（仅文件模式下有效，笔记模式始终可编辑）
function GetFileReadonly(){
    return file_data.mode ? !!file_data.readonly : false;
}

// 同步UI反映当前只读状态：textarea只读、切换按钮图标/标题、查看变更/替换/新建按钮禁用
function ApplyFileReadonlyUI(){
    let ro = GetFileReadonly();
    $("#last-note").prop('readonly', ro);
    let lock = $("#file-lock-btn");
    if(ro){
        // 只读状态显示铅笔，表示点击可进入编辑
        lock.addClass('glyphicon-pencil').removeClass('glyphicon-eye-open').attr('title', '只读模式，点击进入编辑');
    }else{
        // 编辑状态显示睁眼，表示点击可切换为只读查看
        lock.removeClass('glyphicon-pencil').addClass('glyphicon-eye-open').attr('title', '编辑模式，点击切换为只读');
    }
    $("#file-diff-btn").toggleClass('disabled', ro);
    $("#file-replace-btn").toggleClass('disabled', ro);
    $("#file-new-btn").toggleClass('disabled', ro);
}

// 设置文件只读状态并重建当前编辑器（仅文件模式，未打开文件时忽略）
function SetFileReadonly(v){
    file_data.readonly = !!v;
    if(!file_data.mode) return;
    ApplyFileReadonlyUI();
    if(md_editor_state.shown){
        // md编辑器需重建以套用只读（隐藏工具栏+禁用编辑）
        let pos = CaptureMdPos();
        HideMdEditor();
        ShowMdEditor(pos);
    }
}

// 切换文件只读/编辑模式；切换为只读前若有未保存修改，询问丢弃还是先保存
function ToggleFileReadonly(){
    if(!file_data.mode) return;
    let target = !file_data.readonly;
    if(target && HasUnsavedFiles()){
        MyModal.Confirm("存在未保存的本地文件修改，是否丢弃修改并切换为只读 ？", function(){
            $("#my-confirm").modal('hide');
            // 确定：丢弃全部未保存修改，恢复磁盘内容
            let had_md = DiscardAllFileMods();
            SetFileReadonly(true);
            if(had_md){ ShowMdEditor(); }
            Info("已丢弃修改并切换为只读");
        }, function(){
            Info("已取消切换为只读");
        }, { text:"保存后切换", fun:function(){
            $("#my-confirm").modal('hide');
            SaveAllModifiedFiles();
            SetFileReadonly(true);
        }}, "未保存修改", 600, 100);
        return;
    }
    SetFileReadonly(target);
}

function CurFile(){
    return file_data.files[file_data.cur_index] || null;
}

function GetFileName(path){
    let idx = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
    return idx >= 0 ? path.substring(idx + 1) : path;
}

// 同步当前文件编辑中的内容到working缓存
function SyncCurFileWorking(){
    let f = CurFile();
    if(f){ f.working = GetCurModifyNoteContent(); }
}

// 检查是否存在未保存的本地文件
function HasUnsavedFiles(){
    SyncCurFileWorking();
    return file_data.files.some(f => f.working != f.content);
}

// 请求后台弹出文件选择对话框
function OpenLocalFileDialog(){
    CallSys('open-file-dialog');
}

function DoOpenFiles(paths){
    for(let p of paths){
        CallSys('read-local-file', {path: p});
    }
}

// 后台读取完成后添加文件（已打开则直接切换）
function AddLocalFile(path, content, mtime){
    console.log('[PERF] renderer-file-ready @' + Math.round(performance.now()) + 'ms: ' + GetFileName(path));
    // 换行统一为\n，避免md编辑器与diff比较时出现CRLF差异
    content = String(content).replace(/\r\n/g, '\n');
    let exist = file_data.files.findIndex(f => f.path === path);
    if(exist >= 0){
        SwitchToFile(exist);
        Info("文件已打开，切换到《" + file_data.files[exist].name + "》");
        return;
    }
    // 新文件进入文件列表，使所在目录的文件树缓存失效（新建/首次打开的文件需要出现在树中）
    if(window.FileTree){ FileTree.invalidatePath(path); }
    let f = {
        path: path,
        name: GetFileName(path),
        content: content,
        working: content,
        mtime: mtime,        // 磁盘文件的修改时间，用于检测外部修改
        exists: true,
        md_shown: true,    // md文件默认使用md编辑器
    };
    file_data.files.push(f);
    CallSys('watch-file', {path: path});   // 注册实时监听，检测外部修改
    let first_enter = !file_data.mode;
    if(first_enter){
        file_data.mode = true;
        file_data.readonly = true;   // 进入文件模式默认只读
        ApplyFileModeUI();
        ApplyFileReadonlyUI();
    }
    SwitchToFile(file_data.files.length - 1);
    ShowBoard('#last-note-board');
    Info("已打开《" + f.name + "》");
}

// 外部修改重载：用磁盘最新内容替换已打开文件的缓存并刷新界面
function ReloadLocalFile(f, content, mtime){
    content = String(content).replace(/\r\n/g, '\n');
    f.content = content;
    f.working = content;
    f.mtime = mtime;
    f.exists = true;
    if(file_data.files[file_data.cur_index] === f){
        // 当前文件：同步编辑器（内容已变化，不恢复位置）
        $("#last-note").val(content);
        UpdateLastNoteGutter(content);
        if(md_editor_state.shown){
            ShowMdEditor();
        }
    }
    RenderFileTabs();
    Info("已重新加载《" + f.name + "》");
    if(window.FindBox){ FindBox.refresh(); }
}

// ===== 外部修改检测（主进程fs.watch实时监听，磁盘一变即回调）=====
// 收到监听回调后比较mtime：与保存后记录的一致说明是自身保存触发，忽略；否则视为外部修改
function HandleFileMtimeChanged(path, mt){
    let f = file_data.files.find(x => x.path === path);
    if(!f) return;
    if(mt == -1){
        // 文件在磁盘上被删除
        if(f.exists !== false){
            f.exists = false;
            Info("文件《" + f.name + "》已在磁盘上被删除，保存时需注意");
            // 文件树中移除已删除的文件
            if(window.FileTree){ FileTree.invalidatePath(path); }
        }
        return;
    }
    f.exists = true;
    if(f.mtime !== undefined && Math.abs(f.mtime - mt) > 1){
        f.mtime = mt;   // 先更新mtime，防止重复触发
        HandleExternalModify(f);
    }
}

// 文件被外部修改：无未保存编辑时自动重载，有编辑时询问用户
function HandleExternalModify(f){
    if(f.working == f.content){
        // 无未保存编辑：自动重新加载磁盘内容
        CallSys('read-local-file', {path: f.path, reload: true});
        Info("《" + f.name + "》已在外部被修改，已重新加载");
    }else{
        // 有未保存编辑：提示用户选择（重新加载会丢弃未保存修改）
        MyModal.Confirm("文件《" + f.name + "》已在外部被修改，当前存在未保存的编辑。是否重新加载？（未保存的修改将丢失）", function(){
            $("#my-confirm").modal('hide');
            CallSys('read-local-file', {path: f.path, reload: true});
        }, function(){
            Info("已忽略外部修改，保留当前编辑");
        }, null, "文件已被外部修改", 600, 100);
    }
}

// 切换到指定文件（tab点击/新打开文件）
function SwitchToFile(index){
    if(index == file_data.cur_index && CurFile()){ return; }
    // 保存当前文件的编辑状态
    let cur = CurFile();
    if(cur){
        cur.working = GetCurModifyNoteContent();
        cur.md_shown = md_editor_state.shown;
    }
    file_data.cur_index = index;
    let f = file_data.files[index];
    $("#last-note").val(f.working);
    // 文件内容使用等宽字体（文本模式下md源码更易读）
    $("#last-note").addClass('equal-width-font');
    UpdateLastNoteGutter(f.working);
    $("#last-note").scrollTop(0);
    if(f.md_shown){
        ShowMdEditor();
    }else if(md_editor_state.shown){
        HideMdEditor(false);
    }
    $("#last-note").trigger('scroll');
    TriggerNoteInput();
    RenderFileTabs();
    // 窗口标题以当前文件名开头，便于区分多个进程窗口；末尾 MD 标明当前处于本地 md 编辑模式
    CallSys('set-window-title', f.name + " - Snippet Notes MD");
    Info("已切换到《" + f.name + "》");
    // 查找框打开时切换到新文件后重新计算匹配
    if(window.FindBox){ FindBox.refresh(); }
    // 文件树根目录跟随当前文件
    if(window.FileTree){ FileTree.refreshForCurrentFile(); }
}

// 关闭指定文件（tab关闭按钮）
function CloseFile(index){
    let f = file_data.files[index];
    if(!f) return;
    if(index == file_data.cur_index){
        f.working = GetCurModifyNoteContent();
    }
    let do_close = ()=>{
        CallSys('unwatch-file', {path: f.path});   // 关闭文件时移除监听
        file_data.files.splice(index, 1);
        if(file_data.files.length == 0){
            // 所有文件已关闭，自动返回笔记模式
            DoExitFileMode();
            return;
        }
        if(index == file_data.cur_index){
            // 关闭的是当前文件，激活相邻文件
            file_data.cur_index = -1;
            SwitchToFile(Math.min(index, file_data.files.length - 1));
        }else{
            if(index < file_data.cur_index){ file_data.cur_index -= 1; }
            RenderFileTabs();
        }
        Info("已关闭《" + f.name + "》");
    };
    if(f.working != f.content){
        MyModal.Confirm("文件《" + f.name + "》尚未保存，是否保存后关闭 ？", function(){
            $("#my-confirm").modal('hide');
            CallSys('save-local-file', {path: f.path, content: f.working});
            do_close();
        }, function(){
            Info("已取消关闭");
        }, { text:"丢弃变更", fun:function(){
            $("#my-confirm").modal('hide');
            do_close();
        }}, "文件已被修改", 600, 100);
    }else{
        do_close();
    }
}

// 关闭全部文件后返回笔记模式（关闭文件逻辑内部调用）
function DoExitFileMode(){
    // 退出文件模式：批量移除所有文件监听
    for(let f of file_data.files){
        CallSys('unwatch-file', {path: f.path});
    }
    let had_md = md_editor_state.shown;
    file_data.files = [];
    file_data.cur_index = -1;
    file_data.mode = false;
    file_data.readonly = true;   // 复位，下次进入文件模式默认只读
    $("#last-note").prop('readonly', false);   // 恢复笔记编辑
    if(had_md){ HideMdEditor(false); }
    if(note_data.last_note.name === undefined){
        // 带文件启动的进程从未加载过笔记，返回笔记模式时才首次加载
        CallSys('get-last-note');
    }else{
        // 恢复笔记编辑界面
        UpdateLastNote(note_data.last_note);
        // UpdateLastNote的后续更新分支不会恢复md模式，这里按笔记标题手动恢复
        if(!md_editor_state.shown && note_data.last_note.name[0] == '#'){
            ShowMdEditor();
        }
    }
    ApplyFileModeUI();
    RenderFileTabs();
    // 退出文件模式后关闭浮动查找框
    if(window.FindBox){ FindBox.close(); }
    // 恢复默认窗口标题与笔记模式图标
    CallSys('set-window-title', "Snippet Notes");
    CallSys('set-window-icon', 'note');
    Info("已返回笔记模式");
}

// 保存当前本地文件
function SaveCurLocalFile(){
    if(GetFileReadonly()){
        Info("当前为只读模式，无法保存");
        return;
    }
    let f = CurFile();
    if(!f) return;
    let content = GetCurModifyNoteContent();
    if(content == f.content){
        Info("数据未修改，无需保存");
        return;
    }
    Info('开始保存 ...');
    CallSys('save-local-file', {path: f.path, content: content});
}

// 保存所有有修改的本地文件（退出/返回前）
function SaveAllModifiedFiles(){
    SyncCurFileWorking();
    for(let f of file_data.files){
        if(f.working != f.content){
            CallSys('save-local-file', {path: f.path, content: f.working});
        }
    }
}

// 丢弃所有本地文件的未保存修改，恢复磁盘内容显示；返回丢弃前是否处于md模式
function DiscardAllFileMods(){
    let had_md = md_editor_state.shown;
    if(had_md){
        // 丢弃时不同步编辑器当前内容（#last-note即将恢复为磁盘内容）
        HideMdEditor(false);
    }
    for(let f of file_data.files){
        f.working = f.content;
    }
    let cur = CurFile();
    if(cur){
        $("#last-note").val(cur.content);
        UpdateLastNoteGutter(cur.content);
    }
    RenderFileTabs();
    return had_md;
}

// 渲染文件tabs
function RenderFileTabs(){
    // tab插入到第一个静态按钮之前（打开按钮已移至最后）
    let anchor_li = $("#file-nav-tabs").children("li:not(.file-tab)").first();
    let nav_h_before = $("#file-nav-tabs").outerHeight() || 0;
    $(".file-tab").remove();
    for(let i = 0; i < file_data.files.length; i++){
        let f = file_data.files[i];
        let li = $("<li class='file-tab'></li>");
        if(i == file_data.cur_index){ li.addClass("active"); }
        let a = $("<a class='top-nav'></a>").attr("title", f.path);
        a.append($("<span class='file-tab-name'></span>").text(f.name));
        if(f.working != f.content){
            // 未保存状态用橙色小圆点表示（带提示，替代原来的“ *”文本）
            a.append($("<span class='file-tab-flag' title='有未保存修改'></span>"));
        }
        let close_btn = $("<span class='file-tab-close glyphicon glyphicon-remove' title='关闭文件'></span>");
        close_btn.click(function(e){
            e.stopPropagation();
            CloseFile(i);
        });
        a.append(close_btn);
        a.click(function(){
            SwitchToFile(i);
        });
        li.append(a);
        anchor_li.before(li);
    }
    // 标签换行会改变页签栏高度，同步下方内容区的位置与高度
    if(file_data.mode && nav_h_before !== ($("#file-nav-tabs").outerHeight() || 0)){
        ApplySideColumns();
    }
}

// 文件模式与笔记模式的界面元素切换
function ApplyFileModeUI(){
    document.body.classList.toggle('file-mode', !!file_data.mode);
    if(file_data.mode){
        $("#note-nav-tabs").hide();
        $(".note-only").hide();
        $("#file-nav-tabs").show();
    }else{
        $("#note-nav-tabs").show();
        $(".note-only").show();
        $("#file-nav-tabs").hide();
        // 退出文件模式：重置文件树，下次进入时默认展开
        tree_shown = true;
        if(window.FileTree){ FileTree.reset(); }
    }
    ApplyFileTreeUI();
    InitSize();
}
// 拷贝文字到剪贴板，支持多行文本
function CopyText(text){
    if(navigator.clipboard){
        navigator.clipboard.writeText(text).then(function() {
            MyModal.Alert("已拷贝"+text.length+"字符到剪贴板");
        }, function() {
            MyModal.Alert("拷贝失败");
        });
        return;
    }else{
        // 效果不稳定，有时候会拷贝失败
        // 创建一个textarea元素
        var textarea = document.createElement('textarea');
        // 设置textarea的内容为需要拷贝的文本内容
        textarea.value = text;
        // 将textarea元素添加到body中
        document.body.appendChild(textarea);
        // 选中textarea中的文本
        textarea.select();
        // 执行拷贝操作
        if(document.execCommand('copy')){
            MyModal.Alert("已拷贝"+text.length+"字符到剪贴板");
        }else{
            MyModal.Alert("拷贝失败");
        }
        // 将textarea元素从body中移除
        document.body.removeChild(textarea)
    }
}


$(function(){
    // 从后台获取初始数据，并初始化界面
    CallSys('get-last-note')
    // 请求MD配置（符号类经__MD_CFG即时生效，Latex/目录在返回后应用）
    CallSys('md-config-get')
    // 请求界面字体设置（html 上已有默认属性，返回后按配置覆盖）
    CallSys('ui-config-get')
    // 请求diff面板设置（比对模式、过滤正则、是否只显示变更行）
    CallSys('diff-config-get')
    // 初始化MD目录宽度拖拽
    InitTocResizer()
    // 初始化文件树宽度拖拽
    InitTreeResizer()
    // 初始化字体可用性检测（未安装的字体在设置弹框中置灰）
    RefreshUiFontAvailability()

    // #search-param-content的checkbox选中时设置toggle背景色
    $("#search-param-content input[type='checkbox']").change(function(){
        // 有任何一个checkbox被选中时设置边框橘色发光
        if($("#search-param-content input[type='checkbox']:checked").length > 0){
            $("#search-param-toggle").css("background-color", "#f7f7f7");
        }else{
            $("#search-param-toggle").css('background-color', '');
        }
    });

    $("#search-param-toggle").click(()=>{
        // 切换 #search-param-content 的显示状态
        $("#search-param-content").toggle();
    });
    // 当不在#search-param-content区域时隐藏
    $("#search-param-content").hover(()=>{}, ()=>{
        $("#search-param-content").hide();
    });

    $("#md-cfg-save-btn").click(function(){
        SaveMdConfig();
    });

    // 字体设置弹框：下拉/单选变化时实时刷新预览
    $("#ui-cfg-font-family").change(function(){
        UpdateUiConfigPreview();
        UpdateUiFontHint();
    });
    $("input[name='ui-cfg-font-size']").change(function(){
        UpdateUiConfigPreview();
    });
    $("#ui-cfg-reset-btn").click(function(){
        ResetUiConfigForm();
    });
    $("#ui-cfg-save-btn").click(function(){
        SaveUiConfig();
    });

    $("#search-btn").click(()=>{
        if($("#search-input").val().length < 1){
            Info("搜索内容不能为空");
        }else{
            Info("开始搜索 ...");
            CallSys('search', { 
                key:$("#search-input").val(), 
                cur_note_flag:$("#search-cur-page").prop("checked"), 
                use_reg:$("#search-use-reg").prop("checked"), 
                id:note_data.last_note.id
            });
        }
    });

    /* if  input enter then call #search-btn click */
    $('#search-input').bind('keyup', function(event) {
        if (event.keyCode == '13') {
            var input = $(event.target);
            //处理按回车键后的逻辑
            if(input.val() != ""){
                $("#search-btn").click();
            }else{
                // 搜索字符串为空时展示编辑界面
                ShowBoard('#last-note-board');
            }
        }
    });
    // 点击时自动选中搜索框
    $('#search-input').focus((e)=>{
        let input = $(e.target);
        if(input.val() != ""){
            input.select();
        }
    });

    // 快捷键
    $('body').bind('keydown', function(event) {
        if((event.ctrlKey || event.metaKey)){
            if(event.keyCode == 83){
                // ctrl + s 保存
                if(file_data.mode){
                    SaveCurLocalFile();
                }else{
                    SaveAndUpdateNote();
                }
            }else if(event.keyCode == 70){
                // ctrl + f：笔记模式聚焦全局搜索；本地文件模式打开浮动查找框
                if(file_data.mode){
                    if(window.FindBox){ FindBox.open(); }
                    event.preventDefault();
                }else{
                    $("#search-input").focus();
                }
            }else if(event.keyCode == 72){
                // ctrl + h 替换
                if(file_data.mode){
                    $("#file-replace-btn").click();
                }else{
                    $("#note-replace-btn").click();
                }
            }
        }
    });
    // 快捷键

    // TODO: test
    //ShowBoard("#res-detail-board");

    $("#search-close-btn").click(function(){
        ShowBoard('#last-note-board');
    });

    $("#search-detail-close-btn").click(function(){
        ShowBoard('#search-res-board');
    });

    $("#search-detail-edit-btn").click(function(){
        EditSearchDetail($('#res-detail').attr('nid'), $("#res-detail").attr("range"));
    });

    $("#res-detail").dblclick(function(e) {
        EditSearchDetail($('#res-detail').attr('nid'), $("#res-detail").attr("range"));
    });

    $("#search-detail-home-btn").click(()=>{
        ShowBoard('#last-note-board');
    });

    // 处理默认笔记标题中的家图标点击事件
    $("#default-note-title-btn").click(function(){
        // 请求后台获取默认笔记ID
        CallSys('show-default-note', null);
    });

    $("#add-note-btn").click(()=>{
        if(IsLastModify()){
            MyModal.Alert("笔记已被修改，请先保存");
            return;
        }

        UpdateLastNote({id:-1, name:"新笔记", content:""});
    });

    $('#diff-note-btn').click(()=>{
        if(!IsLastModify()){
            MyModal.Alert('没有变更');
            return;
        }
        ShowDiff(note_data.last_note.content, GetCurModifyNoteContent());
    });

    $("#md-mode-btn").click(()=>{
        SwitchMdEditor();
    });

    $("#last-note").on('input', MyTimer.Debounce(()=>{
        var cur = $("#last-note").val();
        // 文本模式下内容变化时同步行号列（md模式下编辑区隐藏，行号不可见无需更新）
        if(!md_editor_state.shown){
            UpdateLastNoteGutter(cur);
        }
        if(file_data.mode){
            // 文件模式：同步working缓存并更新tab上的修改标记（只读模式不更新，避免误报）
            let f = CurFile();
            if(f){
                if(!file_data.readonly){
                    f.working = cur;
                    RenderFileTabs();
                }
            }
        }else if(IsLastModify()){
            $("#edit-flag").addClass('visible');
        }else{
            $("#edit-flag").removeClass('visible');
        }
    }, 200));

    // 文本滚动时同步行号滚动
    $("#last-note").on('scroll', function(){
        var gt = $("#last-note-gutter");
        gt.scrollTop($(this).scrollTop());
    });

    $("#last-note").keydown(function(e){
        // 笔记编辑特殊处理
        // last-note输入tab键时对选择的文本进行缩进处理
        if(e.keyCode == 9){
            if(e.shiftKey){
                // shift + tab时取消缩进
                e.preventDefault();
                var start = this.selectionStart;
                var end = this.selectionEnd;
                var selected = window.getSelection().toString();
                let indentedText = selected.split('\n').map(line => {
                    if (line.length >= 4 && line.substring(0, 4) == '    '){
                        return line.substring(4);
                    }else{
                        return line;
                    }
                }).join('\n');  
                var $this = $(this);
                var pre_value = $this.val();
                $this.val(pre_value.substring(0, start) + indentedText + pre_value.substring(end));
                // 重新设置选择的文本位置
                this.selectionStart = start;
                this.selectionEnd = start + indentedText.length;
            }else{
                // tab时缩进
                e.preventDefault();
                var start = this.selectionStart;
                var end = this.selectionEnd;
                var $this = $(this);
                var pre_value = $this.val();
                if(start == end){
                    // 没有选择文本时直接插入4个空格
                    $this.val(pre_value.substring(0, start) + '    ' + pre_value.substring(end));
                    // 重新设置选择的文本位置
                    this.selectionStart = start + 4;
                    this.selectionEnd = start + 4;
                }else{
                    var selected = window.getSelection().toString();
                    let indentedText = selected.split('\n').map(line => {
                        if (line.length > 0){
                            return '    ' + line;
                        }else{
                            return line;
                        }
                    }).join('\n');  
                    $this.val(pre_value.substring(0, start) + indentedText + pre_value.substring(end));
                    // 重新设置选择的文本位置
                    this.selectionStart = start;
                    this.selectionEnd = start + indentedText.length;
                }
            }
            // 触发input事件
            $(this).trigger('input');
        }
    });


    $("#note-his-btn").click(function(){
        CallSys("get_history_notes", note_data.last_note.id);
    });

    // 编辑器内容查找并替换（笔记与本地文件共用）
    function ShowReplaceDialog(){
        // 弹框输入替换内容
        // 生成替换的原始值及目标值输入框的html代码
        var replace_html=`
        <div class="form-group">
            <input type="text" class="form-control" id="noteeditor-replace-from" placeholder="原始值(正则表达式)">
        </div>
        <div class="form-group">
            <input type="text" class="form-control" id="noteeditor-replace-to" placeholder="目标值">
        </div>
        `
        MyModal.Alert(replace_html, function(){
            if($("#noteeditor-replace-from").length < 1 || $("#noteeditor-replace-to").length < 1){
                Info("替换内容不能为空");
                return;
            }
            var from_reg = new RegExp($("#noteeditor-replace-from").val(), 'g');
            var to_str = $("#noteeditor-replace-to").val();
            // 替换当前编辑器内容（md模式取md编辑器内容）
            var new_str = GetCurModifyNoteContent().replace(from_reg, to_str);
            $("#last-note").val(new_str);
            if(md_editor_state.shown){
                // 重建Crepe以反映替换结果
                ShowMdEditor();
            }
            // 替换后触发last note input事件
            TriggerNoteInput();
        }, 600, 120, "请输入查找并替换内容");
        // 设置500ms延时后自动聚焦，留出渲染时间
        setTimeout(()=>{
            $("#noteeditor-replace-from").focus();
        }, 500);
    }

    $("#note-replace-btn").click(function(){
        ShowReplaceDialog();
    });

    $("#file-replace-btn").click(function(){
        if(GetFileReadonly()){
            Info("当前为只读模式，已禁用查找替换");
            return;
        }
        if(!CurFile()){
            MyModal.Alert("没有打开的文件");
            return;
        }
        ShowReplaceDialog();
    });

    // 打开本地md文件
    $("#open-file-btn").click(function(){
        OpenLocalFileDialog();
    });

    $("#file-open-btn").click(function(){
        OpenLocalFileDialog();
    });

    // 文件树展开/收起（边框中间的伸缩开关）
    $("#file-tree-toggle-btn").click(function(){
        ToggleFileTree();
    });

    // 本地文件只读/编辑模式切换
    $("#file-lock-btn").click(function(){
        ToggleFileReadonly();
    });

    // 新建本地md文件
    $("#file-new-btn").click(function(){
        if(GetFileReadonly()){
            Info("当前为只读模式，已禁用新建文件");
            return;
        }
        CallSys('new-file-dialog', '');
    });

    // 本地文件查看变更
    $("#file-diff-btn").click(function(){
        if(GetFileReadonly()){
            Info("当前为只读模式，已禁用查看变更");
            return;
        }
        let f = CurFile();
        if(!f) return;
        let cur = GetCurModifyNoteContent();
        if(cur == f.content){
            MyModal.Alert('没有变更');
            return;
        }
        ShowDiff(f.content, cur, '文件变更: ' + f.name);
    });

    // 本地文件md/文本模式切换
    $("#file-md-mode-btn").click(function(){
        SwitchMdEditor();
    });

    $("#last-note-title-btn").click(function(){
        // 点击标题时显示选择笔记界面
        CallSys("get_all_note_names");
    });
    
});

 // 当窗口大小变化时的操作
var _resizeRafId = null;
$(window).resize(function(){
    InitSize();
    if(_resizeRafId) cancelAnimationFrame(_resizeRafId);
    _resizeRafId = requestAnimationFrame(function(){
        UpdateLastNoteGutter($("#last-note").val());
        _resizeRafId = null;
    });
});