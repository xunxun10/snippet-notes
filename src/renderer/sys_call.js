// 渲染进程：后台消息分发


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
                    // 兼容旧配置键 escape_chars（旧语义：是否转义 _ *），迁移为新的“词内下划线也转义”
                    if(v.escape_chars !== undefined && v.escape_inner_underscore === undefined){
                        g_md_config.escape_inner_underscore = (v.escape_chars === true);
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
                g_ui_config.tree_shown = cfg.tree_shown;
                tree_shown = cfg.tree_shown;
                g_ui_config.toc_shown = cfg.toc_shown;
                toc_shown = cfg.toc_shown;
                ApplyUiConfig();
                ApplyFileTreeUI();
                if(typeof ApplyMdTocUI === 'function'){ ApplyMdTocUI(); }
                if(window.MdToc && typeof window.MdToc.refreshLayout === 'function'){ window.MdToc.refreshLayout(); }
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
