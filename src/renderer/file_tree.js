// 本地文件模式左侧文件树
// 以当前文件所在目录为根，懒加载子目录，仅显示文件夹与 .md 文件。
// 列默认展开，由文件树右边界中间的伸缩开关收起/展开。
(function(){
    let visible = false;
    let root = '';          // 原始根目录路径
    let root_key = '';      // 归一化比较键
    let active = '';        // 当前文件原始路径
    let cache = new Map();  // key -> { entries, error }
    let pending = new Set();
    let expanded = new Set();
    let last_scrolled_active = '';
    let $body = null;
    let inited = false;

    function Key(p){
        let s = String(p || '').replace(/\\/g, '/');
        // Windows 路径大小写不敏感，统一小写用于比较
        if(/^[A-Za-z]:/.test(s)){ s = s.toLowerCase(); }
        return s;
    }

    function DirOf(p){
        let s = String(p || '');
        let i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
        if(i < 0){ return ''; }
        let dir = s.slice(0, i);
        if(dir === ''){ return '/'; }                       // unix 根目录
        if(/^[A-Za-z]:$/.test(dir)){ return dir + '\\'; }   // windows 盘符根目录
        return dir;
    }

    function BaseName(p){
        let s = String(p || '').replace(/[\\/]+$/, '');
        let i = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
        return i >= 0 ? s.slice(i + 1) : s;
    }

    function IsUnderRoot(key){
        if(!root_key){ return false; }
        if(key === root_key){ return true; }
        return key.indexOf(root_key.replace(/\/+$/, '') + '/') === 0;
    }

    function EnsureDom(){
        if(inited){ return; }
        inited = true;
        $body = $('#file-tree-body');

        $('#file-tree-refresh').on('click', function(e){
            e.preventDefault();
            e.stopPropagation();
            RefreshRoot();
        });

        // 事件委托：文件夹展开/收起，文件在当前窗口打开
        $body.on('click', '.ft-row', function(){
            let row = $(this);
            let p = row.attr('data-path');
            if(row.attr('data-dir') === '1'){
                let key = Key(p);
                if(expanded.has(key)){ expanded.delete(key); }
                else { expanded.add(key); }
                Render();
            }else if(p){
                DoOpenFiles([p]);
            }
        });
    }

    function LoadDir(dir){
        let key = Key(dir);
        if(!dir || cache.has(key) || pending.has(key)){ return; }
        pending.add(key);
        CallSys('list-md-dir', {path: dir});
    }

    function BuildNode(entry, depth, parent){
        let key = Key(entry.path);
        let is_dir = !!entry.isDir;
        let open = is_dir && expanded.has(key);

        let row = $('<div class="ft-row"></div>')
            .attr('data-path', entry.path)
            .attr('data-dir', is_dir ? '1' : '0')
            .attr('title', entry.path)
            .css('padding-left', (8 + depth * 14) + 'px');

        row.append($('<span class="ft-caret"></span>').text(is_dir ? (open ? '▾' : '▸') : '\u00a0'));
        row.append($('<span class="ft-icon glyphicon"></span>')
            .addClass(is_dir ? (open ? 'glyphicon-folder-open' : 'glyphicon-folder-close') : 'glyphicon-file'));
        row.append($('<span class="ft-name"></span>').text(entry.name || ''));
        if(is_dir){ row.addClass('is-dir'); }
        if(!is_dir && key === Key(active)){ row.addClass('active'); }

        let node = $('<div class="ft-node"></div>').append(row);
        parent.append(node);

        if(is_dir && open){
            let child = $('<div class="ft-children"></div>');
            let data = cache.get(key);
            if(!data){
                child.append('<div class="ft-loading">加载中...</div>');
                if(visible){ LoadDir(entry.path); }
            }else if(data.error){
                child.append($('<div class="ft-error"></div>').text('无法读取：' + data.error));
            }else if(!data.entries.length){
                child.append('<div class="ft-empty">（空）</div>');
            }else{
                for(let e of data.entries){ BuildNode(e, depth + 1, child); }
            }
            node.append(child);
        }
    }

    function ScrollActiveIntoView(){
        let box = document.getElementById('file-tree');
        let el = $body.find('.ft-row.active')[0];
        if(!box || !el){ return; }
        let key = Key(active);
        if(key === last_scrolled_active){ return; }
        last_scrolled_active = key;
        let br = box.getBoundingClientRect();
        let er = el.getBoundingClientRect();
        if(er.top < br.top){ box.scrollTop += er.top - br.top; }
        else if(er.bottom > br.bottom){ box.scrollTop += er.bottom - br.bottom; }
    }

    function Render(){
        EnsureDom();
        let box = document.getElementById('file-tree');
        let keep = box ? box.scrollTop : 0;

        $body.empty();
        $('#file-tree-root').text(root ? BaseName(root) : '').attr('title', root || '');

        if(!root){
            $body.append('<div class="ft-empty">未打开文件</div>');
            return;
        }
        let data = cache.get(root_key);
        if(!data){
            $body.append('<div class="ft-loading">加载中...</div>');
            if(visible){ LoadDir(root); }
            return;
        }
        if(data.error){
            $body.append($('<div class="ft-error"></div>').text('无法读取目录：' + data.error));
            return;
        }
        if(!data.entries.length){
            $body.append('<div class="ft-empty">（无 md 文件）</div>');
            return;
        }
        for(let entry of data.entries){ BuildNode(entry, 0, $body); }
        if(box){ box.scrollTop = keep; }
        ScrollActiveIntoView();
    }

    function RefreshForCurrentFile(){
        EnsureDom();
        if(!file_data.mode){ Reset(); return; }
        let f = (typeof CurFile === 'function') ? CurFile() : null;
        if(!f || !f.path){
            root = ''; root_key = ''; active = '';
            cache.clear(); pending.clear(); expanded.clear();
            Render();
            return;
        }
        active = f.path;
        let dir = DirOf(f.path);
        if(Key(dir) !== root_key){
            root = dir;
            root_key = Key(dir);
            cache.clear(); pending.clear(); expanded.clear();
            last_scrolled_active = '';
            Render();
            if(visible){ LoadDir(root); }
        }else{
            Render();
        }
    }

    function SetVisible(v){
        EnsureDom();
        let was_visible = visible;
        visible = !!v;
        if(!visible){ return; }
        // 从收起状态展开时，重新定位到当前文件
        if(!was_visible){ last_scrolled_active = ''; }
        if(!root){ RefreshForCurrentFile(); return; }
        Render();
        LoadDir(root);
    }

    function RefreshRoot(){
        if(!root){ return; }
        cache.clear();
        pending.clear();
        Render();
        if(visible){ LoadDir(root); }
    }

    // 让指定目录缓存失效（新文件出现/文件删除/目录内容变化）
    function InvalidateDir(dir){
        if(!dir){ return; }
        let key = Key(dir);
        if(key === root_key){
            cache.delete(key);
            pending.delete(key);
            if(visible){
                Render();
                LoadDir(root);
            }
        }else if(expanded.has(key)){
            cache.delete(key);
            pending.delete(key);
            if(visible){ Render(); }
        }
    }

    function InvalidatePath(path){
        if(path){ InvalidateDir(DirOf(path)); }
    }

    function OnDirListed(v){
        if(!v || !v.path){ return; }
        let key = Key(v.path);
        pending.delete(key);
        // 根目录已切换时，忽略旧目录的迟到结果
        if(!IsUnderRoot(key)){ return; }
        cache.set(key, {entries: v.entries || [], error: v.error || ''});
        if(visible){ Render(); }
    }

    function Reset(){
        EnsureDom();
        visible = false;
        root = ''; root_key = ''; active = '';
        cache.clear(); pending.clear(); expanded.clear();
        last_scrolled_active = '';
        if($body){ $body.empty(); }
        $('#file-tree-root').text('').attr('title', '');
    }

    window.FileTree = {
        setVisible: SetVisible,
        refreshForCurrentFile: RefreshForCurrentFile,
        invalidatePath: InvalidatePath,
        onDirListed: OnDirListed,
        reset: Reset,
    };
})();
