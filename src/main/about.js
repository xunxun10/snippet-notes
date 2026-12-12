// 主进程：关于窗口内容

const path = require('path')
const MyFile = require('../../util/my_file')
const { ROOT_DIR } = require('./paths')

function GetAboutText() {
    let txt = MyFile.SyncRead(path.join(ROOT_DIR, 'help/about.html'));
    let package = require("../../package.json");
    return txt.replace('__version__', package.version).replace('__electron__', process.versions.electron).replace('__chromium__', process.versions.chrome).replace('__node__', process.versions.node);
}

module.exports = { GetAboutText }
