// 渲染进程：左侧栏（文件树 + 大纲）宽度与布局


// ==================================================== 左侧栏：文件树 + 大纲（支持拖动调整宽度） ====================================================
let toc_width = 200;        // 当前目录宽度(px)，默认与CSS一致
let toc_shown = true;       // 目录列是否展开（默认展开）
const TOC_MIN_WIDTH = 200;  // 目录最小宽度（不低于默认宽度）
const TOC_MAX_WIDTH = 400;  // 目录最大宽度
let tree_width = 220;       // 文件树列宽度(px)
const TREE_MIN_WIDTH = 150; // 文件树最小宽度
const TREE_MAX_WIDTH = 400; // 文件树最大宽度
let tree_shown = true;      // 文件树列是否展开（默认展开）

// 应用左侧各列宽度与位置：文件树（可选）+ 大纲 + 编辑区
function ApplySideColumns(){
    let tw = (file_data.mode && tree_shown) ? tree_width : 0;
    let toc_w = (g_md_config.toc && toc_shown) ? toc_width : 0;
    let nav_h = GetNavTabsHeight();
    let board_h = $("#last-note-board").height() || 0;
    // 编辑区/文本区高度跟随页签栏实际高度（文件模式的页签栏更高，标签换行时还会变高）
    if(board_h > 0){
        if(md_editor_state.shown){
            $("#md-editor").css('height', (board_h - nav_h) + 'px');
        }
        if(file_data.mode){
            // +1 抵消 wrapper 的 margin-top:-1px，使其恰好铺到 board 底部
            $(".last-note-wrapper").css('height', (board_h - nav_h + 1) + 'px');
        }
    }
    if(!file_data.mode){
        // 笔记模式沿用 CSS 里的固定高度
        $(".last-note-wrapper").css('height', '');
    }
    // 文件树列
    $("#file-tree").css({ top: nav_h + 'px', width: tree_width + 'px' });
    $("#file-tree-resizer").css({ top: nav_h + 'px', left: tw + 'px' });
    // 伸缩开关：展开时贴在文件树右边界，收起时贴在最左侧
    $("#file-tree-toggle").css({ top: nav_h + 'px', left: (tree_shown ? tree_width : 0) + 'px' });
    // 大纲列右移文件树宽度
    $("#md-toc").css({ top: nav_h + 'px', left: tw + 'px', width: toc_width + 'px' });
    $("#md-toc-resizer").css({ top: nav_h + 'px', left: (tw + toc_width) + 'px' });
    // 目录伸缩开关：展开时贴在目录右边界，收起时贴在目录左边界
    $("#md-toc-toggle").css({ top: nav_h + 'px', left: (tw + toc_w) + 'px' });
    // md 编辑器右移两列（目录收起时只让出文件树宽度）
    $("#md-editor").css('margin-left', (tw + toc_w) + 'px');
    // 文本模式编辑区右移文件树宽度（大纲在文本模式隐藏）
    let wrapper = $(".last-note-wrapper");
    if(tw > 0){
        wrapper.css({ marginLeft: tw + 'px', width: 'calc(100% - ' + tw + 'px)' });
    }else{
        wrapper.css({ marginLeft: '0px', width: '100%' });
    }
}

// 应用目录宽度：同步目录侧栏、编辑器左移、拖拽手柄位置
function ApplyTocWidth(w){
    toc_width = w;
    ApplySideColumns();
}

// 初始化目录宽度拖拽：按住目录右边界手柄左右拖动调整
function InitTocResizer(){
    $("#md-toc-resizer").on('mousedown', function(e){
        e.preventDefault();
        let start_x = e.clientX;
        let start_w = toc_width;
        function OnMove(ev){
            let w = start_w + (ev.clientX - start_x);
            ApplyTocWidth(Math.max(TOC_MIN_WIDTH, Math.min(TOC_MAX_WIDTH, w)));
        }
        function OnUp(){
            $(document).off('mousemove', OnMove).off('mouseup', OnUp);
            $('body').removeClass('toc-resizing');
        }
        $(document).on('mousemove', OnMove).on('mouseup', OnUp);
        $('body').addClass('toc-resizing');
    });
}

