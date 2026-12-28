// 渲染进程：md / 文本模式切换时的位置同步


// ================= md/文本模式切换时的位置互相同步 =================
// 归一化锚点文本：去除空白与常见md语法字符，使源码行与渲染块文本可互相对应匹配
function MdPosNormalize(s){
    return String(s || "").replace(/[\s#*_`~>$|\[\]()!+-]/g, "");
}
// 行首块级标记（缩进 + 可叠加的引用/标题/列表标记，任务列表含复选框）占用的长度。
// 缩进只在后面紧跟块级标记时计入（嵌套列表）；普通行/代码行的缩进由续行换算单独处理
function MdBlockPrefixLen(line){
    const m = /^\s*(?:(?:#{1,6}\s+)|(?:>\s*)|(?:[-*+]\s+(?:\[[ xX]\]\s*)?)|(?:\d+[.)]\s+))+/.exec(String(line || ""));
    return m ? m[0].length : 0;
}
// 行首是否有块级标记（用于判断下一行是否另起一个 md 块；只有缩进的续行不算）
function MdBlockMarkerLen(line){
    const m = /^\s*(?:(?:#{1,6}\s+)|(?:>\s*)|(?:[-*+]\s+(?:\[[ xX]\]\s*)?)|(?:\d+[.)]\s+))+/.exec(String(line || ""));
    return m ? m[0].length : 0;
}
// 行首缩进长度（列表项/段落的续行缩进不算正文）
function MdIndentLen(line){
    const m = /^\s*/.exec(String(line || ""));
    return m ? m[0].length : 0;
}
// 是否为 fenced code 的围栏行
function MdIsFenceLine(line){
    return /^\s*(?:`{3,}|~{3,})/.test(String(line || ""));
}
// 标记每行是否处于 fenced code 块内（围栏行本身也算）：代码缩进属于正文，不能按续行剥离
function MdFenceFlags(lines){
    const flags = [];
    let inFence = false, mark = "";
    for(const line of lines){
        const m = /^\s*(`{3,}|~{3,})/.exec(String(line || ""));
        if(inFence){
            flags.push(true);
            if(m && m[1][0] === mark){ inFence = false; }
        }else if(m){
            flags.push(true);
            inFence = true;
            mark = m[1][0];
        }else{
            flags.push(false);
        }
    }
    return flags;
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
// 可见字符位置对应的正文下标（body 已去掉行首块级标记）
function MdRawColInBody(body, visibleCol){
    if(visibleCol <= 0){ return 0; }
    body = String(body || "");
    for(let i = 1; i <= body.length; i++){
        if(MdStripInlineBody(body.substring(0, i)).length >= visibleCol){ return i; }
    }
    return body.length;
}
// 可见字符位置对应的源码行内下标（用于把渲染块内的光标位置换算回源码）
function MdRawCol(line, visibleCol){
    line = String(line || "");
    const pre = MdBlockPrefixLen(line);
    return pre + MdRawColInBody(line.substring(pre), visibleCol);
}
// 某行是否另起一个 md 块（标题/引用/列表项/表格/代码围栏/分隔线/空行）
function MdStartsNewBlock(line){
    const s = String(line || "");
    if(!s.trim()){ return true; }
    if(MdIsFenceLine(s)){ return true; }
    if(/^\s*\|/.test(s)){ return true; }
    if(/^\s*(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/.test(s)){ return true; }
    return MdBlockMarkerLen(s) > 0;
}
// 向上找到某行所属 md 块的起始行（软换行的续行与块首行返回同一行）
function MdBlockStartLine(lines, i){
    let si = Math.max(0, Math.min(i, lines.length - 1));
    while(si > 0 && !MdStartsNewBlock(lines[si]) && String(lines[si - 1] || "").trim()){
        si--;
        if(MdStartsNewBlock(lines[si])){ break; }
    }
    return si;
}
// 块内可见列 -> 源码下标：块首行去掉块级标记，续行去掉缩进，行间软换行计 1 个可见字符
// （与 md 编辑器里 textBetween 把软换行当作 "\n" 后计入列号一致）
// fence：MdFenceFlags 结果；代码块内沿用按行换算，避免把代码缩进当作续行缩进剥掉
function MdBlockRawIndex(lines, starts, blockStart, visibleCol, fence){
    if(blockStart < 0 || blockStart >= lines.length){ return -1; }
    if(fence && fence[blockStart]){ return -1; }
    let remain = Math.max(0, visibleCol | 0);
    let i = blockStart;
    while(i < lines.length){
        // 块首行去掉块级标记；无标记时缩进也不属于正文（列表项内的缩进段落等）
        const pre = (i === blockStart) ? (MdBlockPrefixLen(lines[i]) || MdIndentLen(lines[i])) : MdIndentLen(lines[i]);
        const body = String(lines[i] || "").substring(pre);
        const visLen = MdStripInlineBody(body).length;
        if(remain <= visLen){
            return starts[i] + pre + MdRawColInBody(body, remain);
        }
        remain -= visLen;
        const next = lines[i + 1];
        if(next == null || !String(next).trim() || MdStartsNewBlock(next)){ return -1; }
        remain -= 1;    // 软换行
        i++;
    }
    return -1;
}
// 源码行内可见列 -> 所属块内的可见列（把前面各续行的正文长度与软换行累计进来）
// fence：MdFenceFlags 结果；代码块内保持按行换算
function MdColInBlock(lines, lineIndex, visibleCol, fence){
    const col = Math.max(0, visibleCol || 0);
    if(lineIndex == null || lineIndex < 0 || lineIndex >= lines.length){ return col; }
    const si = MdBlockStartLine(lines, lineIndex);
    if(fence && (fence[lineIndex] || fence[si])){ return col; }
    let base = 0;
    for(let i = si; i < lineIndex; i++){
        const pre = (i === si) ? (MdBlockPrefixLen(lines[i]) || MdIndentLen(lines[i])) : MdIndentLen(lines[i]);
        base += MdStripInlineBody(String(lines[i] || "").substring(pre)).length + 1;
    }
    if(MdBlockPrefixLen(lines[lineIndex]) === 0){
        // 无块标记的行，缩进已被计入 MdVisibleCol 的可见列，块内列不需要它
        base -= MdIndentLen(lines[lineIndex]);
    }
    return base + col;
}
// 代码块内某行对应的围栏（开围栏）行号；调用方已确认该行在代码块内
function MdFenceStartLine(lines, lineIndex){
    for(let i = Math.min(lineIndex, lines.length - 1); i >= 0; i--){
        if(MdIsFenceLine(lines[i])){ return i; }
    }
    return -1;
}
// 代码块内可见列（相对围栏后首行）-> 源码下标：代码缩进与 * _ 等都属于正文，逐行按原始长度累计
function MdCodeRawIndex(lines, starts, openFenceLine, visibleCol){
    if(openFenceLine < 0){ return -1; }
    let remain = Math.max(0, visibleCol | 0);
    for(let i = openFenceLine + 1; i < lines.length; i++){
        if(MdIsFenceLine(lines[i])){ break; }
        const len = String(lines[i] || "").length;
        if(remain <= len){ return starts[i] + remain; }
        remain -= len;
        remain -= 1;    // 换行
    }
    return -1;
}
// 代码块内源码行内列 -> 相对围栏后首行的可见列
function MdCodeColInBlock(lines, lineIndex, visibleCol, openFenceLine){
    const col = Math.max(0, visibleCol || 0);
    if(openFenceLine < 0){ return col; }
    let base = 0;
    for(let i = openFenceLine + 1; i < lineIndex; i++){
        base += String(lines[i] || "").length + 1;
    }
    return base + col;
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
// 在源码中查找与锚点文字对应的行；优先在预估行附近查找，降低重复段落误匹配。
// 锚点可能包含整段文字（跨多个源码行），因此逐级缩短前缀重试，保证能落到块首行
function FindSourceLine(val, anchor, estChar, estLine){
    const key = MdPosNormalize(MdStripInline(anchor));
    if(key.length < 2){ return null; }
    const lines = String(val || "").split("\n");
    const starts = [];
    let offset = 0;
    for(const line of lines){
        starts.push(offset);
        offset += line.length + 1;
    }
    let center = estLine;
    if(center == null && estChar != null){
        center = String(val || "").substring(0, Math.min(estChar, String(val || "").length)).split("\n").length - 1;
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
    const probes = [];
    for(const len of [12, 8, 5, 3]){
        if(len > key.length){ continue; }
        const probe = key.substring(0, len);
        if(probes.indexOf(probe) < 0){ probes.push(probe); }
    }
    if(!probes.length){ probes.push(key.substring(0, 2)); }
    // 先统一归一化一次，避免多个候选前缀重复处理整篇文档
    const normLines = lines.map(function(line){ return MdPosNormalize(MdStripInline(line)); });
    for(const probe of probes){
        for(const i of order){
            if(normLines[i].indexOf(probe) >= 0){
                return { index: i, start: starts[i], line: lines[i], lines: lines, starts: starts };
            }
        }
    }
    return null;
}

// ================= 原始 HTML 节点（块级 HTML / 行内 <img>）位置 =================
// 与 lib/milkdown/milkdown-html.js 的块级标签保持一致（允许引用块前缀）
const MD_HTML_TYPE6_RE = /^\s*(?:>\s*)*<(p|div|center|details|summary|table|hr|h[1-6]|section|article|aside|header|footer|main|nav|figure|figcaption|fieldset)(?=[\s/>]|$)/i;
const MD_HTML_IMG_START_RE = /^\s*(?:>\s*)*<img(?=[\s/>]|$)/i;
const MD_HTML_IMG_RE = /<img\b[^>]*>/gi;
// 判断源码行是否为空行（引用块内的空行为只剩 > 的行）
function MdHtmlBlankLine(line){
    return !String(line == null ? '' : line).replace(/^\s*(?:>\s*)+/, '').trim();
}
// 向上/向下找到 HTML 块或普通段落所在的连续非空行区域
function MdHtmlRegionStart(lines, lineIndex){
    let start = lineIndex;
    while(start > 0 && !MdHtmlBlankLine(lines[start - 1])){ start--; }
    return start;
}
function MdHtmlRegionEnd(lines, start){
    let end = start;
    while(end + 1 < lines.length && !MdHtmlBlankLine(lines[end + 1])){ end++; }
    return end;
}
// 取原始 HTML 片段的首行，用于在源码中定位
function MdHtmlFirstLine(value){
    return String(value == null ? '' : value).split("\n")[0].trim();
}
// 在源码中查找原始 HTML 片段所在行与行内起始列；优先取离预估行最近的一处
function FindHtmlSourceSpan(val, raw, estLine){
    const first = MdHtmlFirstLine(raw);
    if(first.length < 2){ return null; }
    const lines = String(val == null ? '' : val).split("\n");
    let best = null, bestDist = Infinity;
    for(let i = 0; i < lines.length; i++){
        const col = lines[i].indexOf(first);
        if(col < 0){ continue; }
        const dist = (estLine == null) ? i : Math.abs(i - estLine);
        if(dist < bestDist){
            bestDist = dist;
            best = { lineIndex: i, rawCol: col, line: lines[i] };
        }
    }
    return best;
}
// 当前选区是否正好选中了原始 HTML 原子节点
function MdSelectedHtmlAtom(sel){
    if(!sel || !sel.node){ return null; }
    const name = sel.node.type.name;
    return (name === "html_block" || name === "html_img") ? sel.node : null;
}
// 按文档位置估算源码行号（不依赖滚动比例，适合整篇内容一屏显示的情况）
function MdDocEstLine(view, docPos, srcVal){
    const lines = String(srcVal || "").split("\n");
    const size = (view && view.state && view.state.doc) ? view.state.doc.content.size : 0;
    if(size <= 0 || lines.length <= 1){ return 0; }
    const ratio = Math.max(0, Math.min(1, docPos / size));
    return Math.round(ratio * (lines.length - 1));
}
// 文本模式光标所在行对应的原始 HTML：块级 HTML 整块，或行内的 <img> 标签
// 返回 { kind, raw, lineIndex, rawCol, totalLines }，找不到时返回 null
function FindTextHtmlTarget(val, idx, lineIndex){
    const lines = String(val == null ? '' : val).split("\n");
    const line = lines[lineIndex];
    if(line == null){ return null; }
    let lineStart = 0;
    for(let i = 0; i < lineIndex; i++){ lineStart += lines[i].length + 1; }
    const rawCol = Math.max(0, idx - lineStart);
    // 判断当前行属于块级 HTML 还是普通段落：type6 标签可直接打断段落，img 独占一行才算块
    let blockStart = -1;
    if(MD_HTML_TYPE6_RE.test(line)){
        blockStart = lineIndex;
    }else{
        const start = MdHtmlRegionStart(lines, lineIndex);
        const startLine = lines[start] || "";
        if(MD_HTML_TYPE6_RE.test(startLine)){
            blockStart = start;
        }else if(MD_HTML_IMG_START_RE.test(startLine)){
            const m = /<img\b[^>]*>/i.exec(startLine);
            const rest = m ? startLine.slice(m.index + m[0].length) : "";
            // 图片行后面还有文字时，多半是段落内的行内图片
            if(m && !rest.trim()){ blockStart = start; }
        }
    }
    if(blockStart >= 0){
        const end = MdHtmlRegionEnd(lines, blockStart);
        return {
            kind: "html_block",
            raw: lines.slice(blockStart, end + 1).join("\n"),
            lineIndex: blockStart,
            totalLines: lines.length,
        };
    }
    // 行内 <img>：光标落在标签内部或紧邻标签时，切回 md 后选中该图片原子节点
    if(/<img\b/i.test(line)){
        MD_HTML_IMG_RE.lastIndex = 0;
        let m, best = null, bestDist = Infinity;
        while((m = MD_HTML_IMG_RE.exec(line))){
            const a = m.index, b = a + m[0].length;
            const dist = rawCol < a ? (a - rawCol) : (rawCol > b ? (rawCol - b) : 0);
            if(dist < bestDist){
                bestDist = dist;
                best = { kind: "html_img", raw: m[0], lineIndex: lineIndex, rawCol: a, totalLines: lines.length };
            }
        }
        if(best && bestDist <= 2){ return best; }
    }
    return null;
}
// 在 md 文档中查找与文本光标处 HTML 片段对应的原子节点
function FindMdHtmlNode(view, info){
    if(!view || !info || !info.raw){ return null; }
    const wantName = info.kind === "html_img" ? "html_img" : "html_block";
    const want = MdPosNormalize(info.raw);
    if(want.length < 2){ return null; }
    const size = view.state.doc.content.size;
    const totalLines = Math.max(1, info.totalLines || 1);
    const wantRatio = Math.max(0, Math.min(1, (info.lineIndex || 0) / Math.max(1, totalLines - 1)));
    let best = null, bestDist = Infinity;
    view.state.doc.descendants(function(node, nodePos){
        if(node.type.name !== wantName){ return; }
        const raw = String((node.attrs && node.attrs.value) || "");
        const norm = MdPosNormalize(raw);
        if(norm !== want && norm.indexOf(want) < 0 && want.indexOf(norm) < 0){ return; }
        // 同一片段可能出现多次：按源码行比例选择位置最接近的节点
        const ratio = size > 0 ? nodePos / size : 0;
        const dist = Math.abs(ratio - wantRatio);
        if(dist < bestDist){
            bestDist = dist;
            best = { node: node, pos: nodePos };
        }
    });
    return best;
}

// 选中 md 文档中指定位置的原子节点（优先使用 Milkdown 暴露的 NodeSelection）
function SelectNodeAt(view, nodePos){
    if(!view || !view.state){ return false; }
    const ext = (typeof globalThis !== "undefined") ? globalThis.MilkdownExt : null;
    const NodeSel = ext && ext.NodeSelection;
    try{
        const tr = NodeSel
            ? view.state.tr.setSelection(NodeSel.create(view.state.doc, nodePos))
            : view.state.tr.setSelection(view.state.selection.constructor.near(view.state.doc.resolve(nodePos)));
        view.dispatch(tr.scrollIntoView());
        view.focus();
        return true;
    }catch(e){
        return false;
    }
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
        const lineIndex = val.substring(0, lineStart).split("\n").length - 1;
        const inCode = !!MdFenceFlags(val.split("\n"))[lineIndex];
        // 代码块内的缩进与 * _ 等都是正文，按原始列取；普通行按可见文字列取
        pos.anchor = (inCode ? line.trim() : MdStripInline(line).trim()).substring(0, 60);
        pos.col = idx >= 0 ? (inCode ? idx - lineStart : MdVisibleCol(line, idx - lineStart)) : 0;
        pos.lineIndex = lineIndex;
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
        // 光标在原始 HTML（块级 HTML / 行内 img）所在行：记录片段，切到 md 时选中对应节点
        if(!inCode){
            pos.html = FindTextHtmlTarget(val, idx >= 0 ? idx : anchorIdx, pos.lineIndex);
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
                    // 保留原始字符数（不折叠连续空格/制表符），否则代码块与多空格正文的列会偏小
                    pos.col = view.state.doc.textBetween(start, target, "\n", "\n").length;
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
    // 选中原始 HTML 原子节点时没有文本块锚点，按源码中的 HTML 片段定位
    const htmlAtom = MdSelectedHtmlAtom(sel);
    if(htmlAtom && val){
        const raw = String((htmlAtom.attrs && htmlAtom.attrs.value) || "");
        const span = FindHtmlSourceSpan(val, raw, MdDocEstLine(view, target, val));
        if(span){
            pos.anchor = MdStripInline(span.line).trim().substring(0, 60);
            pos.col = 0;
            pos.lineIndex = span.lineIndex;
            pos.html = {
                kind: htmlAtom.type.name,
                raw: raw,
                rawCol: span.rawCol,
                first: MdHtmlFirstLine(raw),
                lineIndex: span.lineIndex,
            };
        }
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
    // 原始 HTML 节点：直接定位到源码中该 HTML 片段的起始位置
    if(pos.html){
        const found = FindSourceLine(val, pos.html.first || pos.anchor, est, pos.html.lineIndex);
        if(found){
            const col = (pos.html.first && found.line.indexOf(pos.html.first) >= 0)
                ? found.line.indexOf(pos.html.first)
                : Math.max(0, pos.html.rawCol | 0);
            target = { idx: Math.min(val.length, found.start + col) };
        }
    }
    // 表格内光标：按源码表格的行/单元格结构定位，避免整行文字匹配把光标放到别的单元格
    if(!target && pos.table){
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
            // 列表项/段落可能软换行成多行源码：先按整块（含续行）换算，失败再退回单行换算
            const fence = MdFenceFlags(found.lines);
            let raw = -1;
            if(fence[found.index]){
                // 代码块：代码缩进属于正文，按围栏后首行起逐行累计
                raw = MdCodeRawIndex(found.lines, found.starts, MdFenceStartLine(found.lines, found.index), pos.col || 0);
            }else{
                const blockStart = MdBlockStartLine(found.lines, found.index);
                raw = MdBlockRawIndex(found.lines, found.starts, blockStart, pos.col || 0, fence);
            }
            if(raw >= 0){
                target = { idx: Math.min(val.length, raw) };
            }else{
                const rawCol = MdRawCol(found.line, pos.col || 0);
                target = { idx: Math.min(val.length, found.start + rawCol) };
            }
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
