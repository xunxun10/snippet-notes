// 渲染进程：Markdown 编辑器（Crepe）显示 / 隐藏 / 模式切换


let md_editor_state = { shown: false, crepe: null, frontmatter: false, source: null, serialized: '' };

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
// 直接取编辑器当前序列化内容（会经过 remark-stringify，格式可能被规范化）
function GetMdEditorRawMarkdown(){
    let md = '';
    try{ md = (md_editor_state.crepe ? md_editor_state.crepe.getMarkdown() : '') || ''; }catch(e){ md = ''; }
    if(md && md_editor_state.frontmatter){ md = MdEditorToFrontmatter(md); }
    return md;
}

// 取编辑器内容的统一入口：优先返回“保留原始格式”的源文本。
// Crepe 是所见即所得编辑器，每次输出都会经 remark-stringify 重新序列化，
// 会把 --- 改成 ***、补全/去掉转义、重排表格等。若直接写回，仅打开 md 模式
// 也可能造成文件内容变化。这里维护 source（原始格式）与 serialized（当前
// 编辑器序列化结果）两份文本，用户编辑时只把发生变化的行替换到 source，
// 未改动的行保持磁盘原文。
function GetMdEditorMarkdown(){
    if(md_editor_state.crepe && md_editor_state.source != null){
        return md_editor_state.source;
    }
    return GetMdEditorRawMarkdown();
}

// 拆分文本为行数组，并记录末尾是否带换行（避免源文件末尾换行差异导致行数不一致）
function MdSplitLines(text){
    text = String(text == null ? '' : text);
    if(text === ''){ return { lines: [], eol: false }; }
    let eol = /\n$/.test(text);
    let body = eol ? text.slice(0, -1) : text;
    return { lines: body.split('\n'), eol: eol };
}

// 拼接行数组，保留源文件末尾是否有换行的习惯
function MdJoinLines(lines, eol){
    let text = lines.join('\n');
    if(text !== '' && eol){ text += '\n'; }
    return text;
}

// 将编辑器最新序列化结果 next 应用到原始文本 source：
// 以 base（上一次序列化结果）与 next 的行级差异定位编辑区域，只替换这些行，
// 其余行继续使用 source 原文。
function PatchMdSource(source, base, next){
    if(base === next){ return source; }
    if(typeof Diff === 'undefined' || !Diff.diffArrays){ return next; }
    let s = MdSplitLines(source);
    let b = MdSplitLines(base);
    let n = MdSplitLines(next);
    // 先建立 base -> source 的行映射：序列化结果可能与原文行数/单行拆分不同
    // （表格对齐、末尾空段落、同一行 HTML 开标签与内容等），不能直接按相同下标替换。
    // 只有 source 每一行都唯一映射到某条 base 行时才用映射应用编辑；
    // 遇到无法安全对应的结构（如 setext 标题折叠成一行）直接回退到按内容对齐。
    let map = BuildMdSourceLineMap(b.lines, s.lines);
    if(map){
        let mapped = ApplyMdSourcePatch(s, b, n, map);
        if(mapped != null){ return mapped; }
    }
    return MdPatchByContent(source, next);
}

// 建立 base 行 -> source 行下标的映射（无对应的多余 base 行记为 -1）。
// 每条 source 行必须恰好映射一次，否则返回 null 交由内容对齐兜底，避免丢行/错位。
function BuildMdSourceLineMap(baseLines, sourceLines){
    let parts = Diff.diffArrays(baseLines, sourceLines, { maxEditLength: 4000 });
    if(!parts){ return null; }
    let map = new Array(baseLines.length).fill(-1);
    let bi = 0, si = 0;
    let hunkBase = [], hunkSource = [];
    function FlushHunk(){
        if(!hunkBase.length && !hunkSource.length){ return true; }
        // source 行多于 base 行说明有原文行无法对应到序列化结果，不能安全保留
        if(hunkSource.length > hunkBase.length){ return false; }
        for(let k = 0; k < hunkSource.length; k++){
            map[hunkBase[k]] = hunkSource[k];
        }
        hunkBase = [];
        hunkSource = [];
        return true;
    }
    for(let p = 0; p < parts.length; p++){
        let part = parts[p];
        if(part.removed){
            for(let k = 0; k < part.value.length; k++){ hunkBase.push(bi++); }
        }else if(part.added){
            for(let k = 0; k < part.value.length; k++){ hunkSource.push(si++); }
        }else{
            if(!FlushHunk()){ return null; }
            for(let k = 0; k < part.value.length; k++){
                map[bi] = si;
                bi++;
                si++;
            }
        }
    }
    if(!FlushHunk()){ return null; }
    if(bi !== baseLines.length || si !== sourceLines.length){ return null; }
    let seen = new Array(sourceLines.length).fill(false);
    for(let i = 0; i < map.length; i++){
        let srcIdx = map[i];
        if(srcIdx < 0){ continue; }
        if(seen[srcIdx]){ return null; }
        seen[srcIdx] = true;
    }
    for(let i = 0; i < seen.length; i++){
        if(!seen[i]){ return null; }
    }
    return map;
}

