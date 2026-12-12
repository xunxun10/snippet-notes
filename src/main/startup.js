// 主进程：启动参数、共享数据目录与文件进程档案槽位
// 本模块在 require 时立即执行，必须在 app ready 前完成 userData / 应用名等设置

const G_T0 = Date.now();    // 启动耗时打点基准

const fs = require('fs')
const path = require('path')
const { app } = require('electron')
const MyFile = require('../../util/my_file')

const is_mac = process.platform === 'darwin'
const is_windows = process.platform === 'win32';

// 解析启动参数中的本地md文件路径（支持启动时直接打开文件）
function ParseStartupMdFiles(){
    let files = [];
    // argv[0]为可执行文件自身，跳过；开发模式electron . xx.md时'.'非md会被过滤
    for (let arg of process.argv.slice(1)) {
        try{
            if(!/\.md$/i.test(arg)) continue;
            let p = path.resolve(arg);
            if(MyFile.IsExist(p)) files.push(p);
        }catch(e){ /* 忽略非法参数 */ }
    }
    return files;
}

var G_STARTUP_MD_FILES = ParseStartupMdFiles();
// 带文件启动的进程还跳过笔记数据库初始化（对纯文件编辑无用，且与第一个进程存在锁竞争），
// 首次需要笔记功能时再按需初始化
var G_SKIP_DB_INIT = G_STARTUP_MD_FILES.length > 0;

// 共享数据目录（笔记db/配置/日志），所有进程一致；须在改写userData前取值。
// 注意：主进程新增任何需要持久化的数据都必须放在此目录下（sys.conf/notes.db/日志），
// 不要用app.getPath('userData')——文件进程的userData指向槽位档案目录，会随槽位变化
var G_SHARED_USER_DATA = app.getPath('userData');
// 文件进程的独立Chromium档案目录。两个进程共用同一userData时，Chromium的磁盘缓存
// （Cache/Code Cache/GPUCache）及LocalStorage等LevelDB的LOCK文件会互相阻塞，
// 这是第二个进程启动缓慢的主因，故文件进程使用编号槽位隔离档案目录（须在app ready前设置）。
// 槽位按1、2、3递增分配：第几个文件进程用第几个槽位；槽位目录长期保留不删除，
// 进程退出后槽位可复用，缓存随之复用使后续启动更快。
//
// ★ 本方案的使用限制（新增功能时必须遵守）：
// 1. 禁止用浏览器存储保存应用数据：localStorage/sessionStorage/IndexedDB/cookie/
//    Service Worker等均按槽位档案目录隔离，同一进程内可见，但跨进程、跨槽位完全不可见，
//    且槽位被复用后会读到上一个进程留下的残留数据。需要持久化的数据一律走共享目录
//    （G_SHARED_USER_DATA下的sys.conf/notes.db）或本地md文件，进程间内存数据不共享。
//    已核实渲染层及lib下第三方库均未使用浏览器存储，新增依赖时须保持此约定。
// 2. 渲染进程的崩溃恢复（webContents的crashed/render-process-gone后reload）不受影响，
//    仍在同一槽位内；但不要假设两个文件进程窗口共享任何Web状态。
// 3. 槽位目录会各存一份Chromium缓存/LocalStorage的LevelDB等文件，磁盘占用随槽位数
//    线性增长（本项目以本地文件为主，体积很小）；若要控制占用，可手动清理file-procs目录。
var G_FILE_PROFILE_DIR = null;
if(G_STARTUP_MD_FILES.length > 0){
    let slot = AcquireFileProfileSlot();
    G_FILE_PROFILE_DIR = path.join(G_SHARED_USER_DATA, 'file-procs', String(slot));
    app.setPath('userData', G_FILE_PROFILE_DIR);
    app.setPath('sessionData', G_FILE_PROFILE_DIR);
    console.log('[PERF] file profile slot ' + slot + ' (pid ' + process.pid + ')');
}

// Linux：为“带md文档启动的文件进程”单独设置应用名与桌面名，使笔记窗口和md编辑窗口
// 在窗口管理器/任务栏（UOS、Deepin等按应用标识分组）中可区分，避免两种打开方式被误汇总；
// Windows 侧由独立的 snippet-notes-md.exe 达到同样效果（见 scripts/launcher.cs）。
// 两者缺一不可：
//   * X11 下 WM_CLASS 取自 app.name（Electron 22 native_window_views.cc 用
//     Browser::GetName() 拼 wm_class_name/wm_class_class），setDesktopName 不改变 WM_CLASS；
//   * Wayland 下 app_id 取自桌面名（platform_util::GetXdgAppId() 去掉 .desktop 后缀）。
// 注意：app.setName 会改变 userData 默认目录，必须在上面取共享目录、设置槽位档案目录之后调用；
// 且须在创建窗口前（即顶层同步执行）完成，窗口创建时才会读取该值。
if (G_STARTUP_MD_FILES.length > 0 && process.platform === 'linux') {
    app.setName('snippet-notes-md');
    app.setDesktopName('snippet-notes-md.desktop');
}

// 尝试占用槽位：锁不存在、或锁中pid已退出时视为可用，写入自身pid后复核（防并发竞争，后写者胜出）
function TryLockSlot(base, n){
    let lock = path.join(base, n + '.lock');
    try{
        if(fs.existsSync(lock)){
            let pid = parseInt(String(fs.readFileSync(lock, 'utf8')).trim(), 10);
            if(pid && IsPidAlive(pid)) return false;   // 该槽位正被存活进程占用
        }
        fs.writeFileSync(lock, String(process.pid));
        return String(fs.readFileSync(lock, 'utf8')).trim() === String(process.pid);
    }catch(e){
        return false;
    }
}

// 选择文件进程档案槽位：从1起复用已释放的槽位，全部占用时用最大编号+1
function AcquireFileProfileSlot(){
    let base = path.join(G_SHARED_USER_DATA, 'file-procs');
    try{ fs.mkdirSync(base, {recursive: true}); }catch(e){}
    // 统计已存在的最大槽位编号（目录或锁文件任一存在即算）
    let max_slot = 0;
    try{
        for(let name of fs.readdirSync(base)){
            let m = /^(\d+)(?:\.lock)?$/.exec(name);
            if(m) max_slot = Math.max(max_slot, parseInt(m[1], 10));
        }
    }catch(e){}
    for(let n = 1; n <= max_slot + 1; n++){
        if(TryLockSlot(base, n)) return n;
    }
    return max_slot + 2;    // 极端并发下的兜底，接受与其他进程共用
}

// 判断pid对应进程是否存活（signal 0仅检测不发送）
function IsPidAlive(pid){
    try{
        process.kill(pid, 0);
        return true;
    }catch(e){
        return e.code === 'EPERM';   // EPERM：进程存在但无权限
    }
}

module.exports = {
    t0: G_T0,
    isMac: is_mac,
    isWindows: is_windows,
    mdFiles: G_STARTUP_MD_FILES,
    skipDbInit: G_SKIP_DB_INIT,
    sharedUserData: G_SHARED_USER_DATA,
}
