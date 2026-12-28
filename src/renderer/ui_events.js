// 渲染进程：界面初始化与事件绑定


// 拷贝文字到剪贴板，支持多行文本
function CopyText(text){
    if(navigator.clipboard){
        navigator.clipboard.writeText(text).then(function() {
            MyModal.Alert("已拷贝"+text.length+"字符到剪贴板");
        }, function() {
            MyModal.Alert("拷贝失败");
        });
        return;
    }else{
        // 效果不稳定，有时候会拷贝失败
        // 创建一个textarea元素
        var textarea = document.createElement('textarea');
        // 设置textarea的内容为需要拷贝的文本内容
        textarea.value = text;
        // 将textarea元素添加到body中
        document.body.appendChild(textarea);
        // 选中textarea中的文本
        textarea.select();
        // 执行拷贝操作
        if(document.execCommand('copy')){
            MyModal.Alert("已拷贝"+text.length+"字符到剪贴板");
        }else{
            MyModal.Alert("拷贝失败");
        }
        // 将textarea元素从body中移除
        document.body.removeChild(textarea)
    }
}


// 鼠标悬停编辑器内链接时，在底部信息栏显示链接的实际地址；
// 移开鼠标后保留内容，便于选择复制
function InitLinkHrefPreview(){
    document.addEventListener('mouseover', function(e){
        let a = e.target && e.target.closest ? e.target.closest('#md-editor .ProseMirror a[href]') : null;
        if(!a){ return; }
        let href = (a.getAttribute('href') || '').trim();
        if(!href){ return; }
        SetBottomInfo(href);
    });
}

