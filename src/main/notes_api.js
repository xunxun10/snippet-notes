// 主进程：笔记数据库初始化与笔记相关操作

const path = require('path')
const { dialog } = require('electron')
const Notes = require('../../notes')
const MyConf = require('../../util/my_conf')
const MyFile = require('../../util/my_file')
const MyLog = require('../../util/my_log')
const { MyDate } = require('../../util/my_util')
const ctx = require('./ctx')
const startup = ctx.startup
const { SetupRemoteImageFilter } = require('./image')
const { SendErrorToWeb, SendInfoToWeb } = require('./messaging')

// 按需初始化笔记数据库（文件进程首次需要笔记功能时调用，幂等）
async function EnsureNotesReady(){
    if(ctx.dbReady) return;
    await Notes.Init(ctx.sysParams.note_db_file);
    ctx.dbReady = true;
    // 尝试从数据库获取默认笔记ID
    let default_note_id = await Notes.GetDefaultNoteId();
    ctx.sysParams.default_note = default_note_id ? default_note_id : ctx.sysParams.default_note;
    console.log('[PERF] db init +' + (Date.now() - startup.t0) + 'ms (lazy)');
    console.log(MyDate.Now() + " found default note id: " + default_note_id);
}

// 创建/获取全局配置实例（窗口创建前读取窗口尺寸等场景也可提前调用）
function EnsureConf(){
    if(!ctx.conf){
        ctx.conf = new MyConf(path.join(ctx.sysParams.local_data_dir, ctx.sysParams.config_file_name));
    }
    return ctx.conf;
}

async function Init(){
    MyLog.Init(path.join(ctx.sysParams.local_data_dir, 'logs', 'snipnote'), true);

    EnsureConf();
    SetupRemoteImageFilter();
    ctx.sysParams.last_note = ctx.conf.GetOrSet('last_note', ctx.sysParams.default_note)
    ctx.sysParams.note_db_file = ctx.conf.GetOrSet('note_db_file', path.join(ctx.sysParams.local_data_dir, ctx.sysParams.note_db_file_name))

    // 初始化数据库（文件进程跳过，返回笔记模式时由EnsureNotesReady按需初始化）
    if(!startup.skipDbInit){
        await EnsureNotesReady();
    }

    // 标记初始化完成，处理暂存的消息
    ctx.initDone = true;
    for (let pending of ctx.pendingMsgs) {
        require('./ipc').HandleWebMsg(pending.event, pending.msg);
    }
    ctx.pendingMsgs = [];
}

// 修改笔记数据位置
async function ChgDbPath(){
    const { canceled, filePaths } = await dialog.showOpenDialog({'properties':['openDirectory']})
    if (!canceled) {
        let new_path = path.join(filePaths[0], ctx.sysParams.note_db_file_name)
        if(MyFile.IsExist(new_path)){
            SendErrorToWeb("目标路径已经存在笔记数据，将重新加载 [ " + new_path + " ] 作为新笔记，请手动将旧笔记数据 [ "+ctx.sysParams.note_db_file+" ] 迁移到新笔记");
        }else{
            try{
                MyFile.Copy(ctx.sysParams.note_db_file, new_path)
                SendInfoToWeb("笔记数据已经迁移到: " + new_path);
            }catch(e){
                SendErrorToWeb("迁移笔记异常：" + e.message);
                return;
            }
        }
        ctx.conf.Set('note_db_file', new_path)
        ctx.dbReady = false;     // 路径已变化，强制下次重新初始化数据库连接
        await Init();
    }
}

// 更新最新笔记信息,设置名字到配置文件并更新索引
async function UpdateLastAndIDx(note){
    ctx.sysParams.last_note = ctx.conf.Set('last_note', note.id)
    await Notes.RefreshIdx(note);
}

module.exports = {
    EnsureConf,
    EnsureNotesReady,
    Init,
    ChgDbPath,
    UpdateLastAndIDx,
}
