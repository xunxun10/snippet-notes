// 渲染进程：本地 md 文件编辑模式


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