$(function(){
    // 从后台获取初始数据，并初始化界面
    CallSys('get-last-note')
    // 请求MD配置（符号类经__MD_CFG即时生效，Latex/目录在返回后应用）
    CallSys('md-config-get')
    // 请求界面字体设置（html 上已有默认属性，返回后按配置覆盖）
    CallSys('ui-config-get')
    // 请求diff面板设置（比对模式、过滤正则、是否只显示变更行）
    CallSys('diff-config-get')
    // 初始化MD目录宽度拖拽
    InitTocResizer()
    // 初始化文件树宽度拖拽
    InitTreeResizer()
    // 初始化字体可用性检测（未安装的字体在设置弹框中置灰）
    RefreshUiFontAvailability()
    // 鼠标悬停编辑器内链接时显示实际地址
    InitLinkHrefPreview()

    // #search-param-content的checkbox选中时设置toggle背景色
    $("#search-param-content input[type='checkbox']").change(function(){
        // 有任何一个checkbox被选中时设置边框橘色发光
        if($("#search-param-content input[type='checkbox']:checked").length > 0){
            $("#search-param-toggle").css("background-color", "#f7f7f7");
        }else{
            $("#search-param-toggle").css('background-color', '');
        }
    });

    $("#search-param-toggle").click(()=>{
        // 切换 #search-param-content 的显示状态
        $("#search-param-content").toggle();
    });
    // 当不在#search-param-content区域时隐藏
    $("#search-param-content").hover(()=>{}, ()=>{
        $("#search-param-content").hide();
    });

    $("#md-cfg-save-btn").click(function(){
        SaveMdConfig();
    });

    // 字体设置弹框：下拉/单选变化时实时刷新预览
    $("#ui-cfg-font-family").change(function(){
        UpdateUiConfigPreview();
        UpdateUiFontHint();
    });
    $("input[name='ui-cfg-font-size']").change(function(){
        UpdateUiConfigPreview();
    });
    $("#ui-cfg-reset-btn").click(function(){
        ResetUiConfigForm();
    });
    $("#ui-cfg-save-btn").click(function(){
        SaveUiConfig();
    });

    $("#search-btn").click(()=>{
        let key = $("#search-input").val();
        let key_trim = key.trim();
        let check_key = key_trim.startsWith(':') ? key_trim.substring(1).trim() : key_trim;
        if(check_key.length < 1){
            Info("搜索内容不能为空");
            return;
        }
        if($("#search-use-reg").prop("checked")){
            try{
                new RegExp(check_key.replace(/\s+/g, '.*'), 'ig');
            }catch(e){
                Info("正则表达式无效: " + e.message);
                return;
            }
        }
        Info("开始搜索 ...");
        CallSys('search', { 
            key:key, 
            cur_note_flag:$("#search-cur-page").prop("checked"), 
            use_reg:$("#search-use-reg").prop("checked"), 
            id:note_data.last_note.id
        });
    });

    /* if  input enter then call #search-btn click */
    $('#search-input').bind('keyup', function(event) {
        if (event.keyCode == '13') {
            var input = $(event.target);
            //处理按回车键后的逻辑
            if(input.val() != ""){
                $("#search-btn").click();
            }else{
                // 搜索字符串为空时展示编辑界面
                ShowBoard('#last-note-board');
            }
        }
    });
    // 点击时自动选中搜索框
    $('#search-input').focus((e)=>{
        let input = $(e.target);
        if(input.val() != ""){
            input.select();
        }
    });

    // 快捷键
    $('body').bind('keydown', function(event) {
        if((event.ctrlKey || event.metaKey)){
            if(event.keyCode == 83){
                // ctrl + s 保存
                if(file_data.mode){
                    SaveCurLocalFile();
                }else{
                    SaveAndUpdateNote();
                }
            }else if(event.keyCode == 70){
                // ctrl + f：笔记模式聚焦全局搜索；本地文件模式打开浮动查找框
                if(file_data.mode){
                    if(window.FindBox){ FindBox.open(); }
                    event.preventDefault();
                }else{
                    $("#search-input").focus();
                }
            }else if(event.keyCode == 72){
                // ctrl + h 替换
                if(file_data.mode){
                    $("#file-replace-btn").click();
                }else{
                    $("#note-replace-btn").click();
                }
            }
        }
    });
    // 快捷键

    // TODO: test
    //ShowBoard("#res-detail-board");

    $("#search-close-btn").click(function(){
        ShowBoard('#last-note-board');
    });

    $("#search-detail-close-btn").click(function(){
        ShowBoard('#search-res-board');
    });

    $("#search-detail-edit-btn").click(function(){
        EditSearchDetail($('#res-detail').attr('nid'), $("#res-detail").attr("range"));
    });

    $("#res-detail").dblclick(function(e) {
        EditSearchDetail($('#res-detail').attr('nid'), $("#res-detail").attr("range"));
    });

    $("#search-detail-home-btn").click(()=>{
        ShowBoard('#last-note-board');
    });

    // 处理默认笔记标题中的家图标点击事件
    $("#default-note-title-btn").click(function(){
        // 请求后台获取默认笔记ID
        CallSys('show-default-note', null);
    });

    $("#add-note-btn").click(()=>{
        if(IsLastModify()){
            MyModal.Alert("笔记已被修改，请先保存");
            return;
        }

        UpdateLastNote({id:-1, name:"新笔记", content:""});
    });

    $('#diff-note-btn').click(()=>{
        if(!IsLastModify()){
            MyModal.Alert('没有变更');
            return;
        }
        ShowDiff(note_data.last_note.content, GetCurModifyNoteContent());
    });

    $("#md-mode-btn").click(()=>{
        SwitchMdEditor();
    });

    $("#last-note").on('input', MyTimer.Debounce(()=>{
        var cur = $("#last-note").val();
        // 文本模式下内容变化时同步行号列（md模式下编辑区隐藏，行号不可见无需更新）
        if(!md_editor_state.shown){
            UpdateLastNoteGutter(cur);
        }
        if(file_data.mode){
            // 文件模式：同步working缓存并更新tab上的修改标记（只读模式不更新，避免误报）
            let f = CurFile();
            if(f){
                if(!file_data.readonly){
                    f.working = cur;
                    RenderFileTabs();
                }
            }
        }else if(IsLastModify()){
            $("#edit-flag").addClass('visible');
        }else{
            $("#edit-flag").removeClass('visible');
        }
    }, 200));

    // 文本滚动时同步行号滚动
    $("#last-note").on('scroll', function(){
        var gt = $("#last-note-gutter");
        gt.scrollTop($(this).scrollTop());
    });

    $("#last-note").keydown(function(e){
        // 笔记编辑特殊处理
        // last-note输入tab键时对选择的文本进行缩进处理
        if(e.keyCode == 9){
            if(e.shiftKey){
                // shift + tab时取消缩进
                e.preventDefault();
                var start = this.selectionStart;
                var end = this.selectionEnd;
                var selected = window.getSelection().toString();
                let indentedText = selected.split('\n').map(line => {
                    if (line.length >= 4 && line.substring(0, 4) == '    '){
                        return line.substring(4);
                    }else{
                        return line;
                    }
                }).join('\n');  
                var $this = $(this);
                var pre_value = $this.val();
                $this.val(pre_value.substring(0, start) + indentedText + pre_value.substring(end));
                // 重新设置选择的文本位置
                this.selectionStart = start;
                this.selectionEnd = start + indentedText.length;
            }else{
                // tab时缩进
                e.preventDefault();
                var start = this.selectionStart;
                var end = this.selectionEnd;
                var $this = $(this);
                var pre_value = $this.val();
                if(start == end){
                    // 没有选择文本时直接插入4个空格
                    $this.val(pre_value.substring(0, start) + '    ' + pre_value.substring(end));
                    // 重新设置选择的文本位置
                    this.selectionStart = start + 4;
                    this.selectionEnd = start + 4;
                }else{
                    var selected = window.getSelection().toString();
                    let indentedText = selected.split('\n').map(line => {
                        if (line.length > 0){
                            return '    ' + line;
                        }else{
                            return line;
                        }
                    }).join('\n');  
                    $this.val(pre_value.substring(0, start) + indentedText + pre_value.substring(end));
                    // 重新设置选择的文本位置
                    this.selectionStart = start;
                    this.selectionEnd = start + indentedText.length;
                }
            }
            // 触发input事件
            $(this).trigger('input');
        }
    });


    $("#note-his-btn").click(function(){
        CallSys("get_history_notes", note_data.last_note.id);
    });

    // 编辑器内容查找并替换（笔记与本地文件共用）
    function ShowReplaceDialog(){
        // 弹框输入替换内容
        // 生成替换的原始值及目标值输入框的html代码
        var replace_html=`
        <div class="form-group">
            <input type="text" class="form-control" id="noteeditor-replace-from" placeholder="原始值(正则表达式)">
        </div>
        <div class="form-group">
            <input type="text" class="form-control" id="noteeditor-replace-to" placeholder="目标值">
        </div>
        `
        MyModal.Alert(replace_html, function(){
            if($("#noteeditor-replace-from").length < 1 || $("#noteeditor-replace-to").length < 1){
                Info("替换内容不能为空");
                return;
            }
            var from_reg = new RegExp($("#noteeditor-replace-from").val(), 'g');
            var to_str = $("#noteeditor-replace-to").val();
            // 替换当前编辑器内容（md模式取md编辑器内容）
            var new_str = GetCurModifyNoteContent().replace(from_reg, to_str);
            $("#last-note").val(new_str);
            if(md_editor_state.shown){
                // 重建Crepe以反映替换结果
                ShowMdEditor();
            }
            // 替换后触发last note input事件
            TriggerNoteInput();
        }, 600, 120, "请输入查找并替换内容");
        // 设置500ms延时后自动聚焦，留出渲染时间
        setTimeout(()=>{
            $("#noteeditor-replace-from").focus();
        }, 500);
    }

    $("#note-replace-btn").click(function(){
        ShowReplaceDialog();
    });

    $("#file-replace-btn").click(function(){
        if(GetFileReadonly()){
            Info("当前为只读模式，已禁用查找替换");
            return;
        }
        if(!CurFile()){
            MyModal.Alert("没有打开的文件");
            return;
        }
        ShowReplaceDialog();
    });

    // 打开本地md文件
    $("#open-file-btn").click(function(){
        OpenLocalFileDialog();
    });

    $("#file-open-btn").click(function(){
        OpenLocalFileDialog();
    });

    // 文件树展开/收起（边框中间的伸缩开关）
    $("#file-tree-toggle-btn").click(function(){
        ToggleFileTree();
    });

    // 章节大纲展开/收起（边框中间的伸缩开关）
    $("#md-toc-toggle-btn").click(function(){
        ToggleMdToc();
    });

    // 本地文件只读/编辑模式切换
    $("#file-lock-btn").click(function(){
        ToggleFileReadonly();
    });

    // 新建本地md文件
    $("#file-new-btn").click(function(){
        if(GetFileReadonly()){
            Info("当前为只读模式，已禁用新建文件");
            return;
        }
        CallSys('new-file-dialog', '');
    });

    // 本地文件查看变更
    $("#file-diff-btn").click(function(){
        if(GetFileReadonly()){
            Info("当前为只读模式，已禁用查看变更");
            return;
        }
        let f = CurFile();
        if(!f) return;
        let cur = GetCurModifyNoteContent();
        if(cur == f.content){
            MyModal.Alert('没有变更');
            return;
        }
        ShowDiff(f.content, cur, '文件变更: ' + f.name);
    });

    // 本地文件md/文本模式切换
    $("#file-md-mode-btn").click(function(){
        SwitchMdEditor();
    });

    $("#last-note-title-btn").click(function(){
        // 点击标题时显示选择笔记界面
        CallSys("get_all_note_names");
    });
    
});

 // 当窗口大小变化时的操作
var _resizeRafId = null;
$(window).resize(function(){
    InitSize();
    if(_resizeRafId) cancelAnimationFrame(_resizeRafId);
    _resizeRafId = requestAnimationFrame(function(){
        UpdateLastNoteGutter($("#last-note").val());
        _resizeRafId = null;
    });
});
