// 程序入口
// 主进程按功能拆分到 src/main/ 下，共享运行时状态见 src/main/ctx.js

const { app, BrowserWindow, ipcMain } = require('electron')
const ctx = require('./src/main/ctx')          // 触发启动参数、档案槽位与共享目录初始化
const startup = ctx.startup
const { SendErrorToWeb } = require('./src/main/messaging')
const { EnsureNotesReady } = require('./src/main/notes_api')
const { HandleWebMsg } = require('./src/main/ipc')
const { CreateWindow } = require('./src/main/window')

// 修复窗口在弹出alert等弹框后失去焦点的bug
// let need_focus_fix = false, triggering_programmatic_blur = false;

// 窗口打开时
app.whenReady().then(() => {
    console.log('[PERF] when-ready +' + (Date.now() - startup.t0) + 'ms');

    CreateWindow()

    // 文件进程空闲后在后台预热数据库，保证关闭所有文件返回笔记模式时无卡顿
    if(startup.skipDbInit){
        setTimeout(() => { EnsureNotesReady().catch(()=>{}); }, 5000);
    }

    // 兼容苹果,创建或从程序坞唤醒
    app.on('activate', () => {
        // 主窗口不存在（含已关闭销毁）时重建，否则直接显示
        if (BrowserWindow.getAllWindows().length === 0 || !ctx.mainWindow){
            CreateWindow()
        }else{
            ctx.mainWindow.show()
        }
    })

    // 处理未捕获异常
    process.on('uncaughtException', function (error) {
        SendErrorToWeb(error.message)
    })

    // 监听渲染器到后台事件
    ipcMain.on('send-to-bgsys', HandleWebMsg)
})

app.on('activate', () => ctx.mainWindow && ctx.mainWindow.show()) // mac点击程序坞显示窗口
app.on('before-quit', () => {
    ctx.canAppExit = true
})
// 应用关闭时
app.on('window-all-closed', () => {
    if (!startup.isMac) app.quit()  // mac放入程序坞，不关闭，其他平台直接关闭
})
