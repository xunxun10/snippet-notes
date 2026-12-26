#!/bin/bash

S_DIR=$(dirname $(readlink -m $0))
PKG="$S_DIR/package.json"

# 打包分片大小（所有平台统一，单位 m）
SPLIT_SIZE="199m"

function Info(){
    echo -e "\033[32m`date '+%Y-%m-%d %H:%M:%S'` Info: $1\033[0m";
}

function Error(){
    echo -e "\033[31m`date '+%Y-%m-%d %H:%M:%S'` Error: $1\033[0m";
}

function CheckOption(){
    if [ $? -ne 0 ]; then
        Error "$1";
        exit 1;
    fi
}

function _elapsed() {
    local t_start=$1
    local elapsed=$(($(date +%s) - t_start))
    Info "耗时: ${elapsed}s"
}

function show_help() {
    echo "Usage: ./dev.sh <command> [options]"
    echo ""
    echo "Commands:"
    echo "  new       小版本 +1（如 0.5.2 -> 0.5.3），末位递增"
    echo "  new major 大版本 +1（如 0.5.2 -> 0.6.0），中间位递增、末位归零"
    echo "  chg       将尚未记录的 git 提交追加到 change_log.txt（记录上次执行时间，人工调整后不会重复追加）"
    echo "  run       本地运行应用（electron .）进行调试"
    echo "  build     运行当前平台的构建命令"
    echo "  pack      构建并打包为 zip 或分片压缩包"
    echo "  incr      生成增量更新包（基于 dist.files.md5 对比）"
    echo "  incr label  仅生成 dist.files.md5 标签文件"
    echo "  clean     清理 dist 目录下的构建产物"
    echo "  push      将本地多个 commit squash 后推送到远程"
    echo "  release   读取 package.json 版本号，检查工作区、分支同步和 change_log 后创建并推送 tag，触发 GitHub Actions 自动发布 Release"
    echo "  help      显示此帮助信息"
}

# ===== 平台检测 =====
function _detect_platform() {
    local arch=$(uname -m)
    local os=$(uname -s)

    if [[ "$os" == CYGWIN* || "$os" == MINGW* || "$os" == MSYS* || "$os" == Windows_NT ]]; then
        if [[ "$arch" == "x86_64" || "$arch" == "amd64" ]]; then
            PLATFORM="win"
            BUILD_CMD="npm run dist"
            BUILD_DIR="win-unpacked"
            OUTPUT_NAME="snippet-notes-win32-x64"
            ARCH_TAG="win32-x64"
            LABEL_FILE="dist.files.md5.win.txt"
            ZA="$S_DIR/node_modules/7zip-bin/win/x64/7za.exe"
        else
            Error "不支持的 Windows 架构: $arch"
            exit 1
        fi
    elif [ "$os" == "Linux" ]; then
        if [[ "$arch" == "x86_64" || "$arch" == "amd64" ]]; then
            PLATFORM="linux.x86"
            BUILD_CMD="npm run linux.x86"
            BUILD_DIR="linux-unpacked"
            OUTPUT_NAME="snippet-notes-linux-x86"
            ARCH_TAG="linux-x86"
            LABEL_FILE="dist.files.md5.linux-x86.txt"
            ZA="$S_DIR/node_modules/7zip-bin/linux/x64/7za"
        elif [[ "$arch" == "aarch64" || "$arch" == "arm64" || "$arch" == "armv8"* ]]; then
            PLATFORM="arm"
            BUILD_CMD="npm run arm"
            BUILD_DIR="linux-arm64-unpacked"
            OUTPUT_NAME="snippet-notes-linux-arm64"
            ARCH_TAG="linux-arm64"
            LABEL_FILE="dist.files.md5.txt"
            ZA="$S_DIR/node_modules/7zip-bin/linux/arm64/7za"
        else
            Error "不支持的 Linux 架构: $arch"
            exit 1
        fi
    else
        Error "不支持的操作系统: $os"
        exit 1
    fi
}

