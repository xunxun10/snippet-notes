// 主进程：窗口创建与窗口图标

const path = require('path')
const { BrowserWindow, Menu, shell } = require('electron')
const ctx = require('./ctx')
const startup = ctx.startup
const { ROOT_DIR } = require('./paths')
const { CallWeb } = require('./messaging')
const { Init } = require('./notes_api')
const { CreateMenu } = require('./menu')

// 获取窗口图标路径：文件模式(file)与笔记模式(note)使用不同图标，windows与arm版本路径不同
function GetWindowIconPath(mode){
    let base = (mode === 'file') ? 'snippet-notes-file' : 'snippet-notes'
    if(startup.isWindows){
        return path.join(ROOT_DIR, 'res/img/' + base + '.ico')
    }
    // linux/mac使用png图标
    return path.join(ROOT_DIR, 'res/img/' + base + '.png')
}

async function CreateWindow(){
    // 带md文件启动的进程为文件模式，使用文件模式图标（与笔记模式主图标区分）
    var icon_path = GetWindowIconPath(startup.mdFiles.length > 0 ? 'file' : 'note')
    ctx.mainWindow = new BrowserWindow({
      width: 1200,
      height: 800,
      icon: icon_path,
      webPreferences: {
        preload: path.join(ROOT_DIR, 'preload.js'),
        nodeIntegration: false      // 禁用node.js以使用jquery,为了安全也最好不要打开
        // contextIsolation这个值，在12.0.0以前默认值为false，后面为true，区别在于为true的话，注入的preload.js可视为一个独立运行的环境，对于渲染进程是不可见的
      }
    })

    // 本地md文件模式（带文件启动）：窗口默认最大化，提供更大的编辑区域
    if(startup.mdFiles.length > 0){
        ctx.mainWindow.maximize()
    }

    // 退出前判断前端是否有修改
    ctx.mainWindow.on('close', (e) => {
        // close 也会被quit触发，所以需要通过变量判断，此变量会在quit触发的before-quit事件中置为true.也就是实现quit才是真正退出
        if (!ctx.canAppExit) {
            CallWeb("check-modify-before-close");
            e.preventDefault()
        }
    })

    // 窗口销毁后清空引用：mac 关闭窗口不退出应用，避免 activate 时对已销毁窗口调用 show()
    ctx.mainWindow.on('closed', () => {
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
    CreateWindow,
}
