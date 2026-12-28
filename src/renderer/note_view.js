// 渲染进程：笔记显示、搜索结果显示与详情


function SaveAndUpdateNote(new_id = null){
    let content = GetCurModifyNoteContent();
    if(content == note_data.last_note.content){
        Info("数据未修改，无需保存");
        return;
    }
    Info('开始保存 ...');
    function GetTitle(content){
        let pos = content.indexOf('\n');
        return content.substr(0, pos == -1 ? content.length : pos)
    }
    if(new_id != null){
        // 修改当前并跳转到新笔记
        CallSys("save_and_up_note", {note:{
            id:note_data.last_note.id,
            name:GetTitle(content),
            content:content,
        }, new_note_id:new_id});
    }else{
        // 修改当前笔记
        CallSys("save_note", {
            id:note_data.last_note.id,
            name:GetTitle(content),
            content:content,
        });
    }
}


function ShwoResult(v){
    $("#search-res").empty();
    for (var i = 0; i <v.length; i++) {
        let new_item = $('<pre class="res-item"></pre>');
        new_item.text( v[i].str);
        new_item.attr('nid', v[i].id);
        new_item.attr('key', v[i].key.join('|'));
        new_item.attr('range', v[i].range);
        let item_div = $('<fieldset class="snippet-item"> <legend class="res-item-title">' + v[i].name + '</legend></fieldset>');
        item_div.append(new_item)
        $("#search-res").append(item_div);
    }
    ShowBoard("#search-res-board");

    $(".res-item").dblclick(function(e) {
        let item_dom = $(e.target);
        ShowDetail(item_dom.attr("nid"), item_dom.attr("key"), item_dom.attr("range"));
        // EditSearchDetail(item_dom.attr("nid"), item_dom.attr("range"));
    });

    // 创建右键菜单
    $.contextMenu({
        // define which elements trigger this menu
        selector: ".res-item",
        // define the elements of the menu
        items: {
            edit: { name: "编辑", callback: function(key, opt){
                EditSearchDetail($(this).attr("nid"), $(this).attr("range"));
            }},
            detail: { name: "查看详情", callback: function(key, opt){
                var item_dom = $(this);
                ShowDetail(item_dom.attr("nid"), item_dom.attr("key"), item_dom.attr("range"));
            }},
        }
    });

    // 关键字着色,对每个res-item元素进行关键字着色，关键字为key属性
    $(".res-item").each(function(index, ele_dom){
        let ele = $(ele_dom);
        let key = ele.attr('key').split('|');
        for(var cur_key of key) {
            ele.mark(cur_key, {
                className: "mark-highlight",
                separateWordSearch:false,
            });
        }
    });

    // 过长的结果在列表中折叠显示，保留完整内容并可展开/收起
    const RES_ITEM_COLLAPSE_HEIGHT = 500;
    $(".res-item").each(function(){
        let el = $(this);
        if(this.scrollHeight <= RES_ITEM_COLLAPSE_HEIGHT){ return; }
        // 折叠时滚动到第一个高亮关键词附近，避免关键词在长段落中被折叠隐藏
        const ScrollToFirstMatch = function(){
            let pre = el[0];
            let mark = pre.querySelector('mark');
            if(!mark){ pre.scrollTop = 0; return; }
            let range = document.createRange();
            range.selectNodeContents(mark);
            let top = range.getBoundingClientRect().top - pre.getBoundingClientRect().top + pre.scrollTop;
            pre.scrollTop = Math.max(0, top - 120);
        };
        el.addClass('res-item-collapsed');
        let toggle = $('<a href="javascript:void(0)" class="res-item-toggle">展开全部</a>');
        toggle.on('click', function(e){
            e.preventDefault();
            e.stopPropagation();
            let collapsed = !el.hasClass('res-item-collapsed');
            el.toggleClass('res-item-collapsed', collapsed).toggleClass('res-item-expanded', !collapsed);
            $(this).text(collapsed ? '展开全部' : '收起');
            if(collapsed){
                requestAnimationFrame(ScrollToFirstMatch);
            }else{
                requestAnimationFrame(function(){ el[0].scrollTop = 0; });
            }
        });
        el.closest('fieldset').append(toggle);
        ScrollToFirstMatch();
    });

    Info("已更新" + v.length + "条搜索结果");
}