# ===== 版本号递增 =====
function incr_version() {
    local t_start=$(date +%s)
    local ver=$(grep '"version"' "$PKG" | head -1 | awk -F '"' '{print $4}')
    if [ -z "$ver" ]; then
        Error "无法读取版本号"
        exit 1
    fi

    local major=$(echo "$ver" | cut -d. -f1)
    local minor=$(echo "$ver" | cut -d. -f2)
    local patch=$(echo "$ver" | cut -d. -f3)

    if [ "$1" == "major" ]; then
        local new_minor=$((minor + 1))
        local new_ver="$major.$new_minor.0"
        Info "升级大版本（中间位）"
    else
        local new_patch=$((patch + 1))
        local new_ver="$major.$minor.$new_patch"
        Info "升级小版本（末位）"
    fi

    sed -i "s/\"version\": \"$ver\"/\"version\": \"$new_ver\"/" "$PKG"
    Info "版本号: $ver -> $new_ver"

    # 同步更新 README 中的版本徽章（如 shields.io/badge/version-x.y.z）
    local readme="$S_DIR/README.md"
    if [ -f "$readme" ] && grep -qE 'shields\.io/badge/version-[0-9]+\.[0-9]+\.[0-9]+' "$readme"; then
        sed -i -E "s#(shields\.io/badge/version-)[0-9]+\.[0-9]+\.[0-9]+#\1${new_ver}#g" "$readme"
        Info "已更新 $readme 版本号"
    fi

    # 在 change_log.txt 末尾追加空行和新版本信息
    local changelog="$S_DIR/change_log.txt"
    if [ -s "$changelog" ] && [ -n "$(tail -c 1 "$changelog")" ]; then
        echo "" >> "$changelog"
    fi
    if [ -s "$changelog" ] && [ -n "$(tail -n 1 "$changelog")" ]; then
        echo "" >> "$changelog"
    fi
    echo "$new_ver" >> "$changelog"
    Info "已更新 $changelog"
    _elapsed $t_start
}

# ===== 运行 =====
function run(){
    Info "开始本地运行应用（electron .）..."
    cd "$S_DIR" && npm start
    CheckOption "npm start 执行失败"
}

# ===== 关闭正在运行的已安装应用 =====
# Windows 上构建前若应用仍在运行，exe 会被占用导致打包失败，这里强制关闭。
# 用 PowerShell Stop-Process 规避 Git Bash 下 taskkill /F 的斜杠转义问题，对所有同名进程生效。
function _kill_running(){
    if [ "$PLATFORM" != "win" ]; then
        return
    fi
    local before after
    before=$(powershell.exe -NoProfile -Command "Get-Process -Name 'snippet-notes','snippet-notes-md' -ErrorAction SilentlyContinue | Measure-Object | Select-Object -ExpandProperty Count" 2>/dev/null)
    if [ -z "$before" ] || [ "$before" -eq 0 ]; then
        return
    fi
    Info "发现 $before 个正在运行的已安装应用进程，正在关闭..."
    powershell.exe -NoProfile -Command "Get-Process -Name 'snippet-notes','snippet-notes-md' -ErrorAction SilentlyContinue | Stop-Process -Force" 2>/dev/null
    # 等待进程释放文件句柄
    sleep 1
    after=$(powershell.exe -NoProfile -Command "Get-Process -Name 'snippet-notes','snippet-notes-md' -ErrorAction SilentlyContinue | Measure-Object | Select-Object -ExpandProperty Count" 2>/dev/null)
    Info "剩余应用进程: ${after:-0}"
}

# ===== 构建 =====
function build(){
    local t_start=$(date +%s)
    _detect_platform

    # 先关闭运行的已安装应用，避免 exe 被占用
    _kill_running

    Info "开始执行 $BUILD_CMD ..."
    cd "$S_DIR" && $BUILD_CMD
    CheckOption "$BUILD_CMD 执行失败"

    _elapsed $t_start
}

# ===== 打包（构建 + 压缩） =====

