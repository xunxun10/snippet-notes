// 主进程：应用菜单

const path = require('path')
const { Menu, shell } = require('electron')
const MyFile = require('../../util/my_file')
const ctx = require('./ctx')
const { ROOT_DIR } = require('./paths')
const { CallWeb, AlertToWeb } = require('./messaging')
const { ChgDbPath } = require('./notes_api')
const { GetAboutText } = require('./about')

// 菜单详情
function CreateMenu(){
    return Menu.buildFromTemplate([
        {
          label: 'Data',
          submenu: [
            {
                label: '查看储存位置',
                click: () => { AlertToWeb(ctx.sysParams.note_db_file); },
            },
            {
                label:'保存当前笔记',
                click: () => { CallWeb('save-note') }
            },
            {
                label: '打开配置目录',
                click: () => { shell.openPath(ctx.sysParams.local_data_dir); },
            },
          ]
        },
        {
            label: 'Settings',
            submenu: [
                {
                    label: '字体设置',
                    click: () => { CallWeb('ui-config-open') }
                },
                {
                    label: 'Markdown配置',
                    click: () => { CallWeb('md-config-open') }
                },
                {
                    label: '修改储存位置',
                    // 向前台发送消息
                    click: () => ChgDbPath(),
                },
            ]
        },
        {
            label: 'Compare',
            click: () => { CallWeb('compare-text') }
        },
        {
            label: 'Help',
            submenu: [
                {
                    label: 'Usage',
                    click: () => { AlertToWeb(MyFile.SyncRead(path.join(ROOT_DIR, 'help/help.html'))); },
                },
                {
                    label: 'License',
                    // 向前台发送消息
                    click: () => { AlertToWeb(MyFile.SyncRead(path.join(ROOT_DIR, 'LICENSE'))); },
                },
                {
                    label: 'Change Log',
                    click: () => { AlertToWeb(MyFile.SyncRead(path.join(ROOT_DIR, 'change_log.txt'))); },
                },
                {
                    label: 'About',
                    // 向前台发送消息
                    click: () => { AlertToWeb(GetAboutText()); },
                }
            ]
        },
        {
            label: 'DevTools',
            click: () => { ctx.mainWindow.webContents.openDevTools(); }
        },
    ])
}

module.exports = { CreateMenu }
