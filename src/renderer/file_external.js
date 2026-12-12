// 渲染进程：本地文件外部修改检测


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
