// md 编辑器（Crepe）左侧目录（TOC）：解析 markdown 标题生成大纲，点击跳转
(function(){
    let tocItems = [];
    let tocEntries = [];      // 与 tocItems 平行：{ item, el }
    let tocSignature = null;  // 标题结构签名，正文编辑但标题不变时跳过目录重建
    let headingCache = [];    // [{ el, top, index }]，top 为相对滚动内容顶部的坐标
    let cacheDirty = true;    // 标题位置缓存是否需要重建
    let activeIndex = -1;     // 当前高亮项，避免滚动时反复增删 class
    let scrollRaf = 0;
    let globalBound = false;

    function EscapeHtml(text){
        const map = { '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' };
        return String(text).replace(/[&<>"']/g, c => map[c]);
    }

    // 去除行内 HTML 标签并解码常见实体，得到与 DOM textContent 接近的标题文本
    function HtmlHeadingText(html){
        return String(html || '')
            .replace(/<[^>]*>/g, '')
            .replace(/&nbsp;/g, ' ')
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&quot;/g, '"')
            .replace(/&#39;/g, "'")
            .replace(/&amp;/g, '&')
            .replace(/[*_`~]/g, '')
            .trim();
    }

    // 解析 markdown 标题与 HTML H1 标题（如 README 头部容器里的 <h1>），跳过代码块内的 # 号
    function ParseMdToc(md){
        const items = [];
        let inCode = false;
        const h1Re = /<h1(?:\s[^>]*)?>([\s\S]*?)<\/h1\s*>/gi;
        for(const line of String(md || '').split(/\r?\n/)){
            if(/^\s*```/.test(line)){ inCode = !inCode; continue; }
            if(inCode){ continue; }
            const m = line.match(/^(#{1,6})\s+(.+)$/);
            if(m){
                items.push({
                    level: m[1].length,
                    text: m[2].replace(/[*_`~]/g, '').trim(),
                });
                continue;
            }
            let hm;
            h1Re.lastIndex = 0;
            while((hm = h1Re.exec(line))){
                const text = HtmlHeadingText(hm[1]);
                if(text){ items.push({ level: 1, text: text }); }
            }
        }
        return items;
    }

    // 按标题层级生成自动序号（1、1.1、1.1.1）。
    // 起点规则：若只有一个一级标题（作文档总标题），该 h1 不编号，其余标题从实际出现的最浅层级开始；
    // 没有标题时以实际出现的最浅层级为起点（避免文档无 h1 直接从 h2 开始时出现 “.1”）。
    // 返回与 items 平行的序号数组（不编号的标题为空串）。
    function ComputeNumbers(items){
        const h1Count = items.filter(i => i.level === 1).length;
        const numbered = h1Count === 1 ? items.filter(i => i.level > 1) : items;
        if(!numbered.length){ return items.map(() => ''); }
        const start = Math.min.apply(null, numbered.map(i => i.level));
        const counts = [];
        return items.map(item=>{
            if(item.level < start){ return ''; } // 起始层之上的标题（单 h1 文档的 h1）不编号
            const idx = item.level - start; // 当前层级在计数数组中的索引
            if(counts.length < idx + 1){
                for(let k = counts.length; k <= idx; k++){ counts[k] = 0; } // 跳级标题补齐父级计数，避免出现 “.1”
            }
            // 仅丢弃比当前层更深的计数（保留 0..idx），父级计数保留
            if(counts.length > idx + 1){ counts.length = idx + 1; }
            counts[idx] += 1;
            return counts.join('.');
        });
    }

    // 自动编号判断：若第一个二级标题已手动带编号（如“1.2 xxx”“一、xxx”），则整篇不再自动追加
    // 编号形式：阿拉伯数字或中文数字（一二三…）开头，后跟空格或 . - 、 ． 等分隔符
    function DetectManualNumber(items){
        const probe = items.find(i => i.level === 2) || items[0];
        if(!probe){ return false; }
        return /^\s*(?:\d+(?:[.\-、．]\d+)*|[零一两二三四五六七八九十百千万]+)(?:\s*[.\-、．]\s*|\s+)\S/.test(probe.text);
    }

    function RenderToc(){
        const box = $("#md-toc");
        box.empty();
        tocEntries = [];
        activeIndex = -1;
        if(!tocItems.length){
            box.append('<div class="toc-empty">无目录（未使用标题）</div>');
            cacheDirty = true;
            return;
        }
        const numbers = ComputeNumbers(tocItems);
        const manual = DetectManualNumber(tocItems);
        tocItems.forEach((item, i)=>{
            const pad = 10 + (item.level - 1) * 14;
            const label = manual ? item.text : ((numbers[i] || '') + ' ' + item.text).trim();
            const el = $('<a class="toc-item" href="javascript:void(0)"></a>')
                .css('padding-left', pad + 'px')
                .text(label)
                .attr('title', label) // 标题过长截断时，悬停显示完整标题
                .on('click', function(){ ScrollToTocItem(item); })
                .appendTo(box);
            tocEntries.push({ item, el });
        });
        cacheDirty = true;
        BindFollow();
    }

    // 查找 md 编辑器内容区的滚动容器
    function FindScrollContainer(){
        const pm = document.querySelector('#md-editor .ProseMirror');
        if(!pm){ return null; }
        let el = pm;
        while(el && el !== document.body){
            const oy = getComputedStyle(el).overflowY;
            if(oy === 'auto' || oy === 'scroll' || oy === 'overlay'){ return el; }
            el = el.parentElement;
        }
        return pm;
    }

    // 重建标题位置缓存：只做一次 DOM 测量，滚动时直接查缓存，避免每帧布局抖动。
    // 同名标题按出现顺序与目录项一一对应。
    function RebuildHeadingCache(){
        cacheDirty = false;
        headingCache = [];
        const sc = FindScrollContainer();
        const doc = document.querySelector('#md-editor .ProseMirror');
        if(!sc || !doc || !tocItems.length){ return; }
        const base = sc.getBoundingClientRect().top - sc.scrollTop; // 内容顶部在视口中的位置
        const queues = new Map();
        for(let i = 0; i < tocItems.length; i++){
            const text = tocItems[i].text;
            if(!queues.has(text)){ queues.set(text, []); }
            queues.get(text).push(i);
        }
        for(const h of doc.querySelectorAll('h1,h2,h3,h4,h5,h6')){
            const text = h.textContent.trim();
            const q = queues.get(text);
            if(!q || !q.length){ continue; }
            headingCache.push({
                el: h,
                top: h.getBoundingClientRect().top - base, // 相对内容顶部的纵坐标
                index: q.shift(),
            });
        }
    }

    // 滚动时：高亮判定线（视口顶部下方 40px）上方最近的标题
    function HighlightActive(){
        const box = document.getElementById('md-toc');
        if(!box || box.style.display === 'none' || !tocEntries.length){ return; }
        if(cacheDirty){ RebuildHeadingCache(); }
        const sc = FindScrollContainer();
        if(!sc || !headingCache.length){ return; }
        const y = sc.scrollTop + 40;
        // 标题按文档顺序排列，二分查找最后一个 top <= y 的标题
        let lo = 0, hi = headingCache.length - 1, pos = -1;
        while(lo <= hi){
            const mid = (lo + hi) >> 1;
            if(headingCache[mid].top <= y){ pos = mid; lo = mid + 1; }
            else{ hi = mid - 1; }
        }
        SetActive(pos >= 0 ? headingCache[pos].index : -1);
    }

    // 点击 / 光标移动时：高亮光标所在章节（光标之前最近的标题，含光标在标题内）
    function HighlightByCaret(){
        const box = document.getElementById('md-toc');
        if(!box || box.style.display === 'none' || !tocEntries.length){ return; }
        const doc = document.querySelector('#md-editor .ProseMirror');
        if(!doc){ return; }
        if(cacheDirty){ RebuildHeadingCache(); }
        const sel = window.getSelection();
        if(!sel || !sel.anchorNode || !doc.contains(sel.anchorNode)){ return; }
        const F = Node.DOCUMENT_POSITION_FOLLOWING, C = Node.DOCUMENT_POSITION_CONTAINED_BY;
        let idx = -1;
        for(const h of headingCache){
            const pos = h.el.compareDocumentPosition(sel.anchorNode);
            if(pos & (F | C)){ idx = h.index; }
        }
        SetActive(idx);
    }

    function SetActive(idx){
        if(idx === activeIndex){ return; }
        if(activeIndex >= 0 && tocEntries[activeIndex]){
            tocEntries[activeIndex].el.removeClass('active');
        }
        activeIndex = idx;
        if(idx >= 0 && tocEntries[idx]){
            tocEntries[idx].el.addClass('active');
        }
        EnsureTocVisible(idx);
    }

    // 高亮项若在目录可视区外（被滚动条遮挡），滚动目录使其可见（即时滚动）
    function EnsureTocVisible(idx){
        if(idx < 0){ return; }
        const box = document.getElementById('md-toc');
        const el = tocEntries[idx] && tocEntries[idx].el[0];
        if(!box || !el){ return; }
        const top = el.offsetTop, bottom = top + el.offsetHeight;
        if(top < box.scrollTop){ box.scrollTop = top; }
        else if(bottom > box.scrollTop + box.clientHeight){ box.scrollTop = bottom - box.clientHeight; }
    }

    function ScheduleHighlight(){
        if(scrollRaf){ return; }
        scrollRaf = requestAnimationFrame(function(){
            scrollRaf = 0;
            HighlightActive();
        });
    }

    // 跟随监听：滚动按视口位置刷新；点击/键盘移动按光标章节刷新。仅绑定一次，文档切换复用同一容器
    function BindFollow(){
        const sc = FindScrollContainer();
        if(!sc){ return; }
        if(!sc._followBound){
            sc._followBound = true;
            sc.addEventListener('scroll', ScheduleHighlight, { passive: true });
            sc.addEventListener('click', HighlightByCaret);
            sc.addEventListener('mouseup', HighlightByCaret);
            sc.addEventListener('keyup', HighlightByCaret);
        }
        if(!globalBound){
            globalBound = true;
            // 窗口尺寸变化会改变标题位置
            window.addEventListener('resize', function(){
                cacheDirty = true;
                ScheduleHighlight();
            });
            // 图片加载会改变文档高度，使缓存位置失效
            document.addEventListener('load', function(e){
                const t = e.target;
                const root = document.getElementById('md-editor');
                if(t && t.tagName === 'IMG' && root && root.contains(t)){
                    cacheDirty = true;
                    ScheduleHighlight();
                }
            }, true);
        }
        cacheDirty = true;
        ScheduleHighlight();
    }

    // 同一文本标题可能出现多次，取其在 markdown 中的出现次序，避免跳错
    function ScrollToTocItem(item){
        const occur = tocItems.filter(x => x.text === item.text).indexOf(item);
        const index = tocItems.indexOf(item); // 全局索引，用于目录高亮
        const doc = document.querySelector('#md-editor .milkdown .ProseMirror');
        if(!doc){ return; }
        let count = 0, el = null;
        for(const e of doc.querySelectorAll('h1,h2,h3,h4,h5,h6')){
            if(e.textContent.trim() === item.text){
                if(count === occur){ el = e; break; }
                count++;
            }
        }
        if(el){ el.scrollIntoView({ behavior:'auto', block:'start' }); }
        SetActive(index); // 点击目录后同步高亮
    }

    window.MdToc = {
        update(md){
            const items = ParseMdToc(md);
            // 正文变化可能改变标题位置，先标记缓存失效
            cacheDirty = true;
            const signature = items.map(i => i.level + '\u0001' + i.text).join('\u0002');
            if(signature === tocSignature){ return; }
            tocSignature = signature;
            tocItems = items;
            RenderToc();
        },
        show(){ $("#md-toc").show(); },
        hide(){ $("#md-toc").hide(); },
        // 字体/字号变化后重新计算标题位置缓存和高亮
        refreshLayout(){
            cacheDirty = true;
            if(typeof requestAnimationFrame === 'function'){
                requestAnimationFrame(function(){ HighlightActive(); });
            }else{
                HighlightActive();
            }
        },
        // 编辑器创建完成后调用：update 执行时 ProseMirror 尚未挂载，跟随监听可能未绑定
        bind(){ BindFollow(); },
    };
})();
