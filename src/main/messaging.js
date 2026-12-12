// 主进程：向前台发送消息

const { MyDate, MyString } = require('../../util/my_util')
const ctx = require('./ctx')

// ==================================================== 发送消息给前台 ====================================================
// 发送事件给前台
function SendToWeb(name, data){
    if(ctx.mainWindow){
        ctx.mainWindow.webContents.send(name, data)
    }
}
// 后台异常通知前台
function SendErrorToWeb(err_msg){
    console.log(MyDate.Now() + " send error msg to web: " + err_msg)
    SendToWeb('error-on-bg', err_msg)
}
// 发送普通消息给前台
function SendInfoToWeb(err_msg){
    CallWeb('info-on-bg', err_msg)
}

function AlertToWeb(msg){
    CallWeb('modal-to-web', msg)
}

// 封装后的前后台通信组件，后续只需要在对方的handle方法中实现逻辑即可，省却preload的修改
function CallWeb(type, data=null){
    // TODO:remove this
    console.log(MyDate.Now() + " send to web: " + type + ' ' + MyString.LogData(data, 1000))
    SendToWeb('send-to-web', {type:type, data:data})
}

module.exports = {
    SendToWeb,
    SendErrorToWeb,
    SendInfoToWeb,
    AlertToWeb,
    CallWeb,
}