# 用 7za 按分片大小压缩并做单分卷兜底重命名。
# $1=zip 名（不含扩展），$2=待压缩目录，$3=分片大小（如 99m）。成功返回 0，失败返回 1。
function _zip_pack(){
    local zname=$1
    local srcdir=$2
    local split_size=$3

    "$ZA" a -tzip -bso0 -bsp0 "$zname.zip" "$srcdir" -v${split_size}
    if [ $? -ne 0 ]; then
        Error "压缩 $zname.zip 失败"
        return 1
    fi

    # 兜底：仅一个分卷时重命名为普通 .zip
    if [ -f "$zname.zip.001" ] && [ ! -f "$zname.zip.002" ]; then
        mv "$zname.zip.001" "$zname.zip"
        Info "仅一个分卷，已重命名为 $zname.zip"
    fi
    return 0
}

function pack(){
    local t_start=$(date +%s)
    _detect_platform
    local version=$(grep '"version"' "$PKG" | awk -F '"' '{print $4}')

    # 清理旧包（兼容 zip 与 7za 两种分卷命名）
    rm -f "$S_DIR/dist/$OUTPUT_NAME"*.zip "$S_DIR/dist/$OUTPUT_NAME"*.zip.[0-9][0-9][0-9] "$S_DIR/dist/$OUTPUT_NAME"*.z[0-9][0-9]

    # 先关闭运行的已安装应用，避免 exe 被占用
    _kill_running

    # 构建
    Info "开始执行 $BUILD_CMD ..."
    cd "$S_DIR" && $BUILD_CMD
    CheckOption "$BUILD_CMD 执行失败"

    # 打包：分片大小统一取文件顶部 SPLIT_SIZE（当前 199MB）
    local src_dir="$S_DIR/dist/$BUILD_DIR"
    if [ ! -d "$src_dir" ]; then
        Error "构建产物目录 $src_dir 不存在"
        exit 1
    fi

    # 打包前删除 asar 解包目录（如 dist/linux-arm64-unpacked/resources/app.asar.unpacked）
    if [ -d "$src_dir/resources/app.asar.unpacked" ]; then
        rm -rf "$src_dir/resources/app.asar.unpacked"
        Info "已删除 $src_dir/resources/app.asar.unpacked"
    fi

    # 7za 由 electron-builder 依赖（7zip-bin）提供，所有平台统一使用，避免依赖系统 zip 命令
    if [ ! -f "$ZA" ]; then
        Error "未找到 7za（$ZA），请先执行 npm install"
        exit 1
    fi

    cd "$S_DIR/dist"

    if [ "$PLATFORM" == "arm" ]; then
        # ARM64: 分片 zip 压缩
        Info "开始将 $BUILD_DIR 打包为 $OUTPUT_NAME-$version.zip（按 $SPLIT_SIZE 分片）..."
        mv "$BUILD_DIR" "$OUTPUT_NAME" &&
            _zip_pack "$OUTPUT_NAME-$version" "$OUTPUT_NAME" "$SPLIT_SIZE" &&
            mv "$OUTPUT_NAME" "$BUILD_DIR" &&
            Info "已打包为 $OUTPUT_NAME-$version.zip 及分片文件"
        CheckOption "打包 $OUTPUT_NAME 失败"

        # linux-arm64 同时生成增量包
        incr;
        CheckOption "生成增量包失败";
    else
        # Windows/Linux x86: 分片 zip 压缩
        Info "开始将 $BUILD_DIR 打包为 $OUTPUT_NAME-$version.zip（按 $SPLIT_SIZE 分片）..."
        cp -rfa "$BUILD_DIR" "$OUTPUT_NAME" &&
            _zip_pack "$OUTPUT_NAME-$version" "$OUTPUT_NAME" "$SPLIT_SIZE" &&
            rm -rf "$OUTPUT_NAME" &&
            Info "已打包为 $OUTPUT_NAME-$version.zip 及分片文件"
        CheckOption "打包 $OUTPUT_NAME 失败"
    fi

    cd "$S_DIR"
    _elapsed $t_start
}

