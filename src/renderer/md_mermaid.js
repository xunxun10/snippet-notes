// 渲染进程：Milkdown Mermaid 流程图扩展
// 依赖 lib/mermaid/mermaid.min.js（暴露 window.mermaid）与 lib/milkdown/milkdown.min.js
// 末尾补丁暴露的 MilkdownExt（$node / $remark / $view / $prose / Plugin / PluginKey）。
//
// 实现方式：
// 1. remark 阶段把 ```mermaid / ```mmd 代码块转成 mermaidBlock 节点（打开已有文档时生效）；
// 2. ProseMirror 插件在光标离开代码块后把新输入的 mermaid 代码块转成同一个节点（新输入时生效）；
// 3. 自定义 NodeView 用 mermaid.render 渲染 SVG，双击 / 右键 / “编辑源码”可修改原始代码。
// 图表渲染为只读原子节点，源码仍以 fenced code 形式写回 Markdown，保证与磁盘内容一致。
(function(){
    'use strict';

    const ext = (typeof globalThis !== 'undefined') ? globalThis.MilkdownExt : null;
    if(!ext || !ext.$node || !ext.$remark || !ext.$view){
        console.warn('[sn-mermaid] MilkdownExt 不可用，Mermaid 渲染未启用');
        globalThis.MilkdownMermaid = {
            install: function(crepe){ return crepe; },
            whenIdle: function(){ return Promise.resolve(); },
            syncEditable: function(){},
        };
        return;
    }

    const $node = ext.$node;
    const $remark = ext.$remark;
    const $view = ext.$view;
    const $prose = ext.$prose;
    const Plugin = ext.Plugin;
    const PluginKey = ext.PluginKey;

    const MERMAID_LANG_RE = /^(?:mermaid|mmd)$/i;
    const BLOCK_TYPE = 'mermaid_block';
    const DATA_TYPE = 'sn-mermaid-block';

    // ===== Mermaid 初始化 / 渲染队列 =====
    let mermaidInited = false;
    let renderSeq = 0;
    let renderActive = 0;
    let idleWaiters = [];

    function IsMermaidAvailable(){
        return !!(globalThis.mermaid && typeof globalThis.mermaid.render === 'function');
    }

    function EnsureMermaidInit(){
        if(!IsMermaidAvailable()){ return false; }
        if(mermaidInited){ return true; }
        mermaidInited = true;
        let font = 'sans-serif';
        try{
            const bodyFont = getComputedStyle(document.body).fontFamily;
            if(bodyFont){ font = bodyFont; }
        }catch(e){ /* ignore */ }
        try{
            globalThis.mermaid.initialize({
                startOnLoad: false,
                // strict 会过滤图表里的脚本、事件属性与危险链接；编辑器只展示静态图
                securityLevel: 'strict',
                theme: 'default',
                fontFamily: font,
                logLevel: 'error',
            });
        }catch(e){
            console.warn('[sn-mermaid] mermaid.initialize 失败', e);
        }
        return true;
    }

    function BeginRender(){
        renderActive++;
    }

    function EndRender(){
        if(renderActive > 0){ renderActive--; }
        if(renderActive === 0 && idleWaiters.length){
            const waiters = idleWaiters;
            idleWaiters = [];
            waiters.forEach(function(resolve){ resolve(); });
        }
    }

    // 等待所有图表渲染完成（导出前调用，避免克隆到“正在渲染”的占位内容）
    function WhenIdle(){
        if(renderActive === 0){ return Promise.resolve(); }
        return new Promise(function(resolve){ idleWaiters.push(resolve); });
    }

    function IsMermaidLanguage(lang){
        return MERMAID_LANG_RE.test(String(lang == null ? '' : lang).trim());
    }

    // ===== mdast 分类：fenced code -> mermaidBlock =====
    function WalkMermaidNodes(node){
        if(!node || !Array.isArray(node.children)){ return; }
        for(let i = 0; i < node.children.length; i++){
            const child = node.children[i];
            if(!child){ continue; }
            if(child.type === 'code' && IsMermaidLanguage(child.lang)){
                child.type = 'mermaidBlock';
                child.value = String(child.value == null ? '' : child.value);
                delete child.lang;
                delete child.meta;
                continue;
            }
            WalkMermaidNodes(child);
        }
    }

    const mermaidClassifyPlugin = $remark('sn-mermaid-classify', function(){
        return function(){
            return function(tree){
                WalkMermaidNodes(tree);
            };
        };
    });

    // ===== DOM =====
    function CreateFallbackDom(value){
        const wrap = document.createElement('div');
        wrap.className = 'sn-mermaid-block';
        wrap.setAttribute('data-type', DATA_TYPE);
        wrap.setAttribute('data-raw', String(value == null ? '' : value));
        wrap.setAttribute('contenteditable', 'false');
        const pre = document.createElement('pre');
        pre.className = 'sn-mermaid-source-fallback';
        pre.textContent = String(value == null ? '' : value);
        wrap.appendChild(pre);
        return wrap;
    }

    function CreatePreviewHint(text){
        const hint = document.createElement('div');
        hint.className = 'sn-mermaid-hint';
        hint.textContent = text;
        return hint;
    }

    function CreateMermaidView(node, view, getPos){
        let currentNode = node;
        let destroyed = false;
        let renderTimer = 0;
        let timerToken = false;
        let viewRenderSeq = 0;

        const dom = document.createElement('div');
        dom.className = 'sn-mermaid-block';
        dom.setAttribute('data-type', DATA_TYPE);
        dom.setAttribute('data-raw', String(node.attrs.value == null ? '' : node.attrs.value));
        dom.setAttribute('contenteditable', 'false');

        const head = document.createElement('div');
        head.className = 'sn-mermaid-head';

        const title = document.createElement('span');
        title.className = 'sn-mermaid-title';
        title.textContent = 'Mermaid';

        const edit = document.createElement('a');
        edit.className = 'sn-mermaid-edit';
        edit.href = 'javascript:void(0)';
        edit.textContent = '编辑源码';
        edit.title = '编辑 Mermaid 源码（也可双击图表）';

        const preview = document.createElement('div');
        preview.className = 'sn-mermaid-preview';

        head.appendChild(title);
        head.appendChild(edit);
        dom.appendChild(head);
        dom.appendChild(preview);

        function SyncEditState(){
            const editable = !!view.editable;
            edit.style.display = editable ? '' : 'none';
            dom.classList.toggle('sn-mermaid-readonly', !editable);
        }

        function ShowError(err){
            preview.classList.remove('sn-mermaid-loading');
            preview.classList.add('sn-mermaid-error');
            const msg = (err && err.message) ? err.message : String(err == null ? '' : err);
            preview.textContent = 'Mermaid 渲染失败：' + msg;
        }

        function RunRender(){
            if(destroyed){
                EndRender();
                return;
            }
            const value = String(currentNode.attrs.value == null ? '' : currentNode.attrs.value);
            const mySeq = ++viewRenderSeq;
            preview.classList.remove('sn-mermaid-error', 'sn-mermaid-loading');

            if(!value.trim()){
                preview.textContent = '';
                preview.appendChild(CreatePreviewHint('空 Mermaid 代码，双击编辑源码'));
                EndRender();
                return;
            }
            if(!EnsureMermaidInit()){
                ShowError('Mermaid 库未加载');
                EndRender();
                return;
            }

            const id = 'sn-mermaid-' + (++renderSeq);
            preview.classList.add('sn-mermaid-loading');
            preview.textContent = '正在渲染 Mermaid 图表…';

            let result;
            try{
                result = globalThis.mermaid.render(id, value);
            }catch(e){
                ShowError(e);
                EndRender();
                return;
            }

            Promise.resolve(result).then(function(res){
                if(destroyed || mySeq !== viewRenderSeq){ return; }
                const svg = res && res.svg;
                if(!svg){ throw new Error('Mermaid 未返回 SVG'); }
                preview.classList.remove('sn-mermaid-loading', 'sn-mermaid-error');
                preview.innerHTML = svg;
                if(typeof res.bindFunctions === 'function'){
                    try{ res.bindFunctions(preview); }catch(e){ /* ignore */ }
                }
            }).catch(function(err){
                if(destroyed || mySeq !== viewRenderSeq){ return; }
                ShowError(err);
            }).then(function(){
                // mermaid 渲染失败时会在 body 上残留临时节点，按 id 清理；
                // 渲染成功时 SVG 根节点自身也带着该 id，不能把它从预览区删掉
                try{
                    [id, 'd' + id].forEach(function(tempId){
                        const el = document.getElementById(tempId);
                        if(el && el.parentNode && !preview.contains(el)){
                            el.parentNode.removeChild(el);
                        }
                    });
                }catch(e){ /* ignore */ }
                EndRender();
            });
        }

        function ScheduleRender(delay){
            if(destroyed){ return; }
            if(renderTimer){ clearTimeout(renderTimer); }
            else{
                // 一个待触发的防抖定时器只占一个“渲染中”名额
                timerToken = true;
                BeginRender();
            }
            renderTimer = setTimeout(function(){
                renderTimer = 0;
                timerToken = false;
                RunRender();
            }, delay == null ? 0 : delay);
        }

        function OnEditClick(e){
            e.preventDefault();
            e.stopPropagation();
            if(!view.editable){ return; }
            if(!window.MdSourceEdit || typeof window.MdSourceEdit.editMermaid !== 'function'){ return; }
            let pos = -1;
            try{ pos = getPos(); }catch(err){ pos = -1; }
            if(typeof pos !== 'number' || pos < 0){ return; }
            window.MdSourceEdit.editMermaid(view, pos);
        }

        // 编辑入口按下时阻止 ProseMirror 改变选区
        edit.addEventListener('mousedown', function(e){
            e.preventDefault();
        });
        edit.addEventListener('click', OnEditClick);

        // 图表内的链接不触发页面跳转，点击仍交给 ProseMirror 选中节点
        preview.addEventListener('click', function(e){
            const a = (e.target && e.target.closest) ? e.target.closest('a') : null;
            if(a){ e.preventDefault(); }
        });

        SyncEditState();
        // setReadonly 在 create() 之后才调用，稍后再同步一次编辑入口的可见性
        setTimeout(SyncEditState, 0);
        ScheduleRender(0);

        return {
            dom: dom,
            update: function(newNode){
                const oldValue = String(currentNode.attrs.value == null ? '' : currentNode.attrs.value);
                const newValue = String(newNode.attrs.value == null ? '' : newNode.attrs.value);
                currentNode = newNode;
                dom.setAttribute('data-raw', newValue);
                SyncEditState();
                if(newValue !== oldValue){ ScheduleRender(120); }
            },
            destroy: function(){
                destroyed = true;
                viewRenderSeq++;
                if(renderTimer){
                    clearTimeout(renderTimer);
                    renderTimer = 0;
                }
                if(timerToken){
                    timerToken = false;
                    EndRender();
                }
            },
            ignoreMutation: function(){ return true; },
            stopEvent: function(event){
                const t = event && event.target;
                return !!(t && t.closest && t.closest('.sn-mermaid-edit'));
            },
        };
    }

    // ===== schema 节点 =====
    const mermaidBlockNode = $node(BLOCK_TYPE, function(ctx){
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
                tag: 'div[data-type="' + DATA_TYPE + '"]',
                getAttrs: function(el){
                    return { value: el.getAttribute('data-raw') || '' };
                }
            }],
            toDOM: function(node){
                return CreateFallbackDom(node.attrs.value);
            },
            parseMarkdown: {
                match: function(node){ return node.type === 'mermaidBlock'; },
                runner: function(state, node, type){
                    state.addNode(type, { value: String(node.value == null ? '' : node.value) });
                }
            },
            toMarkdown: {
                match: function(node){ return node.type.name === BLOCK_TYPE; },
                runner: function(state, node){
                    state.addNode('code', undefined, node.attrs.value || '', { lang: 'mermaid' });
                }
            }
        };
    });

    // milkdown.min.js 导出的 $node 对象在创建时 id 尚未回填，而 $view 依赖 type.id
    // 作为 nodeViews 的键，这里用一个带显式 id 的轻量包装对象桥接。
    const mermaidViewType = {
        id: BLOCK_TYPE,
        type: function(ctx){ return mermaidBlockNode.type(ctx); },
    };
    const mermaidView = $view(mermaidViewType, function(ctx){
        return function(node, view, getPos){
            return CreateMermaidView(node, view, getPos);
        };
    });

    // ===== 新输入的代码块：光标离开后转成图表 =====
    // 只遍历块级节点（跳过段落内的文本），避免在大文档里每个按键都扫描全部文本节点
    function WalkBlockNodes(node, pos, fn){
        if(!node){ return; }
        if(node.type.name === 'code_block'){
            fn(node, pos);
            return;
        }
        if(!node.isBlock){ return; }
        node.forEach(function(child, offset){
            WalkBlockNodes(child, pos + 1 + offset, fn);
        });
    }

    function IsSelectionInCodeBlock(state){
        const sel = state && state.selection;
        if(!sel){ return false; }
        function InCode($pos){
            for(let d = $pos.depth; d > 0; d--){
                if($pos.node(d).type.name === 'code_block'){ return true; }
            }
            return false;
        }
        return InCode(sel.$from) || InCode(sel.$to);
    }

    let mermaidConvertPlugin = null;
    if($prose && Plugin && PluginKey){
        mermaidConvertPlugin = $prose(function(ctx){
            const blockType = mermaidBlockNode.type(ctx);
            return new Plugin({
                key: new PluginKey('sn-mermaid-convert'),
                appendTransaction: function(trs, oldState, newState){
                    // 光标仍在代码块内：保留源码编辑；本次事务又没有改文档时无需转换
                    if(IsSelectionInCodeBlock(newState)){ return null; }
                    const docChanged = trs.some(function(tr){ return tr.docChanged; });
                    if(!docChanged && !IsSelectionInCodeBlock(oldState)){ return null; }

                    const targets = [];
                    WalkBlockNodes(newState.doc, -1, function(node, pos){
                        if(!IsMermaidLanguage(node.attrs.language)){ return; }
                        targets.push({ pos: pos, node: node });
                    });
                    if(!targets.length){ return null; }

                    let tr = newState.tr;
                    for(let i = targets.length - 1; i >= 0; i--){
                        const item = targets[i];
                        const value = item.node.textContent || '';
                        tr = tr.replaceWith(
                            item.pos,
                            item.pos + item.node.nodeSize,
                            blockType.create({ value: value })
                        );
                    }
                    return tr.docChanged ? tr : null;
                }
            });
        });
    }

    // ===== 只读状态 =====
    // 只读切换不重建编辑器，NodeView 的 update 不会触发，这里主动同步“编辑源码”入口
    function SyncEditable(root, editable){
        const scope = root || document;
        if(editable == null){
            editable = !(typeof GetFileReadonly === 'function' && GetFileReadonly());
        }
        const list = scope.querySelectorAll('.sn-mermaid-block');
        Array.prototype.forEach.call(list, function(dom){
            dom.classList.toggle('sn-mermaid-readonly', !editable);
            const edit = dom.querySelector('.sn-mermaid-edit');
            if(edit){ edit.style.display = editable ? '' : 'none'; }
        });
    }

    // ===== 安装 =====
    function InstallMermaidSupport(crepe){
        if(!crepe || crepe.__snMermaidInstalled){ return crepe; }
        if(!IsMermaidAvailable()){
            console.warn('[sn-mermaid] mermaid 库未加载，Mermaid 渲染未启用');
            return crepe;
        }
        crepe.__snMermaidInstalled = true;
        try{
            const editor = crepe.editor;
            if(!editor || typeof editor.use !== 'function'){
                console.warn('[sn-mermaid] Crepe editor 不可用，跳过安装');
                return crepe;
            }
            editor.use(mermaidBlockNode).use(mermaidClassifyPlugin).use(mermaidView);
            if(mermaidConvertPlugin){ editor.use(mermaidConvertPlugin); }
        }catch(e){
            console.warn('[sn-mermaid] 安装失败', e);
        }
        return crepe;
    }

    globalThis.MilkdownMermaid = {
        install: InstallMermaidSupport,
        whenIdle: WhenIdle,
        syncEditable: SyncEditable,
    };
})();
