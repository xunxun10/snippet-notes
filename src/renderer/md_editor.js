// 渲染进程：Markdown 编辑器（Crepe）显示 / 隐藏 / 模式切换


let md_editor_state = { shown: false, crepe: null, frontmatter: false };

// ---- YAML frontmatter 兼容（skill 格式 md） ----
// Crepe 不支持 frontmatter：开头的 --- 之后紧接正文、再来一行 --- 时，后者会被当成 setext
// 标题下划线，导致 name/description 变成大标题且行间软换行被合并（说明不换行）。这里只在
// 显示层转换：正文行尾加两个空格形成硬换行，关闭 --- 前补空行使其成为分割线；从编辑器取回
// 内容时再还原为 --- 形式，保证 #last-note 与磁盘内容不被改写。
const MD_FM_KEY_LINE = /^[A-Za-z][\w.-]*[ \t]*:/;
// 粗略校验 YAML frontmatter 正文：允许空行、注释、顶层键值和缩进的续行/子项
function IsMdFrontmatterBody(text){
    let has_key = false;
    let lines = text.split(/\r?\n/);
    for(let i = 0; i < lines.length; i++){
        let line = lines[i];
        if(line.trim() === '' || /^\s*#/.test(line) || /^\s+/.test(line)){ continue; }
        if(MD_FM_KEY_LINE.test(line)){ has_key = true; continue; }
        return false;
    }
    return has_key;
}
function MatchMdFrontmatter(md){
    if(!md){ return null; }
    let m = md.match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
    if(!m || !IsMdFrontmatterBody(m[1])){ return null; }
    return m;
}
function MdFrontmatterToEditor(md){
    let m = MatchMdFrontmatter(md);
    if(!m){ return md; }
    // frontmatter 正文按行显示：行首空格换成不换行空格（保留缩进且避免被解析成列表/代码块），
    // 行尾加两个空格形成硬换行（最后一行和空行不加）；
    // 关闭分割线前补一个空行，避免它被当成 setext 标题下划线
    let lines = m[1].split(/\r?\n/);
    let body = lines.map((line, i) => {
        let out = line.replace(/^ +/, spaces => '\u00A0'.repeat(spaces.length));
        return (i === lines.length - 1 || line === '') ? out : out + '  ';
    }).join('\n');
    return '---\n' + body + '\n\n---\n' + md.slice(m[0].length);
}
function MdEditorToFrontmatter(md){
    if(!md){ return md; }
    let lines = md.split('\n');
    // 第一行应是我们插入的分割线（Crepe 会序列化成 ***）
    if(!/^(?:-{3,}|\*{3,}|_{3,})[ \t]*$/.test(lines[0])){ return md; }
    // 找关闭分割线
    let close = -1;
    for(let i = 1; i < lines.length; i++){
        if(/^(?:-{3,}|\*{3,}|_{3,})[ \t]*$/.test(lines[i])){ close = i; break; }
    }
    if(close < 0){ return md; }
    let body_lines = lines.slice(1, close);
    // 去掉分割线后、关闭分割线前的空行（生成时补的分隔空行）
    while(body_lines.length && body_lines[0].trim() === ''){ body_lines.shift(); }
    while(body_lines.length && body_lines[body_lines.length - 1].trim() === ''){ body_lines.pop(); }
    // 去掉行尾硬换行标记（反斜杠或两个以上空格），行首不换行空格还原为空格
    let body = body_lines.map(line => {
        let out = line.replace(/[ \t]*(?:\\|[ \t]{2,})[ \t]*$/, '');
        return out.replace(/^\u00A0+/, spaces => ' '.repeat(spaces.length));
    }).join('\n');
    let rest = lines.slice(close + 1).join('\n');
    return '---\n' + body + '\n---\n' + rest;
}
// 取编辑器内容的统一入口：图片链接现实化前先还原 frontmatter
function GetMdEditorMarkdown(){
    let md = '';
    try{ md = (md_editor_state.crepe ? md_editor_state.crepe.getMarkdown() : '') || ''; }catch(e){ md = ''; }
    if(md && md_editor_state.frontmatter){ md = MdEditorToFrontmatter(md); }
    return md;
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
    // 记录当前文档是否含 YAML frontmatter，取回编辑器内容时据此还原
    md_editor_state.frontmatter = !!MatchMdFrontmatter($("#last-note").val());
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
        defaultValue: MdFrontmatterToEditor($("#last-note").val() || ""),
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
            // 还原为源格式的 frontmatter，保证 #last-note 与磁盘内容一致
            if(md_editor_state.frontmatter){ md = MdEditorToFrontmatter(md); }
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
            try{ $("#last-note").val(RealizeCacheOnString(GetMdEditorMarkdown())); }catch(e){}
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
        try{ $("#last-note").val(RealizeCacheOnString(GetMdEditorMarkdown())); }catch(e){}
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