# ===== 增量更新 =====
function incr(){
    _detect_platform

    local t_start=$(date +%s)
    local label_flag=$1
    local version=$(grep '"version"' "$PKG" | awk -F '"' '{print $4}')

    local dist_dir="$S_DIR/dist/$BUILD_DIR"
    if [ ! -d "$dist_dir" ]; then
        Error "构建产物目录 $dist_dir 不存在，请先执行 build 或 pack"
        exit 1
    fi

    cd $S_DIR;
    # 仅生成标签文件
    if [ -n "$label_flag" ]; then
        find "./dist/$BUILD_DIR/" -type f | xargs md5sum | sort > "$LABEL_FILE"
        Info "已生成标签文件: $LABEL_FILE"
        _elapsed $t_start
        return 0
    fi

    # 增量对比
    local new_md5=$(find "./dist/$BUILD_DIR/" -type f | xargs md5sum | sort)
    if [ ! -f "$LABEL_FILE" ]; then
        Info "标签文件不存在，先生成标签文件: $LABEL_FILE"
        find "./dist/$BUILD_DIR/" -type f | xargs md5sum | sort > "$LABEL_FILE"
        CheckOption "生成标签文件失败"
        Info "已生成标签文件，本次跳过增量包"
        _elapsed $t_start
        return 0
    fi
    local old_md5=$(cat "$LABEL_FILE" | sort)

    if [ "$new_md5" == "$old_md5" ]; then
        Info "文件未变化"
        _elapsed $t_start
        return 0
    fi

    local incr_dir="./dist/incr"
    local diff_files=$(diff <(echo "$new_md5") <(echo "$old_md5") | grep "^< " | sed -r 's#.*\s\*?./dist#./dist#g')
    Info "文件有变化:\n$diff_files"

    local base_suffix=""
    if [ -n "${INCR_BASE_VERSION:-}" ] && [ "${INCR_BASE_VERSION}" != "$version" ]; then
        base_suffix="-from-${INCR_BASE_VERSION}"
    fi
    local incr_zip_name="snippet-notes-${ARCH_TAG}-$version-incr${base_suffix}.zip"

    # 清理所有历史增量包及解包目录（用通配符，兼容旧版 incr.tar.gz.zip 命名、版本号/架构变化导致的残留）
    rm -rf "$incr_dir" dist/snippet-notes[-.]*incr*.zip && mkdir -p "$incr_dir"
    CheckOption "创建增量目录失败"

    if [ ! -f "$ZA" ]; then
        Error "未找到 7za（$ZA），请先执行 npm install"
        exit 1
    fi

    for file in $diff_files; do
        local abs_file=$(readlink -m "$file")
        local rel_path=${abs_file#$dist_dir/}
        local rel_dir=$(dirname "$rel_path")
        mkdir -p "$incr_dir/$rel_dir"
        CheckOption "创建增量目录失败"
        cp "$abs_file" "$incr_dir/$rel_path"
        CheckOption "复制文件失败"
    done

    Info "压缩增量文件到 $incr_zip_name"
    # 直接生成真正的 zip（旧实现用 tar 生成却套了 .zip 后缀，只能靠改名伪装）
    ( cd "$incr_dir" && "$ZA" a -tzip -bso0 -bsp0 "../$incr_zip_name" * )
    CheckOption "压缩增量包失败"

    # 更新标签文件（md5 信息暂存到 dist 下）
    echo "$new_md5" > "dist/$LABEL_FILE"
    _elapsed $t_start
}

# ===== 清理 =====
function clean(){
    _detect_platform
    Info "开始清理 $S_DIR/dist 目录"
    rm -rf "$S_DIR/dist/$BUILD_DIR" "$S_DIR/dist/incr"
    rm -rf "$S_DIR/dist/$OUTPUT_NAME"*.zip "$S_DIR/dist/$OUTPUT_NAME"*.zip.[0-9][0-9][0-9]
    Info "清理完成"
}

# ===== Squash 并推送 =====
function push(){
    local t_start=$(date +%s)

    local branch=$(git rev-parse --abbrev-ref HEAD)
    Info "当前分支: $branch"

    git fetch origin "$branch"
    CheckOption "git fetch 失败"

    local ahead=$(git rev-list --count @{u}..HEAD 2>/dev/null)
    if [ $? -ne 0 ]; then
        Error "没有上游分支，请先设置 upstream"
        exit 1
    fi

    if [ "$ahead" -eq 0 ]; then
        Info "没有需要推送的提交"
        _elapsed $t_start
        return
    fi

    if [ "$ahead" -eq 1 ]; then
        Info "仅 1 个提交，直接推送..."
        git push origin "$branch"
        CheckOption "git push 失败"
        Info "推送成功"
        _elapsed $t_start
        return
    fi

    local messages=$(git log --reverse --format="- %s" @{u}..HEAD | awk '!seen[$0]++')

    echo ""
    echo "以下 $ahead 个提交将被 squash 为 1 个提交："
    echo "$messages"
    echo ""
    read -p "是否继续? (y/N): " confirm
    if [ "$confirm" != "y" ] && [ "$confirm" != "Y" ]; then
        Info "已取消"
        _elapsed $t_start
        return
    fi

    Info "本地领先远程 ${ahead} 个提交，开始 squash..."

    git reset --soft HEAD~$ahead
    CheckOption "git reset 失败"

    local msg=$(echo "$messages"; echo "")
    git commit -e -m "$msg"
    CheckOption "git commit 失败"

    Info "Squash 完成，开始推送..."
    git push --force-with-lease origin "$branch"
    CheckOption "git push 失败"

    Info "推送成功"
    _elapsed $t_start
}

function release(){
    local t_start=$(date +%s)

    cd "$S_DIR" || exit 1

    local version=$(grep '"version"' "$PKG" | head -1 | awk -F '"' '{print $4}')
    if [ -z "$version" ]; then
        Error "无法读取版本号"
        exit 1
    fi
    if [[ ! "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
        Error "版本号格式不支持: $version（期望 x.y.z）"
        exit 1
    fi
    Info "发布版本: $version"

    local dirty
    dirty=$(git status --porcelain)
    CheckOption "git status 执行失败"
    if [ -n "$dirty" ]; then
        Error "工作区存在未提交的改动，请先提交或清理后再发布"
        echo "$dirty"
        exit 1
    fi

    local branch
    branch=$(git rev-parse --abbrev-ref HEAD 2>/dev/null)
    CheckOption "获取当前分支失败"
    if [ "$branch" == "HEAD" ]; then
        Error "当前处于 detached HEAD 状态，请先切换到分支后再发布"
        exit 1
    fi
    local upstream
    if ! upstream=$(git rev-parse --abbrev-ref --symbolic-full-name '@{u}' 2>/dev/null); then
        Error "当前分支没有上游分支，请先设置 upstream 并执行 ./dev.sh push"
        exit 1
    fi
    Info "当前分支: $branch（上游: $upstream）"
    git fetch origin
    CheckOption "git fetch 失败"
    local ahead behind
    ahead=$(git rev-list --count '@{u}..HEAD' 2>/dev/null)
    CheckOption "统计未推送提交失败"
    behind=$(git rev-list --count 'HEAD..@{u}' 2>/dev/null)
    CheckOption "统计远程领先提交失败"
    if [ "$ahead" -ne 0 ]; then
        Error "当前分支有 ${ahead} 个未推送提交，请先执行 ./dev.sh push"
        exit 1
    fi
    if [ "$behind" -ne 0 ]; then
        Error "当前分支落后远程 ${behind} 个提交，请先拉取并同步后再发布"
        exit 1
    fi

    local changelog="$S_DIR/change_log.txt"
    if [ ! -f "$changelog" ]; then
        Error "未找到变更日志: $changelog"
        exit 1
    fi
    if ! awk -v ver="$version" '{ line=$0; sub(/^[ \t]+/, "", line); sub(/[ \t\r]+$/, "", line); sub(/:$/, "", line); if (line == ver) found=1 } END { exit !found }' "$changelog"; then
        Error "change_log.txt 中未找到版本 ${version} 的变更记录，请先补充后再发布"
        exit 1
    fi

    if git rev-parse -q --verify "refs/tags/$version" >/dev/null 2>&1; then
        Error "本地已存在 tag: $version"
        exit 1
    fi
    local remote_tag
    if ! remote_tag=$(git ls-remote --tags origin "refs/tags/$version"); then
        Error "查询远程 tag 失败，请检查网络或远程仓库配置"
        exit 1
    fi
    if [ -n "$remote_tag" ]; then
        Error "远程已存在 tag: $version"
        exit 1
    fi

    Info "创建 tag: $version"
    git tag "$version"
    CheckOption "创建 tag 失败"

    Info "推送 tag 到远程并触发 GitHub Actions 自动发布..."
    if ! git push origin "refs/tags/$version"; then
        Error "推送 tag 失败，已删除本地 tag: $version"
        git tag -d "$version" >/dev/null 2>&1
        exit 1
    fi

    Info "已推送 tag ${version}，请前往 GitHub Actions 查看构建和 Release 发布进度"
    _elapsed $t_start
}

# ===== 更新 changelog =====
function chg(){
    local t_start=$(date +%s)
    local t_stamp=$(date '+%Y-%m-%d %H:%M:%S')
    local changelog="$S_DIR/change_log.txt"

    # 检查上游分支（用于对比本地未推送的提交）
    local upstream
    upstream=$(cd "$S_DIR" && git rev-parse --abbrev-ref @{u} 2>/dev/null)
    if [ -z "$upstream" ]; then
        Error "没有上游分支，请先设置 upstream"
        exit 1
    fi
    Info "对比上游: $upstream"

    # 上次执行 chg 的时间（记录在change_log.txt首行标记中，人工调整后旧记录不会被重复追加）
    local last_time
    last_time=$(head -1 "$changelog" | sed -n 's/^<!-- chg: \([0-9]\{4\}-[0-9]\{2\}-[0-9]\{2\} [0-9]\{2\}:[0-9]\{2\}:[0-9]\{2\}\) -->$/\1/p')

    # 获取范围内的提交记录（排除 merge 提交）：优先从上次执行时间开始；无记录时对比上游
    local new_entries
    if [ -n "$last_time" ]; then
        Info "从上次执行时间 $last_time 开始获取提交"
        new_entries=$(cd "$S_DIR" && git log --format="- %s" --no-merges --reverse --since="$last_time")
    else
        new_entries=$(cd "$S_DIR" && git log --format="- %s" --no-merges --reverse "@{u}..HEAD")
    fi

    if [ -z "$new_entries" ]; then
        Info "没有未推送的 git 提交记录"
        _elapsed $t_start
        return
    fi

    Info "发现新的提交记录："
    echo "$new_entries"

    # 将本次执行时间更新到change_log.txt首行标记（这些提交已纳入处理范围，人工调整后不再重复展示）
    if head -1 "$changelog" | grep -q '^<!-- chg: '; then
        sed -i "1c <!-- chg: $t_stamp -->" "$changelog"
    else
        sed -i "1i <!-- chg: $t_stamp -->" "$changelog"
    fi
    Info "已记录本次执行时间: $t_stamp"

    # 过滤掉已存在于 change_log.txt 中的条目，再插入到最新变更后
    local filtered=""
    while IFS= read -r entry; do
        if ! grep -qF -- "$entry" "$changelog" 2>/dev/null; then
            filtered="${filtered}${entry}"$'\n'
        fi
    done <<< "$new_entries"
    filtered=${filtered%$'\n'}

    if [ -z "$filtered" ]; then
        Info "所有条目均已存在，无需追加"
        _elapsed $t_start
        return
    fi

    Info "新增不重复的条目："
    echo "$filtered"

    # 追加到文件末尾：文件末尾无换行时补一个，避免新条目前出现多余空行
    if [ -s "$changelog" ] && [ -n "$(tail -c 1 "$changelog")" ]; then
        echo "" >> "$changelog"
    fi
    echo "$filtered" >> "$changelog"

    local count=$(echo "$filtered" | wc -l)
    Info "已追加 ${count} 条记录到 change_log.txt"
    _elapsed $t_start
}

# ===== 主入口 =====
case "$1" in
    new)
        incr_version "$2"
        ;;
    chg)
        chg
        ;;
    run)
        run
        ;;
    build)
        build
        ;;
    pack)
        pack
        ;;
    incr)
        incr "$2"
        ;;
    clean)
        clean
        ;;
    push)
        push
        ;;
    release)
        release
        ;;
    help|--help|-h)
        show_help
        ;;
    *)
        show_help
        exit 1
        ;;
esac