// 首次打开及后续保存后更新界面显示数据
function UpdateLastNote(v){
    // 数据更新必须放在最前面，否则md编辑器打开会报异常
    note_data.last_note = v;
    var last_note_ele = $("#last-note");
    $("#last-note-title").text(v.name);
    last_note_ele.val(v.content)

    // 字体类型切换需在行号测量前完成，否则测量使用旧字体导致折行不准
    if(v.name[0] == '#'){
        // 设置字体为等宽字体
        last_note_ele.addClass('equal-width-font');
    }else{
        // 设置字体为默认字体
        last_note_ele.removeClass('equal-width-font');
    }

    // 同步左侧行号列
    // 大笔记的全量折行测量需模拟排版、较耗时，延后到首帧渲染后空闲时执行：
    // 先让笔记文本显示出来，行号列稍后跟上（完成后再补一次滚动同步对齐）。
    // 延迟执行时读取当前文本而非快照，期间若有编辑/模式切换也能测量到最新内容
    if(v.content && v.content.length > 50000){
        var run_gutter = function(){
            UpdateLastNoteGutter($("#last-note").val());
            $("#last-note").trigger('scroll');
        };
        if(window.requestIdleCallback){
            requestIdleCallback(run_gutter, {timeout: 500});
        }else{
            setTimeout(run_gutter, 50);
        }
    }else{
        UpdateLastNoteGutter(v.content);
        // 触发滚动同步
        $("#last-note").trigger('scroll');
    }

    // 根据文件标题自动确定编辑器类型
    if(note_data.first_open){
        // 首次打开时的逻辑
        // 文件加载或切换时如果当前标题以#开头则切换到md模式
        if(v.name[0] == '#'){
            ShowMdEditor();
            // 设置一定延时后重置界面大小，避免md还未初始化就绪
            setTimeout(InitSize, 1000);
        }else{
            // 文件加载或切换时如果当前标题不以#开头则切换到非md模式
            if(md_editor_state.shown){
                // 由于md中的文本有可能被自动格式化，因此不能更新到#last-note
                HideMdEditor(false);
            }
            InitSize();
        }
    }else{
        // 软件已打开，只是更新数据时的逻辑
        // 如果是md模式则重建编辑器以更新内容（#last-note 已在上面更新为 v.content）
        if(md_editor_state.shown){
            ShowMdEditor();
        }
    }

    // 触发input
    TriggerNoteInput();

    if(note_data.last_note_range){
        // 跳转到指定位置
        setTimeout(()=>{
            MyScroll.ToTextareaPosition('#last-note', note_data.last_note_range[0]);
            note_data.last_note_range = null;
        }, 300);
    }else{
        // 默认滚动到文件末尾
        if(note_data.first_open){
            // 大文本布局是渐进完成的，且行号列渲染会改变文本区宽度使内容重新换行，
            // 滚动后scrollHeight仍会增长，需监测并补滚至布局稳定
            var scroll_to_end = function(){
                last_note_ele.animate({scrollTop: last_note_ele.prop("scrollHeight") + 'px'}, 200, function(){
                    // 动画完成后重新同步行号滚动（animate 不触发 scroll 事件）
                    $("#last-note").trigger('scroll');
                });
            };
            scroll_to_end();
            var prev_h = last_note_ele.prop("scrollHeight");
            var watch_growth = function(left){
                var h = last_note_ele.prop("scrollHeight");
                if(h > prev_h + 5){
                    prev_h = h;
                    scroll_to_end();
                }
                if(left > 0) setTimeout(function(){ watch_growth(left - 1); }, 250);
            };
            setTimeout(function(){ watch_growth(7); }, 300);
            note_data.first_open = false;
        }
    }

    $("#edit-flag").removeClass('visible');
    Info("已重新加载《" + v.name + "》");
}

