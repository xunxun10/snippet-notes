// 渲染进程：md / 文本模式切换时的位置同步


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
