// 渲染进程：Milkdown HTML 扩展
// 依赖 lib/milkdown/milkdown.min.js 末尾补丁暴露的 globalThis.MilkdownExt
// 支持常见块级 HTML（p/div/center/details/summary/table/img/hr/标题等）、
// 跨空行包裹的块级容器（div/center/details 等）以及常见行内 HTML（kbd/u/sub/sup/a 等）。
// 说明：Milkdown 自带 remarkHTMLTransformer 会把块级 HTML 包成 paragraph(html)，
// 因此分类插件同时识别「根级 html」和「仅含一个 html 的 paragraph」。
(function(){
    'use strict';

    const ext = (typeof globalThis !== 'undefined') ? globalThis.MilkdownExt : null;
    if(!ext || !ext.$node || !ext.$remark || !ext.DOMPurify){
        console.warn('[sn-html] MilkdownExt 不可用，HTML 渲染未启用');
        globalThis.MilkdownHtml = { install: function(crepe){ return crepe; } };
        return;
    }

    const $node = ext.$node;
    const $remark = ext.$remark;
    const DOMPurify = ext.DOMPurify;
    // Crepe 块拖动把手（block 插件）的配置名，用于让 HTML 块不显示拖动把手
    const BLOCK_CONFIG = 'blockConfig';

    // ===== 白名单 =====
    // 顶层块级标签：只有这些标签在块级位置才会触发“渲染为 DOM”
    const BLOCK_START_RE = /^\s*<(p|div|center|details|summary|table|hr|img|h[1-6]|section|article|aside|header|footer|main|nav|figure|figcaption|fieldset)(?=[\s/>]|$)/i;

    // 可跨空行包裹后续块级内容的容器标签
    const CONTAINER_TAGS = {
        div: 1, center: 1, details: 1, section: 1, article: 1, aside: 1,
        header: 1, footer: 1, main: 1, nav: 1, figure: 1, fieldset: 1
    };

    // 行内渲染支持的标签（<img> 单独由 html_img 节点处理，<br> 作为自闭合标签处理）
    const INLINE_HTML_TAGS = {
        a: 1, abbr: 1, b: 1, br: 1, cite: 1, code: 1, del: 1, em: 1,
        i: 1, ins: 1, kbd: 1, mark: 1, q: 1, rp: 1, rt: 1, ruby: 1,
        s: 1, small: 1, span: 1, strong: 1, sub: 1, sup: 1, time: 1, u: 1
    };

    // sanitize 允许的标签：顶层只有 BLOCK_START_RE 命中的标签会触发块渲染，
    // 这里列出的其他标签仅允许出现在块级 HTML 内部（嵌套内容）。
    const ALLOWED_TAGS = [
        'p', 'div', 'center', 'details', 'summary', 'blockquote',
        'section', 'article', 'aside', 'header', 'footer', 'main', 'nav', 'fieldset',
        'table', 'caption', 'colgroup', 'col', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td',
        'hr', 'img', 'a', 'br', 'abbr',
        'strong', 'b', 'em', 'i', 'u', 's', 'del', 'ins',
        'code', 'kbd', 'mark', 'small', 'sub', 'sup', 'span',
        'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
        'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'pre',
        'figure', 'figcaption', 'time', 'cite', 'q', 'ruby', 'rt', 'rp'
    ];

    const ALLOWED_ATTR = [
        'align', 'title', 'style',
        'src', 'alt', 'width', 'height',
        'href', 'colspan', 'rowspan', 'scope', 'headers',
        'border', 'cellpadding', 'cellspacing', 'valign', 'bgcolor',
        'start', 'reversed', 'type', 'datetime', 'cite', 'lang', 'dir', 'open'
    ];

    const SAFE_STYLE_PROPS = {
        'text-align': 1, 'color': 1, 'background-color': 1,
        'font-size': 1, 'font-weight': 1, 'font-style': 1,
        'margin': 1, 'margin-top': 1, 'margin-right': 1, 'margin-bottom': 1, 'margin-left': 1,
        'padding': 1, 'padding-top': 1, 'padding-right': 1, 'padding-bottom': 1, 'padding-left': 1,
        'border': 1, 'border-top': 1, 'border-right': 1, 'border-bottom': 1, 'border-left': 1,
        'border-color': 1, 'border-style': 1, 'border-width': 1,
        'border-collapse': 1, 'border-spacing': 1,
        'width': 1, 'height': 1, 'max-width': 1, 'max-height': 1, 'min-width': 1, 'min-height': 1,
        'vertical-align': 1, 'line-height': 1, 'white-space': 1, 'word-break': 1, 'word-wrap': 1,
        'table-layout': 1, 'caption-side': 1
    };

    // ===== URL / style 校验 =====
    function IsSafeHref(value){
        const s = String(value == null ? '' : value).trim();
        if(!s){ return false; }
        if(/^(https?:|mailto:|tel:)/i.test(s)){ return true; }
        if(/^[a-z][a-z0-9+.-]*:/i.test(s)){ return false; }
        return true; // 相对路径、#、/ 开头
    }

    function IsSafeSrc(value){
        const s = String(value == null ? '' : value).trim();
        if(!s){ return false; }
        if(/^(https?:|file:|blob:)/i.test(s)){ return true; }
        if(/^data:image\//i.test(s)){ return true; }
        if(/^[a-z][a-z0-9+.-]*:/i.test(s)){ return false; }
        return true; // 相对路径
    }

    function IsNumericAttr(value){
        return /^\d+(?:\.\d+)?%?$/.test(String(value == null ? '' : value).trim());
    }

    function SanitizeStyle(value){
        const input = String(value == null ? '' : value);
        if(!input){ return ''; }
        const out = [];
        input.split(';').forEach(function(decl){
            const idx = decl.indexOf(':');
            if(idx < 0){ return; }
            const prop = decl.slice(0, idx).trim().toLowerCase();
            let val = decl.slice(idx + 1).trim();
            if(!prop || !SAFE_STYLE_PROPS[prop]){ return; }
            // 去掉注释后再检查危险函数，避免 u/**/rl(...) 绕过
            const probe = val.replace(/\/\*[\s\S]*?\*\//g, '');
            if(/url\s*\(|expression\s*\(|javascript:|vbscript:|@import|behavior\s*:/i.test(probe)){ return; }
            out.push(prop + ':' + val);
        });
        return out.join(';');
    }

    // 不在 DOMPurify 上挂全局 hook（bundle 内的其他功能也共用该实例），
    // 而是在 sanitize 结果上再按白名单收紧一次，避免影响 Milkdown 自身逻辑。
    const PURIFY_CONFIG = {
        ALLOWED_TAGS: ALLOWED_TAGS,
        ALLOWED_ATTR: ALLOWED_ATTR,
        ALLOW_DATA_ATTR: false,
        ALLOW_ARIA_ATTR: false,
        RETURN_DOM_FRAGMENT: true
    };

    const NUMERIC_ATTRS = ['width', 'height', 'colspan', 'rowspan', 'border', 'cellpadding', 'cellspacing'];

    function CleanElement(el){
        if(!el || el.nodeType !== 1){ return; }
        if(el.hasAttribute('style')){
            const cleaned = SanitizeStyle(el.getAttribute('style'));
            if(cleaned){ el.setAttribute('style', cleaned); }else{ el.removeAttribute('style'); }
        }
        if(el.hasAttribute('src') && !IsSafeSrc(el.getAttribute('src'))){
            el.removeAttribute('src');
        }
        if(el.hasAttribute('href') && !IsSafeHref(el.getAttribute('href'))){
            el.removeAttribute('href');
        }
        NUMERIC_ATTRS.forEach(function(name){
            if(el.hasAttribute(name) && !IsNumericAttr(el.getAttribute(name))){
                el.removeAttribute(name);
            }
        });
    }

    function SanitizeHtml(raw){
        try{
            const frag = DOMPurify.sanitize(String(raw == null ? '' : raw), PURIFY_CONFIG);
            if(!frag){ return null; }
            if(frag.querySelectorAll){ frag.querySelectorAll('*').forEach(CleanElement); }
            return frag;
        }catch(e){
            return null;
        }
    }

    // ===== DOM 构建 =====
    // 渲染进来的 HTML 只读展示，禁止浏览器原生拖拽（链接、图片、选中文字等）
    // 以免误拖动改变内容或把内容拖到别处。
    function DisableNativeDrag(el){
        if(!el || el.nodeType !== 1){ return; }
        el.setAttribute('draggable', 'false');
        if(el.querySelectorAll){
            el.querySelectorAll('*').forEach(function(child){
                child.setAttribute('draggable', 'false');
            });
        }
        el.addEventListener('dragstart', function(e){
            e.preventDefault();
            e.stopPropagation();
        }, true);
        return el;
    }

    function CreateHtmlBlockDom(raw){
        const value = String(raw == null ? '' : raw);
        // 单独的 <summary> 必须直接作为 <details> 的子元素，才能触发原生折叠/展开
        if(/^\s*<summary(?=[\s/>]|$)/i.test(value)){
            const frag = SanitizeHtml(value);
            if(frag && frag.childNodes.length === 1 && frag.firstChild && frag.firstChild.tagName === 'SUMMARY'){
                const el = frag.firstChild;
                el.classList.add('sn-html-summary');
                el.setAttribute('data-type', 'sn-html-block');
                el.setAttribute('data-raw', value);
                el.setAttribute('contenteditable', 'false');
                el.addEventListener('click', function(e){
                    const a = e.target && e.target.closest ? e.target.closest('a') : null;
                    if(a){ e.preventDefault(); }
                });
                DisableNativeDrag(el);
                return el;
            }
        }
        const wrap = document.createElement('div');
        wrap.className = 'sn-html-block';
        wrap.setAttribute('data-type', 'sn-html-block');
        wrap.setAttribute('data-raw', value);
        wrap.setAttribute('contenteditable', 'false');

        const frag = SanitizeHtml(value);
        if(frag && frag.childNodes.length){
            wrap.appendChild(frag);
        }else{
            // 全部被过滤或解析失败时，回退显示源码，保证内容不丢
            wrap.textContent = value;
            wrap.classList.add('sn-html-fallback');
        }

        // 渲染区域内不跳转链接，避免在编辑器里点击后离开应用
        wrap.addEventListener('click', function(e){
            const a = e.target && e.target.closest ? e.target.closest('a') : null;
            if(a){ e.preventDefault(); }
        });

        wrap.querySelectorAll('img').forEach(function(img){ img.setAttribute('draggable', 'false'); });
        DisableNativeDrag(wrap);
        return wrap;
    }

    function CreateHtmlInlineDom(raw){
        const value = String(raw == null ? '' : raw);
        const span = document.createElement('span');
        span.className = 'sn-html-inline';
        span.setAttribute('data-type', 'sn-html-inline');
        span.setAttribute('data-raw', value);
        span.setAttribute('contenteditable', 'false');
        const frag = SanitizeHtml(value);
        if(frag && frag.childNodes.length){
            span.appendChild(frag);
        }else{
            span.textContent = value;
            span.classList.add('sn-html-fallback');
        }
        span.addEventListener('click', function(e){
            const a = e.target && e.target.closest ? e.target.closest('a') : null;
            if(a){ e.preventDefault(); }
        });
        DisableNativeDrag(span);
        return span;
    }

    // 容器开启标签解析为 ProseMirror 的 DOMOutputSpec：[tag, attrs, 0]
    function BuildContainerDomSpec(node){
        const openRaw = String((node.attrs && node.attrs.open) || '');
        const closeRaw = String((node.attrs && node.attrs.close) || '');
        let tag = String((node.attrs && node.attrs.tag) || 'div').toLowerCase();
        let attrs = {};
        const frag = SanitizeHtml(openRaw);
        const el = frag && frag.firstChild;
        if(el && el.nodeType === 1){
            tag = el.tagName.toLowerCase();
            Array.prototype.forEach.call(el.attributes, function(a){
                const name = String(a.name || '').toLowerCase();
                if(!name || /^on/i.test(name) || name === 'class' || name.indexOf('data-') === 0){ return; }
                attrs[name] = a.value;
            });
        }
        if(!CONTAINER_TAGS[tag]){
            tag = 'div';
            attrs = {};
        }
        attrs['class'] = 'sn-html-container';
        attrs['data-type'] = 'sn-html-container';
        attrs['data-open'] = openRaw;
        attrs['data-close'] = closeRaw;
        attrs['data-tag'] = tag;
        attrs['data-join-open'] = (node.attrs && node.attrs.joinOpen) ? '1' : '0';
        attrs['data-join-sep'] = String((node.attrs && node.attrs.joinSep) || '');
        return [tag, attrs, 0];
    }

    function ParseImgAttrs(raw){
        let doc = null;
        try{
            doc = new DOMParser().parseFromString('<body>' + raw + '</body>', 'text/html');
        }catch(e){
            return null;
        }
        const body = doc && doc.body;
        if(!body || body.childNodes.length !== 1){ return null; }
        const el = body.firstChild;
        if(!el || el.nodeType !== 1 || el.tagName !== 'IMG'){ return null; }
        const src = el.getAttribute('src') || '';
        if(!IsSafeSrc(src)){ return null; }
        const attrs = { src: src };
        ['alt', 'title', 'align'].forEach(function(name){
            const v = el.getAttribute(name);
            if(v != null){ attrs[name] = v; }
        });
        ['width', 'height'].forEach(function(name){
            const v = el.getAttribute(name);
            if(v != null && IsNumericAttr(v)){ attrs[name] = v; }
        });
        const style = el.getAttribute('style');
        if(style){
            const cleaned = SanitizeStyle(style);
            if(cleaned){ attrs.style = cleaned; }
        }
        return attrs;
    }

    function CreateHtmlImgDom(raw){
        const value = String(raw == null ? '' : raw);
        const attrs = ParseImgAttrs(value);
        if(!attrs){
            const span = document.createElement('span');
            span.className = 'sn-html-fallback';
            span.textContent = value;
            return span;
        }
        const img = document.createElement('img');
        img.setAttribute('data-type', 'sn-html-img');
        img.setAttribute('data-raw', value);
        img.setAttribute('src', attrs.src);
        img.setAttribute('alt', attrs.alt == null ? '' : attrs.alt);
        if(attrs.title != null){ img.setAttribute('title', attrs.title); }
        if(attrs.width != null){ img.setAttribute('width', attrs.width); }
        if(attrs.height != null){ img.setAttribute('height', attrs.height); }
        if(attrs.align != null){ img.setAttribute('align', attrs.align); }
        if(attrs.style){ img.setAttribute('style', attrs.style); }
        return DisableNativeDrag(img);
    }

    // ===== mdast 分类 =====
    function IsBlockParent(parent){
        if(!parent){ return false; }
        return parent.type === 'root' || parent.type === 'blockquote' || parent.type === 'listItem' || parent.type === 'htmlContainer';
    }

    function IsInlineParent(parent){
        if(!parent){ return false; }
        return parent.type !== 'root' && parent.type !== 'blockquote' && parent.type !== 'listItem' && parent.type !== 'htmlContainer';
    }

    function IsBlockHtmlValue(value){
        return BLOCK_START_RE.test(String(value == null ? '' : value));
    }

    function IsSingleImgValue(value){
        const s = String(value == null ? '' : value).trim();
        if(!/^<img(?=[\s/>]|$)/i.test(s)){ return false; }
        let doc = null;
        try{
            doc = new DOMParser().parseFromString('<body>' + s + '</body>', 'text/html');
        }catch(e){
            return false;
        }
        const body = doc && doc.body;
        if(!body || body.childNodes.length !== 1){ return false; }
        const el = body.firstChild;
        return !!el && el.nodeType === 1 && el.tagName === 'IMG';
    }

    // Milkdown 自带的 remarkHTMLTransformer 会把块级 HTML 包成
    // paragraph(html)（见 bundle 内 remarkHTMLTransformer），
    // 因此块级识别要同时处理「根级 html」与「仅含一个 html 的 paragraph」。
    function IsWrappedBlockHtml(node, child, index){
        if(!IsBlockParent(node) || !child || child.type !== 'paragraph'){ return false; }
        // 列表项首个子节点必须是段落（Milkdown 列表节点结构），
        // 直接转成块级节点会导致编辑器补一个空段落、改写源文件，这里保持源码文本。
        if(node.type === 'listItem' && index === 0){ return false; }
        const kids = child.children;
        if(!Array.isArray(kids) || kids.length !== 1 || !kids[0] || kids[0].type !== 'html'){ return false; }
        return IsBlockHtmlValue(kids[0].value);
    }

    function ToBlockHtml(node, value){
        node.type = 'htmlBlock';
        node.value = String(value == null ? '' : value);
        if(node.children){ delete node.children; }
    }

    // ===== 跨空行 HTML 容器（div/center/details 等） =====
    // CommonMark 的 HTML 块会在空行处结束；但浏览器/GitHub 会把未闭合的容器标签
    // 持续作用到后续内容，直到遇到对应闭合标签。这里把这一区间收进 htmlContainer，
    // 渲染时用真正的容器元素包住内部 markdown 块，保证 align/center/details 生效。
    function GetHtmlSlot(node){
        if(!node){ return null; }
        if(node.type === 'html'){ return { slot: node, value: String(node.value == null ? '' : node.value) }; }
        if(node.type === 'paragraph' && Array.isArray(node.children) && node.children.length === 1 && node.children[0] && node.children[0].type === 'html'){
            return { slot: node.children[0], value: String(node.children[0].value == null ? '' : node.children[0].value) };
        }
        return null;
    }

    function GetLeadingOpenTag(value){
        const m = /^\s*<([a-z][a-z0-9-]*)\b(?:[^>"']|"[^"]*"|'[^']*')*>/.exec(String(value == null ? '' : value));
        if(!m){ return null; }
        const raw = m[0].trim();
        return {
            tag: m[1].toLowerCase(),
            raw: raw,
            end: m[0].length,
            selfClosing: /\/\s*>$/.test(raw),
        };
    }

    function CountTagDelta(value, tag){
        const re = new RegExp('<\\/?' + tag + '\\b[^>]*>', 'gi');
        let delta = 0, m;
        while((m = re.exec(value))){
            const tok = m[0];
            if(/^<\//.test(tok)){ delta--; }
            else if(!/\/\s*>$/.test(tok)){ delta++; }
        }
        return delta;
    }

    function WrapContainers(parent){
        const kids = parent.children;
        if(!Array.isArray(kids)){ return; }
        let i = 0;
        while(i < kids.length){
            const slot = GetHtmlSlot(kids[i]);
            if(!slot){ i++; continue; }
            const open = GetLeadingOpenTag(slot.value);
            if(!open || open.selfClosing || !CONTAINER_TAGS[open.tag]){ i++; continue; }
            const delta = CountTagDelta(slot.value, open.tag);
            if(delta <= 0){ i++; continue; }
            let depth = delta, found = -1, closeToken = null, closeSlot = null;
            for(let j = i + 1; j < kids.length; j++){
                const s = GetHtmlSlot(kids[j]);
                if(!s){ continue; }
                const re = new RegExp('<\\/?' + open.tag + '\\b[^>]*>', 'gi');
                let m;
                while((m = re.exec(s.value))){
                    const tok = m[0];
                    if(/^<\//.test(tok)){
                        depth--;
                        if(depth <= 0){
                            found = j;
                            closeToken = { token: tok, start: m.index, end: m.index + tok.length };
                            closeSlot = s;
                            break;
                        }
                    }else if(!/\/\s*>$/.test(tok)){
                        depth++;
                    }
                }
                if(found >= 0){ break; }
            }
            if(found < 0){ i++; continue; }
            const before = closeSlot.value.slice(0, closeToken.start);
            if(before.trim()){ i++; continue; }
            const afterRaw = closeSlot.value.slice(closeToken.end);
            const after = afterRaw.trim() ? afterRaw : '';
            const openRest = slot.value.slice(open.end);
            const openRemain = openRest.replace(/^\s+/, '');
            // 记录开标签与首段内容之间的原始分隔（如换行/空格），序列化时原样保留，
            // 避免同行的 <details><summary>… 被序列化拆成两行后编辑时行号对不上。
            const joinSep = openRemain ? openRest.slice(0, openRest.length - openRemain.length) : '';
            const inner = [];
            if(openRemain){
                slot.slot.value = openRemain;
                inner.push(kids[i]);
            }
            for(let k = i + 1; k < found; k++){ inner.push(kids[k]); }
            if(!inner.length){ i++; continue; }
            const container = {
                type: 'htmlContainer',
                tag: open.tag,
                open: open.raw,
                close: closeToken.token,
                joinOpen: !!openRemain,
                joinSep: joinSep,
                children: inner,
            };
            const replacement = [container];
            if(after){
                closeSlot.slot.value = after;
                replacement.push(kids[found]);
            }
            kids.splice(i, found - i + 1, ...replacement);
            i += replacement.length;
        }
    }

    // ===== 行内 HTML 配对渲染 =====
    function EscapeHtmlText(text){
        return String(text == null ? '' : text)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
    }

    function EscapeHtmlAttr(text){
        return EscapeHtmlText(text)
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function MdastInlineToHtml(node){
        if(!node){ return ''; }
        switch(node.type){
            case 'text': return EscapeHtmlText(node.value);
            case 'html': return String(node.value == null ? '' : node.value);
            case 'htmlImg': return String(node.value == null ? '' : node.value);
            case 'inlineCode': return '<code>' + EscapeHtmlText(node.value) + '</code>';
            case 'break': return '<br>';
            case 'strong': return '<strong>' + (node.children || []).map(MdastInlineToHtml).join('') + '</strong>';
            case 'emphasis': return '<em>' + (node.children || []).map(MdastInlineToHtml).join('') + '</em>';
            case 'delete': return '<del>' + (node.children || []).map(MdastInlineToHtml).join('') + '</del>';
            case 'link':
                return '<a href="' + EscapeHtmlAttr(node.url || '') + '"' +
                    (node.title ? ' title="' + EscapeHtmlAttr(node.title) + '"' : '') + '>' +
                    (node.children || []).map(MdastInlineToHtml).join('') + '</a>';
            case 'image':
                return '<img src="' + EscapeHtmlAttr(node.url || '') + '" alt="' + EscapeHtmlAttr(node.alt || '') + '"' +
                    (node.title ? ' title="' + EscapeHtmlAttr(node.title) + '"' : '') + '>';
            default:
                if(Array.isArray(node.children)){ return node.children.map(MdastInlineToHtml).join(''); }
                return EscapeHtmlText(node.value);
        }
    }

    function MatchCompleteInlineHtml(value){
        const s = String(value == null ? '' : value).trim();
        const m = /^<([a-z][a-z0-9-]*)\b(?:[^>"']|"[^"]*"|'[^']*')*>[\s\S]*<\/\1\s*>$/i.exec(s);
        if(!m){ return false; }
        const tag = m[1].toLowerCase();
        return !!(INLINE_HTML_TAGS[tag] && tag !== 'br');
    }

    function MatchInlineVoidTag(value){
        const s = String(value == null ? '' : value).trim();
        if(/^<br\s*\/?>$/i.test(s)){ return true; }
        const m = /^<([a-z][a-z0-9-]*)\b(?:[^>"']|"[^"]*"|'[^']*')*\/\s*>$/i.exec(s);
        return !!(m && INLINE_HTML_TAGS[m[1].toLowerCase()]);
    }

    function MatchInlineOpenTag(value){
        const s = String(value == null ? '' : value).trim();
        const m = /^<([a-z][a-z0-9-]*)\b(?:[^>"']|"[^"]*"|'[^']*')*>$/i.exec(s);
        if(!m){ return ''; }
        const tag = m[1].toLowerCase();
        if(!INLINE_HTML_TAGS[tag] || tag === 'br'){ return ''; }
        return tag;
    }

    function FindMatchingInlineClose(kids, start, tag){
        let depth = 1;
        for(let j = start + 1; j < kids.length; j++){
            const k = kids[j];
            if(!k || k.type !== 'html'){ continue; }
            const val = String(k.value == null ? '' : k.value);
            const re = new RegExp('<\\/?' + tag + '\\b[^>]*>', 'gi');
            let m;
            while((m = re.exec(val))){
                const tok = m[0];
                if(/^<\//.test(tok)){
                    depth--;
                    if(depth === 0){ return j; }
                }else if(!/\/\s*>$/.test(tok)){
                    depth++;
                }
            }
        }
        return -1;
    }

    function PairInlineHtml(node){
        const kids = node.children;
        if(!Array.isArray(kids)){ return; }
        for(let i = 0; i < kids.length; i++){
            const child = kids[i];
            if(!child || child.type !== 'html'){ continue; }
            const value = String(child.value == null ? '' : child.value);
            if(MatchCompleteInlineHtml(value) || MatchInlineVoidTag(value)){
                child.type = 'htmlInline';
                child.value = value.trim();
                continue;
            }
            const tag = MatchInlineOpenTag(value);
            if(!tag){ continue; }
            const end = FindMatchingInlineClose(kids, i, tag);
            if(end < 0){ continue; }
            const parts = [value];
            for(let k = i + 1; k < end; k++){ parts.push(MdastInlineToHtml(kids[k])); }
            parts.push(String(kids[end].value == null ? '' : kids[end].value));
            kids.splice(i, end - i + 1, { type: 'htmlInline', value: parts.join('') });
        }
    }

    function WalkHtmlNodes(node){
        if(!node || !Array.isArray(node.children)){ return; }
        if(IsBlockParent(node) && node.type !== 'listItem'){
            WrapContainers(node);
        }
        // 先分类当前层级的块级 HTML / 行内图片节点
        for(let i = 0; i < node.children.length; i++){
            const child = node.children[i];
            if(!child){ continue; }
            if(IsWrappedBlockHtml(node, child, i)){
                ToBlockHtml(child, child.children[0].value);
                continue;
            }
            if(child.type === 'html'){
                const value = String(child.value == null ? '' : child.value);
                if(IsBlockParent(node) && IsBlockHtmlValue(value)){
                    ToBlockHtml(child, value);
                    continue;
                }
                if(IsInlineParent(node) && IsSingleImgValue(value)){
                    child.type = 'htmlImg';
                    continue;
                }
            }
        }
        // 递归处理内部节点（含 htmlContainer 的内部块）
        for(let i = 0; i < node.children.length; i++){
            const child = node.children[i];
            if(child && Array.isArray(child.children)){ WalkHtmlNodes(child); }
        }
        // 行内 HTML 配对渲染
        if(IsInlineParent(node)){ PairInlineHtml(node); }
    }

    const htmlClassifyPlugin = $remark('sn-html-classify', function(){
        return function(){
            return function(tree){
                WalkHtmlNodes(tree);
            };
        };
    });

    // ===== schema 节点 =====
    const htmlBlockNode = $node('html_block', function(ctx){
        return {
            atom: true,
            group: 'block',
            selectable: true,
            draggable: false,
            defining: true,
            isolating: true,
            attrs: {
                value: { default: '' }
            },
            parseDOM: [{
                tag: 'div[data-type="sn-html-block"], summary[data-type="sn-html-block"]',
                getAttrs: function(el){
                    return { value: el.getAttribute('data-raw') || '' };
                }
            }],
            toDOM: function(node){
                return CreateHtmlBlockDom(node.attrs.value);
            },
            parseMarkdown: {
                match: function(node){ return node.type === 'htmlBlock'; },
                runner: function(state, node, type){
                    state.addNode(type, { value: String(node.value == null ? '' : node.value) });
                }
            },
            toMarkdown: {
                match: function(node){ return node.type.name === 'html_block'; },
                runner: function(state, node){
                    state.addNode('html', undefined, node.attrs.value || '');
                }
            }
        };
    });

    const htmlImgNode = $node('html_img', function(ctx){
        return {
            atom: true,
            group: 'inline',
            inline: true,
            selectable: true,
            draggable: false,
            attrs: {
                value: { default: '' }
            },
            parseDOM: [{
                tag: 'img[data-type="sn-html-img"]',
                getAttrs: function(el){
                    return { value: el.getAttribute('data-raw') || '' };
                }
            }],
            toDOM: function(node){
                return CreateHtmlImgDom(node.attrs.value);
            },
            parseMarkdown: {
                match: function(node){ return node.type === 'htmlImg'; },
                runner: function(state, node, type){
                    state.addNode(type, { value: String(node.value == null ? '' : node.value) });
                }
            },
            toMarkdown: {
                match: function(node){ return node.type.name === 'html_img'; },
                runner: function(state, node){
                    state.addNode('html', undefined, node.attrs.value || '');
                }
            }
        };
    });

    const htmlInlineNode = $node('html_inline', function(ctx){
        return {
            atom: true,
            group: 'inline',
            inline: true,
            selectable: true,
            draggable: false,
            attrs: {
                value: { default: '' }
            },
            parseDOM: [{
                tag: 'span[data-type="sn-html-inline"]',
                getAttrs: function(el){
                    return { value: el.getAttribute('data-raw') || '' };
                }
            }],
            toDOM: function(node){
                return CreateHtmlInlineDom(node.attrs.value);
            },
            parseMarkdown: {
                match: function(node){ return node.type === 'htmlInline'; },
                runner: function(state, node, type){
                    state.addNode(type, { value: String(node.value == null ? '' : node.value) });
                }
            },
            toMarkdown: {
                match: function(node){ return node.type.name === 'html_inline'; },
                runner: function(state, node){
                    state.addNode('html', undefined, node.attrs.value || '');
                }
            }
        };
    });

    const htmlContainerNode = $node('html_container', function(ctx){
        return {
            content: 'block+',
            group: 'block',
            defining: true,
            isolating: true,
            attrs: {
                open: { default: '' },
                close: { default: '' },
                tag: { default: 'div' },
                joinOpen: { default: false },
                joinSep: { default: '' }
            },
            parseDOM: [{
                tag: '*[data-type="sn-html-container"]',
                getAttrs: function(el){
                    return {
                        open: el.getAttribute('data-open') || '',
                        close: el.getAttribute('data-close') || '',
                        tag: el.getAttribute('data-tag') || el.tagName.toLowerCase(),
                        joinOpen: el.getAttribute('data-join-open') === '1',
                        joinSep: el.hasAttribute('data-join-sep') ? (el.getAttribute('data-join-sep') || '') : '\n'
                    };
                }
            }],
            toDOM: function(node){
                return BuildContainerDomSpec(node);
            },
            parseMarkdown: {
                match: function(node){ return node.type === 'htmlContainer'; },
                runner: function(state, node, type){
                    state.openNode(type, {
                        open: String(node.open == null ? '' : node.open),
                        close: String(node.close == null ? '' : node.close),
                        tag: String(node.tag || 'div'),
                        joinOpen: !!node.joinOpen,
                        joinSep: String(node.joinSep == null ? '\n' : node.joinSep)
                    });
                    state.next(node.children || []);
                    state.closeNode();
                }
            },
            toMarkdown: {
                match: function(node){ return node.type.name === 'html_container'; },
                runner: function(state, node){
                    const open = node.attrs.open || '';
                    const close = node.attrs.close || '';
                    const first = node.firstChild;
                    if(node.attrs.joinOpen && first && first.type.name === 'html_block' && typeof node.content.cut === 'function'){
                        // 保留原始写法：开启标签与首个块（如 <details> 后的 <summary>）按源文件原分隔紧邻，
                        // 避免序列化时被插入空行/拆行导致源文件行数变化
                        const sep = String(node.attrs.joinSep == null ? '\n' : node.attrs.joinSep);
                        state.addNode('html', undefined, open + sep + (first.attrs.value || ''));
                        if(node.childCount > 1){ state.next(node.content.cut(first.nodeSize)); }
                    }else{
                        state.addNode('html', undefined, open);
                        state.next(node.content);
                    }
                    state.addNode('html', undefined, close);
                }
            }
        };
    });

    // ===== 安装 =====
    // Crepe 的块拖动把手（.milkdown-block-handle）可把整块 HTML 拖走，容易误操作。
    // 这里覆盖 block 插件的 filterNodes，让 HTML 块不再显示拖动/添加把手。
    // filterNodes 的参数是 ProseMirror 的 ResolvedPos（部分版本传节点），两者都兼容。
    function IsHtmlBlockTarget(target){
        if(!target){ return false; }
        // ProseMirror Node
        if(target.type && target.type.name){ return target.type.name === 'html_block'; }
        // ResolvedPos
        if(typeof target.node === 'function' && target.doc){
            try{
                const at = target.doc.nodeAt(target.pos);
                if(at && at.type.name === 'html_block'){ return true; }
                for(let d = target.depth; d >= 1; d--){
                    const n = target.node(d);
                    if(n && n.type.name === 'html_block'){ return true; }
                }
                const parent = target.parent;
                if(parent && typeof parent.child === 'function'){
                    const child = parent.child(target.index(target.depth));
                    if(child && child.type.name === 'html_block'){ return true; }
                }
            }catch(e){ /* ignore */ }
        }
        return false;
    }

    function ExcludeHtmlBlockFromHandle(ctx){
        if(!ctx || typeof ctx.get !== 'function' || typeof ctx.set !== 'function'){ return; }
        try{
            const prev = ctx.get(BLOCK_CONFIG);
            if(!prev){ return; }
            const prevFilter = typeof prev.filterNodes === 'function' ? prev.filterNodes : null;
            ctx.set(BLOCK_CONFIG, Object.assign({}, prev, {
                filterNodes: function(target){
                    if(IsHtmlBlockTarget(target)){ return false; }
                    return prevFilter ? !!prevFilter(target) : true;
                }
            }));
        }catch(e){
            console.warn('[sn-html] 关闭 HTML 块拖动把手失败', e);
        }
    }

    function InstallHtmlSupport(crepe){
        if(!crepe || crepe.__snHtmlInstalled){ return crepe; }
        crepe.__snHtmlInstalled = true;
        try{
            const editor = crepe.editor;
            if(!editor || typeof editor.use !== 'function'){
                console.warn('[sn-html] Crepe editor 不可用，跳过安装');
                return crepe;
            }
            editor.use(htmlBlockNode).use(htmlImgNode).use(htmlInlineNode).use(htmlContainerNode).use(htmlClassifyPlugin);
            // 创建时覆盖一次（避免与 Crepe 内置配置的先后顺序冲突）
            if(typeof editor.config === 'function'){
                editor.config(function(ctx){ ExcludeHtmlBlockFromHandle(ctx); });
            }
            // 挂载后再覆盖一次，确保最终生效
            if(typeof crepe.on === 'function'){
                crepe.on(function(listener){
                    listener.mounted(function(ctx){ ExcludeHtmlBlockFromHandle(ctx); });
                });
            }
        }catch(e){
            console.warn('[sn-html] 安装失败', e);
        }
        return crepe;
    }

    globalThis.MilkdownHtml = {
        install: InstallHtmlSupport,
        sanitize: SanitizeHtml
    };
})();
