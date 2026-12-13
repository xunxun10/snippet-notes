// 渲染进程：Markdown 配置


// ==================================================== MD 配置 ====================================================
// 应用配置中即时生效的部分（目录开关），符号类配置在序列化时经 __MD_CFG 生效，Latex 由 ShowMdEditor 重建应用
function ApplyMdConfigUI(){
    if(md_editor_state.shown){
        if(g_md_config.toc){
            $("#md-toc").show();
            $("#md-toc-resizer").show();
        }else{
            $("#md-toc").hide();
            $("#md-toc-resizer").hide();
        }
    }
}

// 打开MD配置弹框，回显当前配置
function ShowMdConfigModal(){
    $("#md-cfg-bullet").val(g_md_config.bullet);
    $("#md-cfg-bullet-ordered").val(g_md_config.bulletOrdered);
    $("#md-cfg-emphasis").val(g_md_config.emphasis);
    $("#md-cfg-strong").val(g_md_config.strong);
    $("#md-cfg-latex").prop('checked', g_md_config.latex);
    $("#md-cfg-toc").prop('checked', g_md_config.toc);
    $("#md-cfg-escape-underscore").prop('checked', g_md_config.escape_inner_underscore);
    // 图片存储方式
    if(g_md_config.img_store === 'local'){
        $("#md-cfg-img-local").prop('checked', true);
    }else{
        $("#md-cfg-img-base64").prop('checked', true);
    }
    $("#md-cfg-img-dir").val(g_md_config.img_dir_rule || 'images/{mdname}');
    $("#md-cfg-img-remote").prop('checked', !!g_md_config.img_remote);
    $('input[name="md-cfg-img-store"]').off('change', SynchImageDirVis).on('change', SynchImageDirVis);
    SynchImageDirVis();
    $("#md-config-modal").modal('show');
}

// 根据图片存储方式选择，显示/隐藏"存放规则"输入框
function SynchImageDirVis(){
    let local = $("#md-cfg-img-local").prop('checked');
    $("#md-cfg-img-dir").toggle(!!local);
}

// 保存MD配置并应用
function SaveMdConfig(){
    let old_latex = g_md_config.latex;
    let old_img_remote = g_md_config.img_remote;
    g_md_config.bullet = $("#md-cfg-bullet").val();
    g_md_config.bulletOrdered = $("#md-cfg-bullet-ordered").val();
    g_md_config.emphasis = $("#md-cfg-emphasis").val();
    g_md_config.strong = $("#md-cfg-strong").val();
    g_md_config.latex = $("#md-cfg-latex").prop('checked');
    g_md_config.toc = $("#md-cfg-toc").prop('checked');
    g_md_config.escape_inner_underscore = $("#md-cfg-escape-underscore").prop('checked');
    g_md_config.img_store = $("#md-cfg-img-local").prop('checked') ? 'local' : 'base64';
    g_md_config.img_dir_rule = ($("#md-cfg-img-dir").val() || '').trim() || 'images/{mdname}';
    g_md_config.img_remote = $("#md-cfg-img-remote").prop('checked');
    SyncMdCfgGlobal();
    CallSys('md-config-set', g_md_config);
    ApplyMdConfigUI();
    // Latex 开关变化需重建md编辑器（保持当前位置）
    if(old_latex != g_md_config.latex && md_editor_state.shown && md_editor_state.crepe){
        ShowMdEditor('self');
    }
    $("#md-config-modal").modal('hide');
    Info("MD 配置已保存");
    if(old_img_remote !== g_md_config.img_remote){
        Info("远程图片开关已变更，重启应用后生效");
    }
}
