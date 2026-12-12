// 渲染进程：编辑器左侧行号列


// 更新左侧行号列（从0开始计数），保持与文本内容行数同步
/**
 * 更新编辑器左侧行号列
 * 
 * 标准做法（CodeMirror/Ace/Monaco 均采用此策略）：
 *   - 测量阶段：用隐藏 div 模拟 textarea 换行，计算每逻辑行的可视行数
 *   - 渲染阶段：从首个变更行开始全量重建 DOM（DOM 创建开销远小于测量开销）
 *   - 缓存：上次每行的可视行数 + 内容 + 宽度，用于增量跳过
 * 
 * 性能关键：offsetHeight 触发强制重排，只有内容/宽度变化时才需要重新测量。
 * 优化手段：通过正反向比较找到最小变更区间，只测变更行。
 */
const UpdateLastNoteGutter = (function(){
    var _prevContent = null;        // 上次完整内容
    var _prevWidth = null;           // 上次 textarea 可用宽度（px）
    var _prevVisualCounts = [];      // 上次每逻辑行的可视行数
    var _measureDiv = null;          // 复用的测量用隐藏 div
    var _prevFontSig = null;         // 上次测量时的字体签名（字体变化需重新测量）
    var _prevBase = null;            // 上次渲染的行号起始值（模式切换时需强制重绘）

    return function(content){
        var gutter = document.getElementById('last-note-gutter');
        var ta = document.getElementById('last-note');
        if (!gutter || !ta) return;

        // 行号列宽度随行号字号缩放（字体设置可改变侧栏字号）
        var CalcGutterWidth = function(digits){
            var gs = window.getComputedStyle(gutter);
            var font_size = parseFloat(gs.fontSize) || 12;
            return Math.min(140, Math.max(20, Math.round(digits * font_size * 0.667 + 8))) + 'px';
        };

        // 行号起始值：文件模式从1开始，笔记模式保持从0开始
        var lineNoBase = file_data.mode ? 1 : 0;

        // 0. 分割逻辑行（提前，用于估算 gutter 宽度）
        var lines = (content == null) ? [''] : content.split('\n');

        // 0a. 预先估算 gutter 宽度并设置，稳定 flex 布局后再测量 clientWidth
        //     估算值偏保守（按逻辑行数算位数），精确值在步骤 9 修正
        var estDigits = String(Math.max(0, lines.length - 1)).length;
        gutter.style.width = CalcGutterWidth(estDigits);

        var style = window.getComputedStyle(ta);

        // 1. 计算当前可用宽度（textarea 内容区宽度）
        var paddingLeft = parseFloat(style.paddingLeft) || 0;
        var paddingRight = parseFloat(style.paddingRight) || 0;
        var contentWidth = Math.max(0, ta.clientWidth - paddingLeft - paddingRight);

        // 1a. 编辑区隐藏时（md模式下last-note-wrapper不可见）clientWidth为0，
        //     此时按0宽度测量会产生错误的折行缓存，直接跳过等待可见时再测量
        if (contentWidth <= 0) return;

        // 5. 初始化/更新测量用隐藏 div
        if (!_measureDiv) {
            _measureDiv = document.createElement('div');
            _measureDiv.style.position = 'absolute';
            _measureDiv.style.visibility = 'hidden';
            _measureDiv.style.top = '-9999px';
            _measureDiv.style.left = '-9999px';
            _measureDiv.style.whiteSpace = 'pre-wrap';
            // 与 textarea 折行行为完全一致（textarea 无 word-break/overflow-wrap 设置）
            _measureDiv.style.wordBreak = 'normal';
            _measureDiv.style.overflowWrap = 'normal';
            _measureDiv.style.boxSizing = 'content-box';
            _measureDiv.style.padding = '0px';
            _measureDiv.style.border = '0';
            _measureDiv.style.margin = '0';
            document.body.appendChild(_measureDiv);
        }

        // 5a. 字体变化时（笔记/文件模式切换等宽字体、md笔记自动切换字体等）
        //     同步测量div字体并使缓存失效，否则折行测量全部不准
        var fontSig = style.fontFamily + '|' + style.fontSize + '|' + style.lineHeight + '|' + style.fontWeight;
        if (_prevFontSig !== fontSig) {
            _prevFontSig = fontSig;
            _measureDiv.style.font = style.font;
            _measureDiv.style.fontSize = style.fontSize;
            _measureDiv.style.fontFamily = style.fontFamily;
            _measureDiv.style.lineHeight = style.lineHeight;
            _measureDiv.style.fontWeight = style.fontWeight;
            _prevContent = null;
            _prevVisualCounts = [];
        }

        // 2. 字体、内容、宽度和行号起始值都没变 → 无需任何操作
        if (_prevWidth === contentWidth && content === _prevContent && _prevBase === lineNoBase) return;

        _measureDiv.style.width = contentWidth + 'px';

        // 3.5 从测量 div 实测单行实际高度（比解析 style.lineHeight 精确）
        _measureDiv.textContent = 'x';
        var actualLineHeight = _measureDiv.offsetHeight;

        // 批量测量 [from, to) 行的可视行数：拼HTML一次性写入再统一读取高度，
        // 全程只触发一次强制布局（逐行 set+read 会每行都强制布局，大文件时慢一个数量级）
        var MeasureLines = function(from, to){
            var counts = new Array(Math.max(0, to - from));
            if(to <= from) return counts;
            var parts = new Array(to - from);
            for(var i = from; i < to; i++){
                // 转义文本避免内容中的标签被解析（& < > 足够，引号在文本节点无影响）
                parts[i - from] = '<div>' + String(lines[i] == '' ? ' ' : lines[i]).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') + '</div>';
            }
            _measureDiv.innerHTML = parts.join('');
            var nodes = _measureDiv.childNodes;
            for(var i = 0; i < nodes.length; i++){
                counts[i] = Math.max(1, Math.ceil(nodes[i].offsetHeight / actualLineHeight - 0.001));
            }
            _measureDiv.textContent = '';
            return counts;
        };

        // 4. 计算每逻辑行的可视行数（行号起始值变化时走全量重建，否则内容未变时增量路径会跳过重绘）
        var cacheValid = (_prevWidth === contentWidth && _prevVisualCounts.length > 0 && _prevBase === lineNoBase);
        var visualCounts = new Array(lines.length);
        var totalVisual = 0;      // 总可视行数
        var startIdx = 0;         // 第一个需要重建 DOM 的逻辑行索引
        var suffixStart, oldSuffixStart; // 变更区间结束位置（增量渲染用）

        if (cacheValid) {
            // ----- 6a. 缓存有效：增量计算，只测变更行 -----
            var prevLines = _prevContent.split('\n');

            // 正向查找第一个变更行
            startIdx = 0;
            var minLen = Math.min(prevLines.length, lines.length);
            while (startIdx < minLen && prevLines[startIdx] === lines[startIdx]) startIdx++;

            if (startIdx < lines.length || lines.length !== prevLines.length) {
                // 反向查找最后一个变更行（从末尾向 startIdx 比较）
                suffixStart = lines.length;
                oldSuffixStart = prevLines.length;
                var li = prevLines.length - 1;
                var ci = lines.length - 1;
                while (li >= startIdx && ci >= startIdx && prevLines[li] === lines[ci]) {
                    li--;
                    ci--;
                }
                suffixStart = ci + 1;
                oldSuffixStart = li + 1;

                // 复制未变化的前缀
                for (var i = 0; i < startIdx; i++) {
                    visualCounts[i] = _prevVisualCounts[i];
                    totalVisual += visualCounts[i];
                }

                // 测量变更区间 [startIdx, suffixStart)
                var m_counts = MeasureLines(startIdx, suffixStart);
                for (var i = startIdx; i < suffixStart; i++) {
                    visualCounts[i] = m_counts[i - startIdx];
                    totalVisual += visualCounts[i];
                }

                // 复制未变化的后缀
                var offset = oldSuffixStart - suffixStart;
                for (var i = suffixStart; i < lines.length; i++) {
                    visualCounts[i] = _prevVisualCounts[i + offset];
                    totalVisual += visualCounts[i];
                }
            } else {
                // 完全没变化（极罕见，前面的 early-exit 应已拦截）
                return;
            }
        } else {
            // ----- 6b. 缓存无效：全量测量所有行 -----
            var m_counts = MeasureLines(0, lines.length);
            for (var i = 0; i < lines.length; i++) {
                visualCounts[i] = m_counts[i];
                totalVisual += visualCounts[i];
            }
        }

        // 7. 渲染 gutter 行号 DOM
        if (cacheValid) {
            // ----- 7a. 增量更新：只重建变更区间 [startIdx, suffixStart)，保留未变化后缀节点 -----
            // 删除旧变更区间节点 [startIdx, oldSuffixStart)
            var delEnd = Math.min(oldSuffixStart, gutter.childNodes.length);
            if (startIdx < delEnd) {
                var range = document.createRange();
                range.setStart(gutter, startIdx);
                range.setEnd(gutter, delEnd);
                range.deleteContents();
            }
            // 创建新变更区间节点 [startIdx, suffixStart)（空区间则不创建）
            var frag = document.createDocumentFragment();
            for (var i = startIdx; i < suffixStart; i++) {
                var cnt = visualCounts[i];
                var lnDiv = document.createElement('div');
                lnDiv.className = 'gutter-line';
                lnDiv.textContent = String(i + lineNoBase);
                lnDiv.style.height = (cnt * actualLineHeight) + 'px';
                frag.appendChild(lnDiv);
            }
            // 插入到 startIdx 位置（旧后缀节点之前）
            if (startIdx < gutter.childNodes.length) {
                gutter.insertBefore(frag, gutter.childNodes[startIdx]);
            } else {
                gutter.appendChild(frag);
            }
            // 若行数变化，更新后缀节点的行号和高度
            if (lines.length !== _prevContent.split('\n').length) {
                for (var i = suffixStart; i < lines.length; i++) {
                    var node = gutter.childNodes[i];
                    if (node) {
                        node.textContent = String(i + lineNoBase);
                        node.style.height = (visualCounts[i] * actualLineHeight) + 'px';
                    }
                }
            }
        } else {
            // ----- 7b. 全量重建：拼HTML一次性写入（比逐个createElement快数倍，行号为纯数字无转义问题） -----
            var html_parts = new Array(lines.length);
            for (var i = 0; i < lines.length; i++) {
                html_parts[i] = '<div class="gutter-line" style="height:' + (visualCounts[i] * actualLineHeight) + 'px">' + (i + lineNoBase) + '</div>';
            }
            gutter.innerHTML = html_parts.join('');
        }

        // 8. 缓存当前状态
        _prevContent = content;
        _prevWidth = contentWidth;
        _prevVisualCounts = visualCounts;
        _prevBase = lineNoBase;

        // 9. 自动调整 gutter 宽度（依据最大行号位数）
        try {
            var digits = String(Math.max(0, totalVisual - 1)).length;
            gutter.style.width = CalcGutterWidth(digits);
        } catch(e) { /* ignore */ }
    };
})();
