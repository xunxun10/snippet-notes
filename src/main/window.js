// 主进程：窗口创建与窗口图标

const path = require('path')
const { BrowserWindow, Menu, shell, screen } = require('electron')
const ctx = require('./ctx')
const startup = ctx.startup
const { ROOT_DIR } = require('./paths')
const { CallWeb } = require('./messaging')
const { Init, EnsureConf } = require('./notes_api')
const { CreateMenu } = require('./menu')

const WINDOW_STATE_KEYS = {
    md: 'window_state_md',       // Markdown 编辑器模式（本地 md 文件窗口）
    note: 'window_state_note',   // 笔记模式
};
const DEFAULT_WINDOW_WIDTH = 1200;
const DEFAULT_WINDOW_HEIGHT = 800;
let window_state_timer = null;

// 获取窗口图标路径：文件模式(file)与笔记模式(note)使用不同图标，windows与arm版本路径不同
function GetWindowIconPath(mode){
    let base = (mode === 'file') ? 'snippet-notes-file' : 'snippet-notes'
    if(startup.isWindows){
        return path.join(ROOT_DIR, 'res/img/' + base + '.ico')
    }
    // linux/mac使用png图标
    return path.join(ROOT_DIR, 'res/img/' + base + '.png')
}

// 按模式读取上次保存的窗口尺寸；md 编辑器首次默认最大化，笔记模式默认普通窗口
function LoadWindowState(mode){
    const state = {
        width: DEFAULT_WINDOW_WIDTH,
        height: DEFAULT_WINDOW_HEIGHT,
        maximized: mode === 'md',
    };
    try{
        const conf = EnsureConf();
        let raw = conf && conf.Get(WINDOW_STATE_KEYS[mode] || WINDOW_STATE_KEYS.note);
        if(typeof raw === 'string'){
            try{ raw = JSON.parse(raw); }catch(e){ raw = null; }
        }
        if(!raw || typeof raw !== 'object'){ return state; }
        let width = parseInt(raw.width, 10);
        let height = parseInt(raw.height, 10);
        if(!(width > 0) || !(height > 0)){ return state; }
        // 屏幕变化后避免恢复出超出工作区的窗口
        const area = screen.getPrimaryDisplay().workAreaSize;
        state.width = Math.max(400, Math.min(width, area.width));
        state.height = Math.max(300, Math.min(height, area.height));
        if(typeof raw.maximized === 'boolean'){
            state.maximized = raw.maximized;
        }
    }catch(e){
        console.warn('read window state failed: ' + e.message);
    }
    return state;
}

// 保存当前窗口尺寸到当前模式对应的配置项（md 与 note 分开记录）
function SaveWindowState(){
    const win = ctx.mainWindow;
    if(!win || win.isDestroyed() || !ctx.conf) return;
    const key = WINDOW_STATE_KEYS[ctx.winMode] || WINDOW_STATE_KEYS.note;
    try{
        const bounds = win.getNormalBounds();
        if(!bounds || !(bounds.width > 0) || !(bounds.height > 0)) return;
        const state = {
            width: Math.round(bounds.width),
            height: Math.round(bounds.height),
            maximized: win.isMaximized(),
        };
        // 多个进程共享 sys.conf：先重新读取再写回，避免覆盖其他进程的配置
        ctx.conf.Reload();
        ctx.conf.Set(key, state);
    }catch(e){
        console.warn('save window state failed: ' + e.message);
    }
}

// 窗口拖动缩放时防抖保存，避免频繁写配置
function ScheduleSaveWindowState(){
    if(window_state_timer) clearTimeout(window_state_timer);
    window_state_timer = setTimeout(() => {
        window_state_timer = null;
        SaveWindowState();
    }, 300);
}