// 用映射把 base -> next 的行级编辑应用到原文：
// 未改动的 base 行输出其对应原文行；新增行直接输出序列化结果；
// 若编辑区域涉及无法对应到原文的非空 base 行（如拆到两行中的后半行），返回 null 兜底。
function ApplyMdSourcePatch(s, b, n, map){
    let parts = Diff.diffArrays(b.lines, n.lines, { maxEditLength: 2000 });
    if(!parts){ return null; }
    let out = [];
    let idx = 0;
    for(let p = 0; p < parts.length; p++){
        let part = parts[p];
        if(part.removed){
            for(let k = 0; k < part.value.length; k++){
                if(map[idx] < 0 && String(b.lines[idx] == null ? '' : b.lines[idx]).trim() !== ''){
                    return null;
                }
                idx++;
            }
        }else if(part.added){
            out.push.apply(out, part.value);
        }else{
            for(let k = 0; k < part.value.length; k++){
                let srcIdx = map[idx];
                if(srcIdx >= 0){ out.push(s.lines[srcIdx]); }
                idx++;
            }
        }
    }
    return MdJoinLines(out, s.eol);
}

// 按内容对齐 source 与 next：相同的行保留原文，变化的行采用序列化结果
function MdPatchByContent(source, next){
    if(typeof Diff === 'undefined' || !Diff.diffArrays){ return next; }
    let s = MdSplitLines(source);
    let n = MdSplitLines(next);
    let parts = Diff.diffArrays(s.lines, n.lines, { maxEditLength: 2000 });
    if(!parts){ return next; }
    let out = [];
    let si = 0;
    for(let i = 0; i < parts.length; i++){
        let part = parts[i];
        if(part.removed){
            si += part.value.length;
        }else if(part.added){
            out.push.apply(out, part.value);
        }else{
            for(let k = 0; k < part.value.length; k++){
                out.push(s.lines[si]);
                si += 1;
            }
        }
    }
    return MdJoinLines(out, n.eol);
}


