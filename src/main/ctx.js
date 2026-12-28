// 主进程：拆分模块共享的运行时状态
// 每个进程一份，随应用生命周期变化；不要在模块顶层缓存其中的值
const path = require('path')
const startup = require('./startup')

module.exports = {
    startup,                    // 启动参数与目录（只读）
    // 带文件启动的进程只编辑文件，跳过首次自动笔记加载（避免白白读取并渲染大笔记拖慢启动），
    // 关闭所有文件返回笔记模式时会再请求加载；运行中由 ipc.js 在返回笔记模式后置 false
    skipFirstNoteLoad: startup.mdFiles.length > 0,
    mainWindow: null,           // 主窗口
    winMode: startup.mdFiles.length > 0 ? 'md' : 'note', // 当前窗口模式：md=本地md编辑器窗口，note=笔记窗口
    canAppExit: false,          // 是否可以退出
    initDone: false,            // 初始化是否完成
    pendingMsgs: [],            // 初始化完成前暂存的消息
    dbReady: false,             // 笔记数据库是否已初始化（文件进程延迟到需要时再初始化）
    conf: null,                 // MyConf 实例
    imgFilter: null,            // 远程图片过滤拦截器
    // need calc and fill
    sysParams: {
        local_data_dir: path.join(startup.sharedUserData, 'snippetnote.local'),
        note_db_file_name: "notes.db",
        config_file_name: 'sys.conf',
        default_note : 1,
        last_note : 0,
        note_db_file:'',
    },
}
