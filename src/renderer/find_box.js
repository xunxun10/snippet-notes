// 本地 md 文件模式的 Ctrl+F 浮动查找框
// 仅查找当前打开的文件：文本模式查找 #last-note 的文本，md 模式查找渲染后的正文。
// 高亮优先使用 CSS Custom Highlight API（不修改 DOM，避免与 ProseMirror 冲突）。
(function(){
    let opened = false;
    let ever_opened = false;   // 仅首次打开时用编辑器选区预填，之后保留上次查找词
    let match_case = false;
    let matches = [];          // 文本模式: {start,end}；md 模式: {range}
    let cur_index = 0;
    let last_query = '';
    let pending = false;       // 输入已变化但尚未触发查找（按 Enter 或点击按钮时才查找）
    let mode = 'text';         // 'text' | 'md'

    let $box = null, $input = null, $count = null, $case = null, $prev = null, $next = null;

    function IsAvailable(){
        return !!file_data.mode;
    }

    function IsMdShown(){
        return !!md_editor_state.shown;
    }

    function GetMdContainer(){
        return document.querySelector('#md-editor .ProseMirror');
    }

    // 跳过 md 编辑器注入的浮层/装饰节点，避免把不可见文字算进查找结果
    function IsIgnoredNode(node){
        let el = node.parentElement;
        while(el && el.id !== 'md-editor'){
            const cls = el.className;
            if(typeof cls === 'string' && (
                cls.indexOf('milkdown-block-handle') >= 0 ||
                cls.indexOf('milkdown-slash-menu') >= 0 ||
                cls.indexOf('milkdown-tooltip') >= 0 ||
                cls.indexOf('milkdown-latex-inline-edit') >= 0 ||
                cls.indexOf('prosemirror-virtual-cursor') >= 0 ||
                cls.indexOf('ProseMirror-widget') >= 0 ||
                cls.indexOf('cm-gutters') >= 0 ||
                cls.indexOf('cm-tooltip') >= 0 ||
                cls.indexOf('cm-panels') >= 0
            )){
                return true;
            }
            el = el.parentElement;
        }
        return false;
    }

    // 把全局字符区间映射为 DOM Range（支持跨越多个内联节点的匹配）
    function MapRange(nodes, start, end){
        let start_node = null, start_off = 0;
        let end_node = null, end_off = 0;
        for(let i = 0; i < nodes.length; i++){
            const it = nodes[i];
            if(it.end <= start){ continue; }
            if(it.start >= end){ break; }
            if(start_node === null && start < it.end){
                start_node = it.node;
                start_off = start - it.start;
            }
            if(end <= it.end && end > it.start){
                end_node = it.node;
                end_off = end - it.start;
                break;
            }
        }
        if(!start_node || !end_node){ return null; }
        const range = document.createRange();
        try{
            range.setStart(start_node, Math.max(0, Math.min(start_off, start_node.nodeValue.length)));
            range.setEnd(end_node, Math.max(0, Math.min(end_off, end_node.nodeValue.length)));
        }catch(e){
            return null;
        }
        return range;
    }

    function CollectMdMatches(query){
        const root = GetMdContainer();
        const result = [];
        if(!root || !query){ return result; }
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
            acceptNode: function(node){
                if(!node.nodeValue){ return NodeFilter.FILTER_REJECT; }
                if(IsIgnoredNode(node)){ return NodeFilter.FILTER_REJECT; }
                return NodeFilter.FILTER_ACCEPT;
            }
        });
        let full = '';
        const nodes = [];
        let n;
        while((n = walker.nextNode())){
            const start = full.length;
            full += n.nodeValue;
            nodes.push({ node: n, start: start, end: full.length });
        }
        const hay = match_case ? full : full.toLowerCase();
        const needle = match_case ? query : query.toLowerCase();
        if(!needle){ return result; }
        let from = 0;
        while(from <= hay.length - needle.length){
            const i = hay.indexOf(needle, from);
            if(i < 0){ break; }
            const range = MapRange(nodes, i, i + needle.length);
            if(range){ result.push({ range: range }); }
            from = i + needle.length;
        }
        return result;
    }

    function CollectTextMatches(query){
        const text = $('#last-note').val() || '';
        const hay = match_case ? text : text.toLowerCase();
        const needle = match_case ? query : query.toLowerCase();
        const result = [];
        if(!needle){ return result; }
        let from = 0;
        while(from <= hay.length - needle.length){
            const i = hay.indexOf(needle, from);
            if(i < 0){ break; }
            result.push({ start: i, end: i + needle.length });
            from = i + needle.length;
        }
        return result;
    }

    // 定位 md 编辑器的滚动容器（#md-editor 设置了 overflow-y:auto）
    function FindScrollContainer(){
        const pm = GetMdContainer();
        if(!pm){ return null; }
        let el = pm;
        while(el && el !== document.body){
            const oy = getComputedStyle(el).overflowY;
            if(oy === 'auto' || oy === 'scroll' || oy === 'overlay'){ return el; }
            el = el.parentElement;
        }
        return pm;
    }

    function ScrollRangeIntoView(range){
        try{
            const rect = range.getBoundingClientRect();
            const sc = FindScrollContainer();
            if(sc){
                const sc_rect = sc.getBoundingClientRect();
                if(rect.top < sc_rect.top || rect.bottom > sc_rect.bottom){
                    sc.scrollTop += rect.top - sc_rect.top - sc.clientHeight * 0.35;
                }
                return;
            }
            const el = range.startContainer.parentElement;
            if(el){ el.scrollIntoView({ block: 'nearest' }); }
        }catch(e){ /* ignore */ }
    }

    function ClearMdHighlights(){
        if(window.CSS && CSS.highlights){
            try{
                CSS.highlights.delete('find-match');
                CSS.highlights.delete('find-active');
            }catch(e){ /* ignore */ }
        }
    }

    function ApplyMdHighlights(ranges, active_range){
        ClearMdHighlights();
        if(window.CSS && CSS.highlights && typeof Highlight !== 'undefined'){
            try{
                // 参数数量过多可能超限，这里限制高亮总数
                const limit = Math.min(ranges.length, 3000);
                CSS.highlights.set('find-match', new Highlight(...ranges.slice(0, limit)));
                if(active_range){ CSS.highlights.set('find-active', new Highlight(active_range)); }
                return;
            }catch(e){ /* 回退到选区 */ }
        }
        // 回退：仅选中当前匹配
        if(active_range){
            try{
                const sel = window.getSelection();
                if(sel){
                    sel.removeAllRanges();
                    sel.addRange(active_range.cloneRange());
                }
            }catch(e){ /* ignore */ }
        }
    }

    // 估算 textarea 中指定字符位置对应的滚动高度：用同宽同字体的隐藏 div 复刻排版
    function ScrollTextareaToPos(pos){
        const ta = $('#last-note')[0];
        if(!ta){ return; }
        const style = window.getComputedStyle(ta);
        const pad_l = parseFloat(style.paddingLeft) || 0;
        const pad_r = parseFloat(style.paddingRight) || 0;
        const width = Math.max(0, ta.clientWidth - pad_l - pad_r);
        if(width <= 0){ return; }
        const mirror = document.createElement('div');
        mirror.style.position = 'absolute';
        mirror.style.visibility = 'hidden';
        mirror.style.top = '-99999px';
        mirror.style.left = '-99999px';
        mirror.style.margin = '0';
        mirror.style.border = '0';
        mirror.style.padding = '0';
        mirror.style.boxSizing = 'content-box';
        mirror.style.whiteSpace = 'pre-wrap';
        mirror.style.wordBreak = 'normal';
        mirror.style.overflowWrap = 'normal';
        mirror.style.width = width + 'px';
        mirror.style.font = style.font;
        mirror.style.fontSize = style.fontSize;
        mirror.style.fontFamily = style.fontFamily;
        mirror.style.lineHeight = style.lineHeight;
        mirror.style.fontWeight = style.fontWeight;
        mirror.textContent = ta.value.slice(0, pos);
        const marker = document.createElement('span');
        marker.textContent = '\u200b';
        mirror.appendChild(marker);
        document.body.appendChild(mirror);
        const line_top = marker.offsetTop;
        document.body.removeChild(mirror);
        ta.scrollTop = Math.max(0, line_top - ta.clientHeight * 0.35);
    }

    function SelectTextareaMatch(m){
        const ta = $('#last-note')[0];
        if(!ta){ return; }
        try{ ta.setSelectionRange(m.start, m.end); }catch(e){ /* ignore */ }
    }

    // 文本模式下 textarea 无法高亮所有匹配，这里额外点亮行号列中的匹配行
    function ClearTextLineHighlight(){
        $('#last-note-gutter .gutter-line.find-line').removeClass('find-line');
    }

    function HighlightTextLine(pos){
        ClearTextLineHighlight();
        const text = $('#last-note').val() || '';
        let line = 0;
        const limit = Math.min(pos, text.length);
        for(let i = 0; i < limit; i++){
            if(text.charCodeAt(i) === 10){ line++; }
        }
        const gutter = document.getElementById('last-note-gutter');
        if(gutter && gutter.children[line]){ gutter.children[line].classList.add('find-line'); }
    }

    function UpdateCount(){
        if(last_query && matches.length){
            $count.text((cur_index + 1) + '/' + matches.length);
        }else{
            $count.text('0/0');
        }
        $input.toggleClass('no-match', !!last_query && matches.length === 0);
    }

    function ApplyActive(jump){
        UpdateCount();
        if(!matches.length){
            ClearMdHighlights();
            ClearTextLineHighlight();
            return;
        }
        cur_index = ((cur_index % matches.length) + matches.length) % matches.length;
        if(mode === 'md'){
            ClearTextLineHighlight();
            const ranges = matches.map(function(m){ return m.range; });
            ApplyMdHighlights(ranges, matches[cur_index].range);
            if(jump){ ScrollRangeIntoView(matches[cur_index].range); }
        }else{
            SelectTextareaMatch(matches[cur_index]);
            HighlightTextLine(matches[cur_index].start);
            if(jump){ ScrollTextareaToPos(matches[cur_index].start); }
        }
    }

    function Refresh(reset){
        if(!opened){ return; }
        pending = false;
        const query = $input.val();
        mode = IsMdShown() ? 'md' : 'text';
        const query_changed = (query !== last_query);
        last_query = query;
        if(reset || query_changed){ cur_index = 0; }
        if(!query){
            matches = [];
            cur_index = 0;
            ClearMdHighlights();
            ClearTextLineHighlight();
            UpdateCount();
            return;
        }
        ClearMdHighlights();
        matches = (mode === 'md') ? CollectMdMatches(query) : CollectTextMatches(query);
        if(cur_index >= matches.length){ cur_index = 0; }
        ApplyActive(true);
    }

    // 输入变化后不立即查找：清除旧匹配并提示，等 Enter 或点击按钮再查找
    function MarkPending(){
        pending = true;
        matches = [];
        cur_index = 0;
        ClearMdHighlights();
        ClearTextLineHighlight();
        const query = $input.val();
        $count.text(query ? '回车搜索' : '0/0');
        $input.removeClass('no-match');
    }

    function Step(delta){
        // 输入后尚未查找：本次操作先执行查找（Enter/点击触发）
        if(pending){
            Refresh(true);
            if(delta > 0 || !matches.length){ return; }
        }
        if(!matches.length){ return; }
        cur_index = (cur_index + delta + matches.length) % matches.length;
        ApplyActive(true);
    }

    function PositionBox(){
        const nav = file_data.mode ? $('#file-nav-tabs') : $('#note-nav-tabs');
        const h = nav.outerHeight() || 33;
        $box.css('top', (h + 8) + 'px');
    }

    function GetSelectedText(){
        let text = '';
        if(IsMdShown()){
            const sel = window.getSelection();
            if(sel && GetMdContainer() && GetMdContainer().contains(sel.anchorNode)){
                text = String(sel);
            }
        }else{
            const ta = $('#last-note')[0];
            if(ta && ta.selectionStart !== ta.selectionEnd){
                text = ta.value.substring(ta.selectionStart, ta.selectionEnd);
            }
        }
        text = text.replace(/\r?\n/g, ' ').trim();
        return (text.length > 0 && text.length <= 200) ? text : '';
    }

    function Init(){
        if($box){ return; }
        $box = $('#find-box');
        $input = $('#find-input');
        $count = $('#find-count');
        $case = $('#find-case');
        $prev = $('#find-prev');
        $next = $('#find-next');

        $input.on('input', function(){ MarkPending(); });
        $input.on('keydown', function(e){
            // 输入法组合中的 Enter 用于确认候选词，不触发查找
            if(e.isComposing || e.keyCode === 229){ return; }
            if(e.keyCode === 13){
                e.preventDefault();
                Step(e.shiftKey ? -1 : 1);
            }else if(e.keyCode === 27){
                e.preventDefault();
                e.stopPropagation();
                Close();
            }
        });

        $case.on('mousedown', function(e){ e.preventDefault(); }).on('click', function(){
            match_case = !match_case;
            $(this).toggleClass('active', match_case);
            Refresh(true);
        });
        $prev.on('mousedown', function(e){ e.preventDefault(); }).on('click', function(){ Step(-1); });
        $next.on('mousedown', function(e){ e.preventDefault(); }).on('click', function(){ Step(1); });
        $('#find-close').on('click', function(){ Close(); });

        // 焦点不在输入框时也支持 Esc 关闭（模态框打开时让模态框优先处理）
        $(document).on('keydown.findbox', function(e){
            if(opened && e.keyCode === 27 && !$(e.target).closest('.modal').length){
                e.preventDefault();
                Close();
            }
        });
    }

    function Open(){
        if(!IsAvailable()){ return false; }
        Init();
        if(!opened){
            opened = true;
            if(!ever_opened){
                const selected = GetSelectedText();
                if(selected){ $input.val(selected); }
                ever_opened = true;
            }
            $box.show();
            PositionBox();
        }
        $input.focus();
        try{ $input[0].select(); }catch(e){ /* ignore */ }
        cur_index = 0;
        Refresh(true);
        return true;
    }

    function Close(){
        if(!opened){ return; }
        opened = false;
        if($box){ $box.hide(); }
        ClearMdHighlights();
        ClearTextLineHighlight();
        last_query = $input ? $input.val() : '';
    }

    function ResumeEditorFocus(){
        if(IsMdShown()){
            const pm = GetMdContainer();
            if(pm && typeof pm.focus === 'function'){ pm.focus(); }
        }else{
            const ta = $('#last-note')[0];
            if(ta && typeof ta.focus === 'function'){ ta.focus(); }
        }
    }

    window.FindBox = {
        open: Open,
        close: function(){
            if(!opened){ return; }
            Close();
            ResumeEditorFocus();
        },
        refresh: function(){ if(opened && !pending){ Init(); Refresh(false); } },
        isOpen: function(){ return opened; }
    };
})();