// 初始化文件树宽度拖拽：按住文件树右边界手柄左右拖动调整
function InitTreeResizer(){
    $("#file-tree-resizer").on('mousedown', function(e){
        e.preventDefault();
        let start_x = e.clientX;
        let start_w = tree_width;
        function OnMove(ev){
            let w = start_w + (ev.clientX - start_x);
            tree_width = Math.max(TREE_MIN_WIDTH, Math.min(TREE_MAX_WIDTH, w));
            ApplySideColumns();
        }
        function OnUp(){
            $(document).off('mousemove', OnMove).off('mouseup', OnUp);
            $('body').removeClass('tree-resizing');
        }
        $(document).on('mousemove', OnMove).on('mouseup', OnUp);
        $('body').addClass('tree-resizing');
    });
}

// 同步文件树列的显示状态与布局
function ApplyFileTreeUI(){
    let on = !!(file_data.mode && tree_shown);
    $("#file-tree").toggle(on);
    $("#file-tree-resizer").toggle(on);
    // 伸缩开关：仅文件模式显示，箭头指向收起/展开方向
    let toggle = $("#file-tree-toggle");
    toggle.toggle(!!file_data.mode)
        .toggleClass('collapsed', !on)
        .attr('title', on ? '收起文件树' : '展开文件树');
    $("#file-tree-toggle-btn")
        .toggleClass('glyphicon-chevron-left', on)
        .toggleClass('glyphicon-chevron-right', !on)
        .attr('title', on ? '收起文件树' : '展开文件树');
    ApplySideColumns();
    if(window.FileTree){ FileTree.setVisible(on); }
}

// 展开/收起文件树列（默认展开）
function ToggleFileTree(){
    if(!file_data.mode){ return; }
    tree_shown = !tree_shown;
    g_ui_config.tree_shown = tree_shown;
    CallSys('ui-config-set', g_ui_config);
    ApplyFileTreeUI();
}

// 同步 md 大纲列的显示状态（目录配置开关 + 用户折叠）与布局
function ApplyMdTocUI(){
    const md_on = !!(typeof md_editor_state !== 'undefined' && md_editor_state.shown);
    const enabled = md_on && !!g_md_config.toc;
    const on = enabled && toc_shown;
    $("#md-toc").toggle(on);
    $("#md-toc-resizer").toggle(on);
    let toggle = $("#md-toc-toggle");
    toggle.toggle(enabled)
        .toggleClass('collapsed', !toc_shown)
        .attr('title', on ? '收起章节目录' : '展开章节目录');
    $("#md-toc-toggle-btn")
        .toggleClass('glyphicon-chevron-left', on)
        .toggleClass('glyphicon-chevron-right', !on)
        .attr('title', on ? '收起章节目录' : '展开章节目录');
    ApplySideColumns();
}

// 展开/收起左侧章节大纲列（仅 md 模式下且有目录时可用）
function ToggleMdToc(){
    if(typeof md_editor_state === 'undefined' || !md_editor_state.shown || !g_md_config.toc){ return; }
    toc_shown = !toc_shown;
    g_ui_config.toc_shown = toc_shown;
    CallSys('ui-config-set', g_ui_config);
    ApplyMdTocUI();
    if(window.MdToc && typeof window.MdToc.refreshLayout === 'function'){ window.MdToc.refreshLayout(); }
}
// 计算当前可见导航栏高度（笔记模式与文件模式使用不同导航栏）
function GetNavTabsHeight(){
    return (file_data.mode ? $("#file-nav-tabs") : $("#note-nav-tabs")).outerHeight();
}
// 计算 md 编辑器高度：board 可用空间 = board高度 - nav-tabs高度
function GetEditorHeight(){
    return $("#last-note-board").height() - GetNavTabsHeight();
}

