// 渲染进程：界面字体与字号设置


// ==================================================== 界面字体设置 ====================================================
// 合并默认值并过滤非法配置，避免 html 上出现未知的字体/字号属性
function NormalizeUiConfig(cfg){
    let out = { font_family:'system', font_size:'normal', tree_shown:true, toc_shown:true };
    if(cfg && typeof cfg === 'object'){
        if(UI_FONT_FAMILIES.indexOf(cfg.font_family) >= 0){ out.font_family = cfg.font_family; }
        if(UI_FONT_SIZES.indexOf(cfg.font_size) >= 0){ out.font_size = cfg.font_size; }
        if(typeof cfg.tree_shown === 'boolean'){ out.tree_shown = cfg.tree_shown; }
        if(typeof cfg.toc_shown === 'boolean'){ out.toc_shown = cfg.toc_shown; }
    }
    return out;
}

// 检测某个字体选项在当前主机是否可用：候选名任一存在即可（system 始终可用）
function IsUiFontAvailable(font_family){
    let names = UI_FONT_FAMILY_CANDIDATES[font_family];
    if(!names || !names.length){ return true; }
    if(!document.fonts || typeof document.fonts.check !== 'function'){ return true; }
    for(let i = 0; i < names.length; i++){
        try{
            if(document.fonts.check('16px "' + names[i] + '"')){ return true; }
        }catch(e){ /* ignore */ }
    }
    return false;
}

// 读取/设置字体下拉框。注意：当前选中项可能因“未安装”而 disabled，
// 此时 jQuery .val() 会返回 null，需直接按 selectedIndex 读取。
function GetUiFontSelectValue(){
    let el = document.getElementById('ui-cfg-font-family');
    if(!el){ return 'system'; }
    let opt = el.options[el.selectedIndex];
    return (opt && opt.value) || 'system';
}
function SetUiFontSelectValue(value){
    let el = document.getElementById('ui-cfg-font-family');
    if(!el){ return; }
    for(let i = 0; i < el.options.length; i++){
        if(el.options[i].value === value){
            el.selectedIndex = i;
            return;
        }
    }
    el.selectedIndex = 0;
}

// 刷新字体下拉框：未安装的字体置灰并标注，当前选中项不可用时提示回退
function RefreshUiFontAvailability(){
    let current = g_ui_config.font_family || 'system';
    $("#ui-cfg-font-family option").each(function(){
        let $opt = $(this);
        if($opt.attr('data-label') === undefined){ $opt.attr('data-label', $opt.text()); }
        let label = $opt.attr('data-label');
        let id = $opt.val();
        let available = (id === 'system') || IsUiFontAvailable(id);
        $opt.prop('disabled', !available);
        $opt.text(available ? label : label + '（未安装）');
        $opt.attr('title', available ? '' : '当前系统未检测到该字体，实际显示会回退到可用字体');
    });
    if(GetUiFontSelectValue() !== current){
        SetUiFontSelectValue(current);
    }
    UpdateUiFontHint();
}

// 下拉框下方的提示语：当前字体不可用时改为回退提示
function UpdateUiFontHint(){
    let id = GetUiFontSelectValue();
    let available = (id === 'system') || IsUiFontAvailable(id);
    $("#ui-cfg-font-hint")
        .toggleClass('ui-cfg-hint-warn', !available)
        .text(available ? '字体未安装时会自动回退到系统可用字体' : '当前选择的字体未安装，实际显示会回退到可用字体');
}

// 应用字体设置：通过 html 的 data 属性切换 CSS 变量
function ApplyUiConfig(){
    document.documentElement.setAttribute('data-font-family', g_ui_config.font_family);
    document.documentElement.setAttribute('data-font-size', g_ui_config.font_size);

    // 字体/行高变化后行号需要重新测量；尽量保持原来的滚动位置
    let ta = document.getElementById('last-note');
    if(ta && ta.clientWidth > 0){
        let scroll_top = ta.scrollTop;
        UpdateLastNoteGutter(ta.value);
        ta.scrollTop = scroll_top;
        $("#last-note").trigger('scroll');
    }

    // 目录高亮缓存的是标题相对位置，字体变化后需标记失效
    if(window.MdToc && typeof MdToc.refreshLayout === 'function'){
        MdToc.refreshLayout();
    }

    // 通知编辑器/CodeMirror 等组件重新计算布局
    window.dispatchEvent(new Event('resize'));
}

// 打开字体设置弹框，回显当前配置
function ShowUiConfigModal(){
    // 每次打开时重新检测，字体可能在程序运行期间安装
    RefreshUiFontAvailability();
    SetUiFontSelectValue(g_ui_config.font_family);
    $("input[name='ui-cfg-font-size']").prop('checked', false);
    $("input[name='ui-cfg-font-size'][value='" + g_ui_config.font_size + "']").prop('checked', true);
    UpdateUiConfigPreview();
    UpdateUiFontHint();
    $("#ui-config-modal").modal('show');
}

// 弹框内预览：在预览容器上覆盖字体/字号属性，不影响主界面
function UpdateUiConfigPreview(){
    let family = GetUiFontSelectValue();
    let size = $("input[name='ui-cfg-font-size']:checked").val() || 'normal';
    $("#ui-cfg-preview").attr('data-font-family', family).attr('data-font-size', size);
    UpdateUiConfigPreviewSummary(size);
}

// 预览摘要：显示当前档位下各区域的字号（直接读预览容器的 CSS 变量，避免和样式表里的数值重复维护）
function UpdateUiConfigPreviewSummary(size){
    let el = document.getElementById('ui-cfg-preview');
    let label = document.getElementById('ui-cfg-preview-summary');
    if(!el || !label){ return; }
    let names = { small:'小', normal:'标准', large:'大', xlarge:'极大' };
    let cs = window.getComputedStyle(el);
    let content = (cs.getPropertyValue('--content-font-size') || '').trim();
    let sidebar = (cs.getPropertyValue('--sidebar-font-size') || '').trim();
    let name = names[size] || names.normal;
    label.textContent = '预览 · ' + name + '（正文 ' + content + ' / 目录、文件树、行号 ' + sidebar + '）';
}

// 恢复默认（先改表单和预览，点保存后才真正生效）
function ResetUiConfigForm(){
    SetUiFontSelectValue('system');
    $("input[name='ui-cfg-font-size']").prop('checked', false);
    $("input[name='ui-cfg-font-size'][value='normal']").prop('checked', true);
    UpdateUiConfigPreview();
    UpdateUiFontHint();
}

// 保存字体设置并立即应用
function SaveUiConfig(){
    let cfg = NormalizeUiConfig({
        font_family: GetUiFontSelectValue(),
        font_size: $("input[name='ui-cfg-font-size']:checked").val(),
    });
    g_ui_config.font_family = cfg.font_family;
    g_ui_config.font_size = cfg.font_size;
    CallSys('ui-config-set', g_ui_config);
    ApplyUiConfig();
    $("#ui-config-modal").modal('hide');
    Info("字体设置已保存");
}