// 同步窗口当前所属模式（md 编辑器 / 笔记模式），切换时先保存旧模式的窗口尺寸
function SetWindowMode(mode){
    const next = (mode === 'file' || mode === 'md') ? 'md' : ((mode === 'note') ? 'note' : null);
    if(!next || ctx.winMode === next) return;
    SaveWindowState();
    if(window_state_timer){
        clearTimeout(window_state_timer);
        window_state_timer = null;
    }
    ctx.winMode = next;
}

async function CreateWindow(){
    // 带md文件启动的进程为文件模式，使用文件模式图标（与笔记模式主图标区分）
    var icon_path = GetWindowIconPath(ctx.winMode === 'md' ? 'file' : 'note')
    const win_state = LoadWindowState(ctx.winMode);
    ctx.mainWindow = new BrowserWindow({
      width: win_state.width,
      height: win_state.height,
      icon: icon_path,
      webPreferences: {
        preload: path.join(ROOT_DIR, 'preload.js'),
        nodeIntegration: false      // 禁用node.js以使用jquery,为了安全也最好不要打开
        // contextIsolation这个值，在12.0.0以前默认值为false，后面为true，区别在于为true的话，注入的preload.js可视为一个独立运行的环境，对于渲染进程是不可见的
      }
    })

    // 按该模式上次保存的状态决定是否最大化；md 编辑器首次打开仍默认最大化
    if(win_state.maximized){
        ctx.mainWindow.maximize()
    }

    // 监听窗口尺寸变化并保存（区分 md 编辑器与笔记模式）
    ctx.mainWindow.on('resize', ScheduleSaveWindowState)
    ctx.mainWindow.on('maximize', ScheduleSaveWindowState)
    ctx.mainWindow.on('unmaximize', ScheduleSaveWindowState)

    // 退出前判断前端是否有修改
    ctx.mainWindow.on('close', (e) => {
        SaveWindowState();
        // close 也会被quit触发，所以需要通过变量判断，此变量会在quit触发的before-quit事件中置为true.也就是实现quit才是真正退出
        if (!ctx.canAppExit) {
            CallWeb("check-modify-before-close");
            e.preventDefault()
        }
    })

    // 窗口销毁后清空引用：mac 关闭窗口不退出应用，避免 activate 时对已销毁窗口调用 show()
    ctx.mainWindow.on('closed', () => {
        if(window_state_timer){
            clearTimeout(window_state_timer);
            window_state_timer = null;
        }
        ctx.mainWindow = null;
    })

    // 拦截渲染进程内的外部链接导航，统一用系统默认浏览器打开，避免应用界面被跳转替换
    ctx.mainWindow.webContents.on('will-navigate', (e, url) => {
        if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('mailto:')) {
            e.preventDefault()
            shell.openExternal(url)
        }
    })
    // target=_blank / window.open 同样改由系统浏览器打开
    ctx.mainWindow.webContents.setWindowOpenHandler(({ url }) => {
        if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('mailto:')) {
            shell.openExternal(url)
        }
        return { action: 'deny' }
    })

    // 先加载页面，让窗口尽快显示
    console.log('[PERF] load-file +' + (Date.now() - startup.t0) + 'ms');
    ctx.mainWindow.loadFile('index.html')

    // 页面加载完成后，打开启动参数中传入的本地md文件
    // 注意使用独立消息名，与对话框选择的 open-local-files 区分（后者在笔记模式下需新开进程，本消息直接进入文件模式）
    ctx.mainWindow.webContents.once('did-finish-load', () => {
        console.log('[PERF] did-finish-load +' + (Date.now() - startup.t0) + 'ms');
        if(startup.mdFiles.length > 0){
            CallWeb('startup-open-local-files', startup.mdFiles);
        }
    })

    // 并行初始化数据库和配置
    await Init()
    console.log('[PERF] init-done +' + (Date.now() - startup.t0) + 'ms' + (startup.skipDbInit ? ' (db skipped)' : ''));

    // 创建菜单
    Menu.setApplicationMenu(CreateMenu())
}

module.exports = {
    GetWindowIconPath,
    SetWindowMode,
    CreateWindow,
}