// 应用文件只读状态：直接切换可编辑性并隐藏工具栏 / 块手柄等编辑浮层。
// 不重建 Crepe：重建会丢失滚动位置，Mermaid/图片异步渲染完成后高度变化还会二次错位。
function ApplyMdReadonlyState(){
    const mdDiv = $("#md-editor");
    if(!mdDiv.length){ return; }
    const ro = GetFileReadonly();
    mdDiv.toggleClass('sn-readonly', ro);
    if(md_editor_state.shown && md_editor_state.crepe){
        try{ md_editor_state.crepe.setReadonly(ro); }catch(e){}
        // Mermaid 的“编辑源码”入口挂在 NodeView 上，只在节点更新时刷新，需要主动同步
        if(window.MilkdownMermaid && typeof MilkdownMermaid.syncEditable === 'function'){
            MilkdownMermaid.syncEditable(mdDiv[0], !ro);
        }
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
    md_editor_state.shown = true;
    // 同步左侧目录显示状态与布局（目录配置 + 用户折叠状态）
    ApplyMdTocUI();
    MdToc.update($("#last-note").val());
    $("#md-mode-btn").addClass('active');
    $("#file-md-mode-btn").addClass('active').attr('title', '切换为文本模式');
    // 设置编辑器高度后重建 Crepe（所见即所得），数据源为 #last-note
    mdDiv.css('height', GetEditorHeight() + 'px');
    // 记录当前文档是否含 YAML frontmatter，取回编辑器内容时据此还原
    md_editor_state.frontmatter = !!MatchMdFrontmatter($("#last-note").val());
    // 重建编辑器时重置序列化基线；source 先取当前文本，待 create 完成后记录最新基线
    md_editor_state.source = $("#last-note").val() || '';
    md_editor_state.serialized = '';
    // 关闭原生拼写检查，避免英文单词下方出现红色波浪线
    mdDiv.attr('spellcheck', 'false');
    // 只读状态下保留工具栏功能但用 CSS 隐藏，切换编辑模式时无需重建即可恢复
    mdDiv.toggleClass('sn-readonly', GetFileReadonly());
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
            // 工具栏始终创建，只读模式下由 ApplyMdReadonlyState 通过 .sn-readonly 隐藏，
            // 避免切换只读/编辑时重建编辑器导致滚动位置跳变
            [MilkdownCrepe.Feature.Toolbar]: true,
            [MilkdownCrepe.Feature.CodeMirror]: true,
            [MilkdownCrepe.Feature.Table]: true,
            [MilkdownCrepe.Feature.Latex]: g_md_config.latex,
        },
    });
    let crepe = md_editor_state.crepe;
    // 安装块级 HTML 扩展（p/div/center/table/img/hr），须在 create() 之前
    if(window.MilkdownHtml){ MilkdownHtml.install(crepe); }
    // 安装 Mermaid 流程图扩展（```mermaid 代码块渲染为图表），须在 create() 之前
    if(window.MilkdownMermaid){ MilkdownMermaid.install(crepe); }
    // 编辑内容变化时同步回 #last-note，驱动 edit-flag 等原有逻辑
    md_editor_state.crepe.on((listener)=>{
        listener.markdownUpdated((_, md)=>{
            // 只读模式下编辑器可能自动格式化内容（如补全末尾换行、规范化原始格式），
            // 此时不写回 #last-note，否则关闭时与磁盘内容比较会出现差异，误报"文档已修改"
            if(GetFileReadonly()){ return; }
            // 还原为源格式的 frontmatter，保证 #last-note 与磁盘内容一致
            if(md_editor_state.frontmatter){ md = MdEditorToFrontmatter(md); }
            // 将本次编辑按行合并回原文，未改动的行保留磁盘原格式
            if(md_editor_state.source == null){
                md_editor_state.source = $("#last-note").val() || '';
            }
            let patched = PatchMdSource(md_editor_state.source, md_editor_state.serialized, md);
            md_editor_state.source = patched;
            md_editor_state.serialized = md;
            // 把 blob 图片链接现实化为持久链接（base64/本地相对路径）
            let out = RealizeBlobLinks(patched);
            $("#last-note").val(out);
            MdToc.update(out);
            TriggerNoteInput();
        });
    });
    md_editor_state.crepe.create().then(()=>{
        // 直接禁用编辑区自身的原生拼写检查（继承自 mdDiv，双重保险）
        const pmEl = mdDiv[0].querySelector('.ProseMirror');
        if(pmEl){ pmEl.setAttribute('spellcheck', 'false'); }
        // 只读模式下禁用md编辑器编辑，并同步工具栏/块手柄/Mermaid 编辑入口
        // （工具栏与块手柄由 .sn-readonly 类隐藏，无需重建编辑器）
        ApplyMdReadonlyState();
        // 记录原始文本与编辑器首次序列化结果：之后只把用户实际编辑的行合并回原文，
        // 避免仅打开 md 模式就因 remark-stringify 规范化而改写文件。
        if(md_editor_state.crepe === crepe){
            md_editor_state.source = $("#last-note").val() || '';
            try{ md_editor_state.serialized = GetMdEditorRawMarkdown(); }catch(e){ md_editor_state.serialized = md_editor_state.source; }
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
    md_editor_state.shown = false;
    $("#md-toc").hide();
    $("#md-toc-resizer").hide();
    $("#md-toc-toggle").hide();
    $("#md-mode-btn").removeClass('active');
    $("#file-md-mode-btn").removeClass('active').attr('title', 'markdown编辑器');
    // 更新last-note为md编辑器的内容（优先使用保留原格式的 source；
    // 只读模式下编辑器内容可能已被自动格式化，不写回，避免误报变更）
    if(update_last_note && md_editor_state.crepe && !GetFileReadonly()){
        try{ $("#last-note").val(RealizeCacheOnString(GetMdEditorMarkdown())); }catch(e){}
        TriggerNoteInput();
    }
    // 释放 Crepe 实例
    if(md_editor_state.crepe){
        try{ md_editor_state.crepe.destroy(); }catch(e){}
        md_editor_state.crepe = null;
    }
    md_editor_state.source = null;
    md_editor_state.serialized = '';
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
