/// <reference path="./util/my_util.js" />

// 页面渲染逻辑
// 注意：多进程运行且各文件进程使用独立Chromium档案目录（见 src/main/startup.js 槽位方案说明），
// localStorage/cookie等浏览器存储跨进程不可见，禁止用于保存应用数据（仅可用内存变量）

let note_data = { last_note_range:null, last_note:{}, first_open:true };
// 本地文件编辑模式状态（只支持md文件）
// files: [{path, name, content(磁盘已保存内容), working(编辑中内容), md_shown(该文件的编辑器模式)}]
// readonly: 文件模式下是否只读（默认只读；只读时禁止保存/替换/新建，编辑器不可编辑）
let file_data = { mode:false, files:[], cur_index:-1, readonly:true };
// MD 编辑器配置（持久化到 sys.conf，键名 md_config）
// bullet: 无序列表控制符；bulletOrdered: 有序列表后缀；emphasis/strong: 强调/加粗符
// latex: 数学公式开关；toc: 目录显示开关
// escape_inner_underscore: 文本中词内的 _（如 snake_case）是否也转义；文本中的 * 与词边界上的 _ 为保证语义始终转义
// img_store: 图片存储方式 'base64'|'local'；img_dir_rule: 本地图片存放规则（仅文件模式，{mdname}为md文件名）
let g_md_config = { bullet:'-', bulletOrdered:'.', emphasis:'*', strong:'*', latex:true, toc:true, escape_inner_underscore:false, img_remote:false, img_store:'local', img_dir_rule:'images/{mdname}' };
// 同步符号类配置到打包库的运行时全局，md编辑器序列化时读取（见milkdown.min.js补丁）
function SyncMdCfgGlobal(){
    globalThis.__MD_CFG = {
        bullet: g_md_config.bullet,
        bulletOrdered: g_md_config.bulletOrdered,
        emphasis: g_md_config.emphasis,
        strong: g_md_config.strong,
        rule: '-',
        escapeInnerUnderscore: g_md_config.escape_inner_underscore,
    };
}
SyncMdCfgGlobal();

// diff 面板设置（持久化到 sys.conf，键名 diff_config）
// mode: 比对模式 'char'|'word'|'line'；regex: 行文本过滤正则；excludeRegex: 排除正则
// onlyChanges: 是否只显示变更行（默认false，即显示全部内容）
let g_diff_config = {};

// 界面字体设置（持久化到 sys.conf，键名 ui_config）
// font_family: 字体白名单 id；font_size: 字号档位 small|normal|large|xlarge
let g_ui_config = { font_family:'system', font_size:'normal', tree_shown:true, toc_shown:true };
const UI_FONT_FAMILIES = ['system', 'yahei', 'pingfang', 'sourcehan', 'songti', 'kaiti'];
const UI_FONT_SIZES = ['small', 'normal', 'large', 'xlarge'];
// 各字体选项用于检测的候选字体名：任一存在即视为可用（覆盖不同系统的常见别名）
const UI_FONT_FAMILY_CANDIDATES = {
    yahei: ['Microsoft YaHei', 'Microsoft YaHei UI'],
    pingfang: ['PingFang SC', 'PingFang TC', 'PingFang HK'],
    sourcehan: ['Source Han Sans SC', 'Source Han Sans CN', 'Source Han Sans', 'Noto Sans CJK SC', 'Noto Sans SC'],
    songti: ['SimSun', 'Songti SC', 'STSong', 'Noto Serif CJK SC', 'Noto Serif SC', 'AR PL UMing CN'],
    kaiti: ['KaiTi', 'Kaiti SC', 'STKaiti', 'AR PL UKai CN'],
};

// 向后台发送消息
function CallSys(type, obj=null){
    var msg = {type:type, data:obj}

    console.debug("send to sys: " + type + ' ' + MyString.LogData(obj, 200))

    if(typeof window.electronAPI != 'undefined'){
        window.electronAPI.CallSys(msg);
    }
}

function SetBottomInfo(str){
    $('#bottom-info').text(str);
}

function Info(str){
    SetBottomInfo(MyDate.Now() + " " + str);
}

function ShowError(str){   
    MyModal.Alert("Error: " + str);
    // Info("Error: " + str);
}

function ShowBoard(dom_str){
    $(".board").hide();
    $(dom_str).show();
}
