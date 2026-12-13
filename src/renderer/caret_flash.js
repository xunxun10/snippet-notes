// 渲染进程：模式切换后的光标位置提示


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
    // 文本光标位于原始 HTML（块级 HTML / 行内 img）内：切到 md 后选中对应原子节点
    if(pos.html){
        const htmlNode = FindMdHtmlNode(view, pos.html);
        if(htmlNode){
            placed = SelectNodeAt(view, htmlNode.pos);
        }
    }
    // 表格内光标：优先按单元格定位，避免整行文字匹配落到别的单元格
    if(!placed && pos.table){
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
            let col = pos.col || 0;
            if(pos.fromText && pos.lineIndex != null){
                // 文本模式的光标可能落在列表项/段落的续行或代码块内，换算成从块首行算起的可见列
                const srcLines = ($("#last-note").val() || "").split("\n");
                const fence = MdFenceFlags(srcLines);
                if(fence[pos.lineIndex]){
                    col = MdCodeColInBlock(srcLines, pos.lineIndex, col, MdFenceStartLine(srcLines, pos.lineIndex));
                }else{
                    col = MdColInBlock(srcLines, pos.lineIndex, col, fence);
                }
            }
            const target = TextPosInBlock(block, col);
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
