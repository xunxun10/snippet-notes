// 本地 md 编辑器右键菜单：插入图片、表格、链接及常用块级格式
// 仅作用于 Crepe 编辑器（#md-editor .ProseMirror）；只读模式下顶部提供“进入编辑模式”入口，禁止编辑操作。
// 同时在 md 菜单和文本编辑区（#last-note）菜单中提供 Markdown / 文本编辑模式切换。
// 插入/格式操作统一走 Milkdown 自带命令（milkdown.min.js 补丁暴露的 runMilkdownCommand），
// 与编辑器快捷键、斜杠菜单使用同一套命令，避免自行拼装 ProseMirror 节点导致行为差异。
(function(){
    const MENU_SELECTOR = '#md-editor .ProseMirror';
    const MAX_ROWS = 20;
    const MAX_COLS = 20;

    // CodeMirror 代码块内部及表单控件保留原生行为，不弹出编辑菜单
    const EXCLUDE_SELECTOR = 'input, textarea, select, .cm-editor, .milkdown-code-block';

    function GetView(){
        if(!md_editor_state.shown || !md_editor_state.crepe){ return null; }
        try{
            return md_editor_state.crepe.getEditorView();
        }catch(e){
            return null;
        }
    }

    function IsEditable(){
        return !GetFileReadonly();
    }

    function FocusView(view){
        try{ view.focus(); }catch(e){ /* ignore */ }
    }

    function HasAncestor($pos, names){
        for(let d = $pos.depth; d > 0; d--){
            if(names.indexOf($pos.node(d).type.name) >= 0){ return true; }
        }
        return false;
    }

    function ToastError(msg){
        if(window.MyModal && MyModal.Toast){ MyModal.Toast(msg); }
    }

    // 调用 Milkdown 命令；命令内部会判断当前位置是否可执行，返回 false 表示未执行
    function RunCommand(name, payload){
        if(!IsEditable()){ return false; }
        const crepe = md_editor_state.crepe;
        if(!crepe || typeof crepe.runMilkdownCommand !== 'function'){ return false; }
        let ok = false;
        try{
            ok = crepe.runMilkdownCommand(name, payload);
        }catch(e){
            console.warn('md context menu command:', name, e);
        }
        const view = GetView();
        if(view){ FocusView(view); }
        return !!ok;
    }

    // 右键时把光标同步到点击位置；若点击在已有选区内部则保留选区
    function SyncSelection(e){
        const view = GetView();
        if(!view){ return; }
        let pos = null;
        try{
            pos = view.posAtCoords({ left: e.clientX, top: e.clientY });
        }catch(err){
            pos = null;
        }
        if(!pos){ return; }
        // pos.inside 是所在块节点的起点（点击文本时也 >= 0），定位光标必须用 pos.pos
        const target = pos.pos;
        const sel = view.state.selection;
        if(!sel.empty && target >= sel.from && target <= sel.to){ return; }
        const Sel = sel.constructor;
        const near = Sel.near(view.state.doc.resolve(target));
        if(near){
            view.dispatch(view.state.tr.setSelection(near));
        }
    }

    // 文本编辑区右键：把光标同步到点击位置
    // 部分环境下右键不会自动移动 textarea 光标，会导致切换模式时按旧光标位置定位
    function SyncTextareaCaret(e){
        const ta = document.getElementById('last-note');
        if(!ta || !document.caretPositionFromPoint){ return; }
        let pos = null;
        try{
            pos = document.caretPositionFromPoint(e.clientX, e.clientY);
        }catch(err){
            pos = null;
        }
        if(!pos || pos.offsetNode !== ta){ return; }
        // 点击落在已有选区内时保留选区，不取消用户的选择
        const start = ta.selectionStart;
        const end = ta.selectionEnd;
        if(start !== end && pos.offset >= start && pos.offset <= end){ return; }
        ta.focus();
        try{ ta.setSelectionRange(pos.offset, pos.offset); }catch(err){ /* ignore */ }
    }

    function InsertTable(rows, cols){
        if(!RunCommand('insertTable', { row: rows, col: cols })){
            ToastError('当前位置无法插入表格');
        }
    }

    function InsertImage(src){
        const view = GetView();
        if(!view || !IsEditable() || !src){ return; }
        const schema = view.state.schema;
        // 优先使用占用整行的 image-block，与 Crepe 默认图片上传行为保持一致
        const type = schema.nodes['image-block'] || schema.nodes.image;
        if(!type){ return; }
        const attrs = type.name === 'image' ? { src: src, alt: '', title: '' } : { src: src };
        if(!RunCommand('addBlockType', { nodeType: type, attrs: attrs })){
            ToastError('当前位置无法插入图片');
        }
    }

    function InsertHr(){
        const view = GetView();
        if(!view || !IsEditable()){ return; }
        const type = view.state.schema.nodes.hr;
        if(!type){ return; }
        // 用 addBlockType 插入 hr，比 insertHr 命令少一个空段落（不产生 <br />）
        if(!RunCommand('addBlockType', { nodeType: type })){
            ToastError('当前位置无法插入分割线');
        }
    }

    function SetHeading(level){
        const view = GetView();
        if(!view){ return; }
        const node = view.state.selection.$from.parent;
        // 已经是同级标题时无需重复转换
        if(node.type.name === 'heading' && node.attrs.level === level){ return; }
        if(!RunCommand('wrapInHeading', level)){
            ToastError('当前位置无法切换为标题');
        }
    }

    function SetParagraph(){
        const view = GetView();
        if(!view){ return; }
        if(view.state.selection.$from.parent.type.name === 'paragraph'){ return; }
        if(!RunCommand('turnIntoText')){
            ToastError('当前位置无法恢复为正文');
        }
    }

    function SetCodeBlock(){
        if(!RunCommand('createCodeBlock', '')){
            ToastError('当前位置无法插入代码块');
        }
    }

    // 把当前块（或选中的多个块）包裹为列表；标题等非段落块先走 turnIntoText
    function WrapInList(node_name){
        const view = GetView();
        if(!view || !IsEditable()){ return; }
        const sel = view.state.selection;
        if(HasAncestor(sel.$from, ['bullet_list', 'ordered_list'])){
            ToastError('当前已在列表中');
            return;
        }
        const cmd = node_name === 'ordered_list' ? 'wrapInOrderedList' : 'wrapInBulletList';
        let ok = RunCommand(cmd);
        if(!ok && sel.$from.parent.type.name !== 'paragraph'){
            if(RunCommand('turnIntoText')){
                ok = RunCommand(cmd);
            }
        }
        if(!ok){ ToastError('当前位置无法插入列表'); }
    }

    function WrapInQuote(){
        const view = GetView();
        if(!view || !IsEditable()){ return; }
        if(HasAncestor(view.state.selection.$from, ['blockquote'])){
            ToastError('当前已在引用中');
            return;
        }
        if(!RunCommand('wrapInBlockquote')){
            ToastError('当前位置无法插入引用');
        }
    }

    // 菜单项名称支持带快捷键提示（jQuery contextMenu 的 isHtmlName）
    function MenuName(label, shortcut){
        if(!shortcut){ return { name: label }; }
        return {
            name: label + '<span class="md-menu-shortcut">' + shortcut + '</span>',
            isHtmlName: true,
            className: 'has-shortcut',
        };
    }

    function ShortcutKeys(keys){
        return keys.map(function(k){ return '<kbd>' + k + '</kbd>'; }).join(' + ');
    }

    function ShortcutRow(name, keys){
        return '<div class="md-shortcut-row">' +
            '<span class="md-shortcut-name">' + name + '</span>' +
            '<span class="md-shortcut-keys">' + keys + '</span>' +
            '</div>';
    }

    function ShortcutGroup(title, rows){
        let html = '<div class="md-shortcut-group">';
        html += '<div class="md-shortcut-group-title">' + title + '</div>';
        rows.forEach(function(row){
            html += ShortcutRow(row[0], row[1]);
        });
        html += '</div>';
        return html;
    }

    function OpenShortcuts(){
        const html =
            '<div class="md-shortcut-panel">' +
                ShortcutGroup('文本格式', [
                    ['加粗', ShortcutKeys(['Ctrl', 'B'])],
                    ['斜体', ShortcutKeys(['Ctrl', 'I'])],
                    ['行内代码', ShortcutKeys(['Ctrl', 'E'])],
                    ['删除线', ShortcutKeys(['Ctrl', 'Alt', 'X'])],
                ]) +
                ShortcutGroup('块级格式', [
                    ['一级 ~ 六级标题', ShortcutKeys(['Ctrl', '1 ~ 6'])],
                    ['恢复为正文', ShortcutKeys(['Ctrl', '0'])],
                    ['无序列表', ShortcutKeys(['Ctrl', '8'])],
                    ['有序列表', ShortcutKeys(['Ctrl', '7'])],
                    ['引用', ShortcutKeys(['Ctrl', 'Shift', 'B'])],
                    ['代码块', ShortcutKeys(['Ctrl', 'Alt', 'C'])],
                ]) +
                ShortcutGroup('编辑与文件', [
                    ['保存', ShortcutKeys(['Ctrl', 'S'])],
                    ['查找', ShortcutKeys(['Ctrl', 'F'])],
                    ['查找替换', ShortcutKeys(['Ctrl', 'H'])],
                    ['撤销', ShortcutKeys(['Ctrl', 'Z'])],
                    ['重做', ShortcutKeys(['Ctrl', 'Y'])],
                ]) +
                ShortcutGroup('表格与列表', [
                    ['单元格间移动', ShortcutKeys(['Ctrl', ']']) + ' / ' + ShortcutKeys(['Ctrl', '['])],
                    ['列表缩进 / 减少缩进', ShortcutKeys(['Tab']) + ' / ' + ShortcutKeys(['Shift', 'Tab'])],
                    ['段内换行', ShortcutKeys(['Shift', 'Enter'])],
                ]) +
                '<div class="md-shortcut-note">' +
                    'Ctrl+F / Ctrl+H 在笔记模式作用于当前笔记，在本地文件模式作用于当前文件。按 F1 可再次打开本提示。' +
                '</div>' +
            '</div>';
        MyModal.Info(html, '快捷键提示', 680, null);
    }

    function EscapeHtml(str){
        return String(str == null ? '' : str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    // 源码编辑弹框的可见行数：按窗口高度尽量铺满（预留标题、标签、按钮与外边距）
    function GetSourcePromptRows(){
        const avail = window.innerHeight - 320;
        return Math.max(14, Math.min(60, Math.floor(avail / 18)));
    }

    // 复用全局确认框做小型表单输入（应用内没有独立 Prompt）
    function ShowPrompt(title, fields, onOk){
        // 源码类弹框（HTML / Mermaid）内容多，尽量铺满窗口，方便编辑长文本
        const codeMode = fields.some(function(f){ return f.type === 'textarea' && f.lineNumbers; });
        const codeRows = GetSourcePromptRows();
        const width = codeMode ? Math.max(640, Math.min(1200, window.innerWidth - 180)) : 480;
        let html = '<div class="md-prompt-form">';
        fields.forEach(function(f){
            html += '<div class="md-prompt-row">';
            html += '<label for="' + f.id + '">' + EscapeHtml(f.label) + '</label>';
            if(f.type === 'textarea'){
                const lineNumbers = !!f.lineNumbers;
                if(lineNumbers){ html += '<div class="md-prompt-code">'; }
                html += '<textarea class="form-control md-prompt-textarea" id="' + f.id + '"';
                html += ' rows="' + (lineNumbers ? codeRows : (f.rows || 8)) + '"';
                if(lineNumbers){ html += ' wrap="off"'; }
                if(f.placeholder){ html += ' placeholder="' + EscapeHtml(f.placeholder) + '"'; }
                html += ' spellcheck="false">' + EscapeHtml(f.value || '') + '</textarea>';
                if(lineNumbers){
                    html += '<div class="md-prompt-linenos" aria-hidden="true"><pre></pre></div>';
                    html += '</div>';
                }
            }else{
                html += '<input class="form-control" type="' + (f.type || 'text') + '" id="' + f.id + '"';
                html += ' value="' + EscapeHtml(f.value || '') + '"';
                if(f.placeholder){ html += ' placeholder="' + EscapeHtml(f.placeholder) + '"'; }
                if(f.min != null){ html += ' min="' + f.min + '"'; }
                if(f.max != null){ html += ' max="' + f.max + '"'; }
                html += '>';
            }
            html += '</div>';
        });
        html += '</div>';

        // 高度传 null：按表单内容自适应，避免固定 100px 时第二个输入框被裁掉
        MyModal.Confirm(html, function(){
            const values = {};
            fields.forEach(function(f){
                values[f.id] = $('#' + f.id).val();
            });
            $('#my-confirm').modal('hide');
            onOk(values);
        }, null, null, title, width, null);

        setTimeout(function(){
            const first = fields[0];
            if(first){ $('#' + first.id).focus().select(); }
            // 单行输入框内按 Enter 直接确认；多行文本保留换行
            fields.forEach(function(f){
                if(f.type === 'textarea'){
                    if(f.lineNumbers){ InitPromptLineNumbers(f.id); }
                    return;
                }
                $('#' + f.id).on('keydown', function(e){
                    if(e.keyCode === 13){
                        e.preventDefault();
                        $('#my-confirm-ok').trigger('click');
                    }
                });
            });
        }, 300);
    }

    // 多行源码输入框的行号列：显示行号并跟随纵向滚动（不支持自动折行）
    function InitPromptLineNumbers(id){
        const ta = document.getElementById(id);
        if(!ta){ return; }
        const wrap = ta.closest('.md-prompt-code');
        const gutter = wrap ? wrap.querySelector('.md-prompt-linenos') : null;
        const pre = gutter ? gutter.querySelector('pre') : null;
        if(!gutter || !pre){ return; }
        function refresh(){
            const lines = String(ta.value || '').split('\n').length;
            const nums = [];
            for(let i = 1; i <= lines; i++){ nums.push(i); }
            pre.textContent = nums.join('\n');
            // 行号列宽度随位数变化；行号列占据输入框左侧留白，输入框不会压到行号下方
            // （横向滚动时文字也不会滑进行号列）
            const width = Math.max(34, String(lines).length * 9 + 16);
            gutter.style.width = width + 'px';
            wrap.style.paddingLeft = width + 'px';
            gutter.scrollTop = ta.scrollTop;
        }
        ta.addEventListener('input', refresh);
        ta.addEventListener('scroll', function(){ gutter.scrollTop = ta.scrollTop; });
        refresh();
    }

    function InsertTableCustom(){
        ShowPrompt('插入表格', [
            { id: 'md-table-rows', label: '行数（含表头）', value: '3', type: 'number', min: 2, max: MAX_ROWS },
            { id: 'md-table-cols', label: '列数', value: '3', type: 'number', min: 1, max: MAX_COLS },
        ], function(values){
            let rows = parseInt(values['md-table-rows'], 10);
            let cols = parseInt(values['md-table-cols'], 10);
            if(isNaN(rows)){ rows = 3; }
            if(isNaN(cols)){ cols = 3; }
            rows = Math.max(2, Math.min(MAX_ROWS, rows));
            cols = Math.max(1, Math.min(MAX_COLS, cols));
            InsertTable(rows, cols);
        });
    }

    let image_input = null;
    function PickLocalImage(){
        if(!image_input){
            image_input = $('<input type="file" accept="image/*" style="display:none">');
            image_input.on('change', function(){
                const file = this.files && this.files[0];
                this.value = '';
                if(!file){ return; }
                const url = URL.createObjectURL(file);
                InsertImage(url);
            });
            $('body').append(image_input);
        }
        image_input[0].click();
    }

    function SelectionHasLink(view){
        const sel = view.state.selection;
        const type = view.state.schema.marks.link;
        if(!type || sel.empty){ return false; }
        return view.state.doc.rangeHasMark(sel.from, sel.to, type);
    }

    function InsertLink(){
        const view = GetView();
        if(!view || !IsEditable()){ return; }
        const selected = view.state.selection.empty ? '' : view.state.doc.textBetween(view.state.selection.from, view.state.selection.to, ' ');

        const fields = [
            { id: 'md-link-url', label: '链接地址', value: 'https://', placeholder: 'https://example.com' },
        ];
        if(!selected){
            fields.push({ id: 'md-link-text', label: '链接文字', value: '', placeholder: '留空则使用链接地址' });
        }

        ShowPrompt('插入链接', fields, function(values){
            const href = String(values['md-link-url'] || '').trim();
            if(!href){ return; }
            const view2 = GetView();
            if(!view2){ return; }
            if(!view2.state.selection.empty){
                // 已有选区：已有链接则更新地址，否则添加链接标记
                const name = SelectionHasLink(view2) ? 'updateLink' : 'toggleLink';
                if(!RunCommand(name, { href: href, title: '' })){
                    ToastError('当前位置无法插入链接');
                }
                return;
            }
            // 光标：先插入链接文字并选中，再套用 Milkdown 的链接命令
            const text = String(values['md-link-text'] || '').trim() || href;
            const from = view2.state.selection.from;
            const Sel = view2.state.selection.constructor;
            let tr = view2.state.tr.insertText(text, from);
            tr = tr.setSelection(Sel.create(tr.doc, from, from + text.length));
            view2.dispatch(tr);
            if(!RunCommand('toggleLink', { href: href, title: '' })){
                ToastError('当前位置无法插入链接');
            }
        });
    }

    // ===== 块级 HTML / 行内 HTML 图片 / Mermaid 图表：源码编辑 =====
    const SOURCE_NODE_META = {
        html_block: {
            title: '编辑 HTML 源码',
            menu: '编辑 HTML 源码…',
            label: '原始 HTML（保存时写入 Markdown，留空将删除该节点）',
        },
        html_img: {
            title: '编辑 HTML 源码',
            menu: '编辑 HTML 源码…',
            label: '原始 HTML（保存时写入 Markdown，留空将删除该节点）',
        },
        html_inline: {
            title: '编辑 HTML 源码',
            menu: '编辑 HTML 源码…',
            label: '原始 HTML（保存时写入 Markdown，留空将删除该节点）',
        },
        mermaid_block: {
            title: '编辑 Mermaid 源码',
            menu: '编辑 Mermaid 源码…',
            label: 'Mermaid 代码（保存时写入 Markdown，留空将删除该图表）',
        },
    };
    const SOURCE_NODE_NAMES = Object.keys(SOURCE_NODE_META);
    const SOURCE_SELECTOR = '[data-type="sn-html-block"], [data-type="sn-html-img"], [data-type="sn-html-inline"], [data-type="sn-mermaid-block"]';

    // 找出当前选区或右键位置对应的源码原子节点
    function FindSourceNodeAt(view, e){
        if(!view){ return null; }
        const sel = view.state.selection;
        const selNode = sel.node;
        if(selNode && SOURCE_NODE_NAMES.indexOf(selNode.type.name) >= 0){
            return { pos: sel.from, node: selNode };
        }
        let el = null;
        if(e && e.target && e.target.closest){
            el = e.target.closest(SOURCE_SELECTOR);
        }
        if(!el || !view.dom.contains(el)){ return null; }
        let pos = -1;
        try{ pos = view.posAtDOM(el, 0); }catch(err){ pos = -1; }
        if(pos < 0){ return null; }
        const node = view.state.doc.nodeAt(pos);
        if(!node || SOURCE_NODE_NAMES.indexOf(node.type.name) < 0){ return null; }
        return { pos: pos, node: node };
    }

    function EditSourceNode(target){
        if(!target || !IsEditable()){ return; }
        const meta = SOURCE_NODE_META[target.node.type.name];
        if(!meta){ return; }
        ShowPrompt(meta.title, [
            {
                id: 'md-source-src',
                label: meta.label,
                type: 'textarea',
                rows: 12,
                lineNumbers: true,
                value: target.node.attrs.value || '',
            },
        ], function(values){
            const view = GetView();
            if(!view){ return; }
            // 弹框期间文档可能已变化，按位置重新取节点并校验类型
            const node = view.state.doc.nodeAt(target.pos);
            if(!node || SOURCE_NODE_NAMES.indexOf(node.type.name) < 0){ return; }
            const value = String(values['md-source-src'] == null ? '' : values['md-source-src']);
            let tr = view.state.tr;
            if(!value.trim()){
                tr = tr.delete(target.pos, target.pos + node.nodeSize);
            }else{
                tr = tr.setNodeMarkup(target.pos, undefined, Object.assign({}, node.attrs, { value: value }));
            }
            view.dispatch(tr);
            FocusView(view);
        });
    }

    function BuildItems(e){
        const readonly = !IsEditable();
        // 光标/右键落在块级 HTML、行内 HTML 图片或 Mermaid 图表上时，提供源码编辑入口
        const sourceTarget = FindSourceNodeAt(GetView(), e);
        const sourceMeta = sourceTarget ? SOURCE_NODE_META[sourceTarget.node.type.name] : null;

        function tableItem(label, rows, cols){
            return {
                name: label,
                disabled: readonly,
                callback: function(){ InsertTable(rows, cols); },
            };
        }

        return {
            insertImage: {
                name: '插入图片…',
                disabled: readonly,
                callback: function(){ PickLocalImage(); },
            },
            insertTable: {
                name: '插入表格',
                disabled: readonly,
                items: {
                    t22: tableItem('2 × 2', 2, 2),
                    t33: tableItem('3 × 3', 3, 3),
                    t44: tableItem('4 × 4', 4, 4),
                    t55: tableItem('5 × 5', 5, 5),
                    sep: { type: 'cm_seperator' },
                    custom: {
                        name: '自定义…',
                        disabled: readonly,
                        callback: function(){ InsertTableCustom(); },
                    },
                },
            },
            insertLink: {
                name: '插入链接…',
                disabled: readonly,
                callback: function(){ InsertLink(); },
            },
            sep1: { type: 'cm_seperator' },
            heading: {
                name: '标题',
                disabled: readonly,
                items: {
                    h1: {
                        ...MenuName('一级标题', 'Ctrl+1'),
                        disabled: readonly,
                        callback: function(){ SetHeading(1); },
                    },
                    h2: {
                        ...MenuName('二级标题', 'Ctrl+2'),
                        disabled: readonly,
                        callback: function(){ SetHeading(2); },
                    },
                    h3: {
                        ...MenuName('三级标题', 'Ctrl+3'),
                        disabled: readonly,
                        callback: function(){ SetHeading(3); },
                    },
                    paragraph: {
                        ...MenuName('正文', 'Ctrl+0'),
                        disabled: readonly,
                        callback: function(){ SetParagraph(); },
                    },
                },
            },
            list: {
                name: '列表',
                disabled: readonly,
                items: {
                    bullet: {
                        ...MenuName('无序列表', 'Ctrl+8'),
                        disabled: readonly,
                        callback: function(){ WrapInList('bullet_list'); },
                    },
                    ordered: {
                        ...MenuName('有序列表', 'Ctrl+7'),
                        disabled: readonly,
                        callback: function(){ WrapInList('ordered_list'); },
                    },
                },
            },
            quote: {
                ...MenuName('引用', 'Ctrl+Shift+B'),
                disabled: readonly,
                callback: function(){ WrapInQuote(); },
            },
            codeBlock: {
                ...MenuName('代码块', 'Ctrl+Alt+C'),
                disabled: readonly,
                callback: function(){ SetCodeBlock(); },
            },
            hr: {
                name: '分割线',
                disabled: readonly,
                callback: function(){ InsertHr(); },
            },
            ...(sourceTarget && sourceMeta ? {
                editSource: {
                    name: sourceMeta.menu,
                    callback: function(){ EditSourceNode(sourceTarget); },
                },
            } : {}),
            sep2: { type: 'cm_seperator' },
            switchText: {
                name: '切换为文本编辑模式',
                callback: function(){ SwitchMdEditor(); },
            },
            shortcuts: {
                ...MenuName('快捷键提示…', 'F1'),
                callback: function(){ OpenShortcuts(); },
            },
        };
    }

    function Init(){
        if(!$.contextMenu){ return; }
        $.contextMenu({
            selector: MENU_SELECTOR,
            className: 'md-context-menu',
            build: function($trigger, e){
                if(!md_editor_state.shown || !GetView()){ return false; }
                if($(e.target).closest(EXCLUDE_SELECTOR).length){ return false; }
                SyncSelection(e);
                if(!IsEditable()){
                    return {
                        items: {
                            editMode: {
                                name: '进入编辑模式',
                                callback: function(){ SetFileReadonly(false); },
                            },
                            sep: { type: 'cm_seperator' },
                            switchText: {
                                name: '切换为文本编辑模式',
                                callback: function(){ SwitchMdEditor(); },
                            },
                            shortcuts: {
                                ...MenuName('快捷键提示…', 'F1'),
                                callback: function(){ OpenShortcuts(); },
                            },
                        },
                    };
                }
                return { items: BuildItems(e) };
            },
        });

        // 文本编辑模式（#last-note）右键菜单：提供切回 Markdown 模式入口
        $.contextMenu({
            selector: '#last-note',
            className: 'md-context-menu md-text-context-menu',
            build: function($trigger, e){
                if(md_editor_state.shown){ return false; }
                SyncTextareaCaret(e);
                return {
                    items: {
                        switchMd: {
                            name: '切换为 Markdown 模式',
                            callback: function(){ SwitchMdEditor(); },
                        },
                    },
                };
            },
        });

        // 双击块级 HTML / 行内 HTML 图片 / Mermaid 图表：直接打开源码编辑弹框（与右键“编辑源码…”一致）
        $(document).on('dblclick.md-context-source', MENU_SELECTOR, function(e){
            if(!md_editor_state.shown || !IsEditable()){ return; }
            const el = (e.target && e.target.closest)
                ? e.target.closest(SOURCE_SELECTOR)
                : null;
            if(!el || !this.contains(el)){ return; }
            const view = GetView();
            if(!view){ return; }
            let pos = -1;
            try{ pos = view.posAtDOM(el, 0); }catch(err){ pos = -1; }
            if(pos < 0){ return; }
            const node = view.state.doc.nodeAt(pos);
            if(!node || SOURCE_NODE_NAMES.indexOf(node.type.name) < 0){ return; }
            e.preventDefault();
            e.stopPropagation();
            if(window.SelectNodeAt){ SelectNodeAt(view, pos); }
            EditSourceNode({ pos: pos, node: node });
        });

        // F1 打开快捷键提示（仅 md 编辑器显示时）
        $(document).on('keydown.md-context-shortcuts', function(e){
            if(e.keyCode !== 112 || !md_editor_state.shown){ return; }
            if($('.modal.in').length){ return; }
            e.preventDefault();
            OpenShortcuts();
        });
    }

    // 供 Mermaid NodeView 的“编辑源码”按钮调用
    window.MdSourceEdit = {
        editMermaid: function(view, pos){
            if(!view){ return; }
            const node = view.state.doc.nodeAt(pos);
            if(!node || node.type.name !== 'mermaid_block'){ return; }
            EditSourceNode({ pos: pos, node: node });
        },
    };

    $(Init);
})();