var detail_data = {};
async function ShowDetail(note_id, key, range){
    CallSys("get-note-detail", note_id);
    detail_data.key = key.split('|');
    detail_data.range = range.split(',');
    ShowBoard("#res-detail-board");
}

function UpdateDetail(title, nid, content){
    $('#res-detail').prop('title', title)
    $('#res-detail').attr('nid', nid)
    $('#res-detail').attr('range', detail_data.range)
    $('#res-detail').text(content)

    // 跳转到指定位置
    setTimeout(()=>{ 
        MyScroll.ScrollToTextPosition('#res-detail', detail_data.range[0], detail_data.range[1], false);

        // 关键字着色
        for(var cur_key of detail_data.key) {
            $("#res-detail").mark(cur_key, {
                className: "mark-highlight",
                separateWordSearch:false,
            });
        }
    }, 200);
}

function GetCurModifyNoteContent(){
    // 只读文件模式：md编辑器可能已自动格式化内容，直接返回保存的原始内容，避免误报"变更"
    if(GetFileReadonly()){
        return $("#last-note").val();
    }
    if (md_editor_state.shown && md_editor_state.crepe){
        try {
            // 编辑器内图片仍是 blob 临时链接，导出前统一现实化为持久链接（base64/相对路径），
            // 避免 blob 反向覆盖 #last-note 与已保存内容；GetMdEditorMarkdown 同时还原 frontmatter
            return RealizeCacheOnString(GetMdEditorMarkdown());
        } catch (error) {
            //ShowError("get md editor error, " + error);
            return $("#last-note").val();
        }
    }else{
        return $("#last-note").val();
    }
}

function IsLastModify(){
    if(file_data.mode){
        let f = CurFile();
        return f ? (GetCurModifyNoteContent() != f.content) : false;
    }
    return GetCurModifyNoteContent() != note_data.last_note.content;
}

async function EditSearchDetail(detail_id, range = null){
    function LoadAndJupmToNote(note_id, range){
        if(range != null){
            note_data.last_note_range = range.split(',');
        }
    
        HideMdEditor(false);
        // 拉取最新的note进行编辑
        CallSys('get-last-note', note_id)
    
        ShowBoard('#last-note-board');
    }

    if(IsLastModify()){
        MyModal.Confirm("笔记内容本地变更尚未保存，是否保存后跳转（取消按钮表示既不保存也不跳转）？", function(){
            // 保存last note并拉取选中的笔记
            SaveAndUpdateNote(detail_id);
            LoadAndJupmToNote(detail_id, range);
        }, function(){
            Info("需要保存修改内容后才能进行新内容编辑，已取消进入新内容编辑");
        },{ text:"丢弃变更", fun:function(){
            Info("已丢弃当前笔记变更");
            LoadAndJupmToNote(detail_id, range);
        }});
    }else{
        LoadAndJupmToNote(detail_id, range);
    }
}

function InitSize(){
    if(file_data.mode){
        // 文件模式无搜索区，编辑区更高（顶部只保留 body 的 10px 间距）
        $(".board").css('height', ($(window).height() - 41) + 'px');
    }else{
        $(".board").css('height', ($(window).height() - 98) + 'px');
    }
    $("#res-detail").css('max-height', ($(window).height() - 120) + 'px');
    // 如果为md编辑器模式则重置md编辑器大小
    if(md_editor_state.shown){
        // 当前内容同步到textarea后重建，以应用新的高度；'self'保持重建前的浏览位置
        $("#last-note").val(GetCurModifyNoteContent());
        ShowMdEditor('self');
    }
    // 同步左侧各列位置（导航栏高度可能随标签换行变化）
    ApplySideColumns();
}

// 触发last-note input事件，以设置edit-flag的显示状态等
function TriggerNoteInput(){
    // 设置1秒定时器，防止频繁触发input事件
    MyTimer.Debounce(()=>{
        $("#last-note").trigger('input');
    }, 500, 'triggrt-input')();
}
