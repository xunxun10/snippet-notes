# Markdown 本地模式测试文档

> 本文档用于测试 snippet-note 的「本地 md 模式」渲染效果。
> 内容覆盖 CommonMark / GFM 常用语法、常用 HTML 标签以及 Mermaid 流程图。

---

## 1. 标题

### 三级标题

#### 四级标题

##### 五级标题

###### 六级标题

## 2. 文本样式

普通文本、**加粗**、*斜体*、***加粗斜体***、~~删除线~~、`行内代码`。

转义字符测试：\*不是斜体\*、\# 不是标题、\[不是链接\]。

下划线 HTML：<u>这是下划线文本</u>

上标 / 下标：H<sub>2</sub>O、E = mc<sup>2</sup>

高亮：<mark>高亮文本</mark>

键盘按键：<kbd>Ctrl</kbd> + <kbd>S</kbd>

换行测试：第一行  
第二行（上一行行尾两个空格，形成硬换行）

分割线：

---

## 3. 链接与图片

外部链接：[OpenCode](https://opencode.ai)

自动链接：<https://www.example.com>

相对链接：[回到顶部](#markdown-本地模式测试文档)

行内图片：

![示例图片](data:image/svg+xml;base64,PHN2ZyB4bWxucz0naHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmcnIHdpZHRoPScxODAnIGhlaWdodD0nNDgnPjxyZWN0IHdpZHRoPScxODAnIGhlaWdodD0nNDgnIHJ4PSc4JyBmaWxsPScjNGE5MGQ5Jy8+PHRleHQgeD0nOTAnIHk9JzMwJyBmb250LXNpemU9JzE0JyBmaWxsPSd3aGl0ZScgdGV4dC1hbmNob3I9J21pZGRsZSc+TWFya2Rvd24gSW1hZ2U8L3RleHQ+PC9zdmc+)

## 4. 列表

### 无序列表

- 苹果
- 香蕉
  - 小米蕉
  - 皇帝蕉
- 橙子

### 有序列表

1. 第一步：编写测试数据
2. 第二步：打开本地 md 文件
3. 第三步：检查渲染效果
   1. 检查标题
   2. 检查表格
   3. 检查 HTML 与图表

### 任务列表（GFM）

- [x] 支持 Markdown 基础语法
- [x] 支持 GFM 表格与任务列表
- [ ] 支持 Mermaid 图表渲染
- [ ] 支持自定义主题

### 嵌套混合列表

1. 项目 A
   - 子项 A-1
   - 子项 A-2
     - 子项 A-2-a
2. 项目 B
   - 子项 B-1

## 5. 引用

> 一级引用文本。
>
> > 二级引用文本。
>
> 回到一级引用，**支持行内格式**。

## 6. 代码

行内代码：`const a = 1;`

JavaScript 代码块：

```javascript
// 计算斐波那契数列
function fib(n) {
    if (n <= 1) return n;
    return fib(n - 1) + fib(n - 2);
}
console.log(fib(10)); // 55
```

Python 代码块：

```python
def greet(name: str) -> str:
    """返回问候语"""
    return f"Hello, {name}!"


if __name__ == "__main__":
    print(greet("snippet-note"))
```

无语言标记的代码块：

```
纯文本代码块
    保留 4 个空格缩进
    <div>不会被解析为 HTML</div>
```

## 7. 表格（GFM）

| 功能 | 状态 | 说明 |
| :--- | :---: | ---: |
| Markdown 基础语法 | ✅ | 标题、列表、引用等 |
| GFM 表格 | ✅ | 支持对齐 |
| 任务列表 | ✅ | 复选框 |
| Mermaid | ⏳ | 待验证 |
| HTML 标签 | ✅ | 块级 HTML |

## 8. 常用 HTML 标签

### 8.1 段落与 div

<p>这是一个 HTML 段落（p 标签）。</p>

<div style="padding: 8px 12px; border-left: 4px solid #4a90d9; background-color: #eef5fc; color: #333;">
  这是一个 div 块，带边框、内边距和背景色。
</div>

### 8.2 居中

<center>这段文字使用 center 标签居中显示。</center>

### 8.3 HTML 表格

<table border="1" cellpadding="6" cellspacing="0">
  <caption>HTML 表格测试</caption>
  <thead>
    <tr>
      <th>名称</th>
      <th>类型</th>
      <th colspan="2">备注</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td>单元格 A</td>
      <td>文本</td>
      <td colspan="2">合并两列</td>
    </tr>
    <tr>
      <td rowspan="2">跨两行</td>
      <td><strong>加粗</strong></td>
      <td>行 2 列 3</td>
      <td>行 2 列 4</td>
    </tr>
    <tr>
      <td><em>斜体</em></td>
      <td>行 3 列 3</td>
      <td>行 3 列 4</td>
    </tr>
  </tbody>
</table>

### 8.4 行内 HTML

<p>
  行内标签测试：<b>b 加粗</b>、<i>i 斜体</i>、<u>u 下划线</u>、
  <s>s 删除线</s>、<code>code 代码</code>、<mark>mark 高亮</mark>、
  <small>small 小号字</small>、<a href="https://example.com">a 链接</a>。
</p>

### 8.5 图片与分割线

<img src="data:image/svg+xml;base64,PHN2ZyB4bWxucz0naHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmcnIHdpZHRoPScyNDAnIGhlaWdodD0nNjAnPjxyZWN0IHdpZHRoPScyNDAnIGhlaWdodD0nNjAnIHJ4PScxMCcgZmlsbD0nIzJlY2M3MScvPjx0ZXh0IHg9JzEyMCcgeT0nMzcnIGZvbnQtc2l6ZT0nMTYnIGZpbGw9J3doaXRlJyB0ZXh0LWFuY2hvcj0nbWlkZGxlJz5IVE1MIEltYWdlIFRhZzwvdGV4dD48L3N2Zz4=" alt="HTML 图片" width="240" height="60" />

<hr />

## 9. Mermaid 流程图

### 9.1 基础流程图

```mermaid
flowchart TD
    A[开始] --> B{是否已登录?}
    B -- 是 --> C[进入首页]
    B -- 否 --> D[跳转登录页]
    D --> E[输入账号密码]
    E --> F{校验通过?}
    F -- 是 --> C
    F -- 否 --> G[提示错误信息]
    G --> E
    C --> H[结束]
```

### 9.2 横向流程图

```mermaid
flowchart LR
    A[读取 md 文件] --> B[解析 Markdown]
    B --> C{是否包含 HTML?}
    C -- 是 --> D[净化并渲染 HTML 块]
    C -- 否 --> E[按普通块渲染]
    D --> F[生成预览]
    E --> F
    F --> G[显示到编辑器]
```

### 9.3 时序图

```mermaid
sequenceDiagram
    autonumber
    participant U as 用户
    participant E as 编辑器
    participant P as 解析器
    participant R as 渲染器
    U->>E: 打开本地 md 文件
    E->>P: 读取文件内容
    P->>P: 解析 Markdown 语法
    P-->>R: 返回语法树
    R-->>E: 渲染为可视内容
    E-->>U: 展示渲染结果
    Note over U,E: 本文档用于验证以上流程
```

### 9.4 类图

```mermaid
classDiagram
    class Note {
        +String title
        +String content
        +Date createdAt
        +save()
        +delete()
    }
    class MdFile {
        +String path
        +Boolean readonly
        +open()
        +save()
    }
    class Renderer {
        +render(markdown)
        +clear()
    }
    Note <|-- MdFile
    Renderer --> Note : renders
```

### 9.5 饼图

```mermaid
pie title Markdown 语法覆盖比例
    "基础语法" : 40
    "GFM 扩展" : 25
    "HTML 标签" : 20
    "Mermaid 图表" : 15
```

### 9.6 甘特图

```mermaid
gantt
    title 测试计划
    dateFormat YYYY-MM-DD
    section 准备阶段
    编写测试数据        :done,    a1, 2026-12-01, 2d
    准备测试环境        :done,    a2, after a1, 1d
    section 测试阶段
    Markdown 语法测试   :active,  b1, after a2, 2d
    HTML 标签测试       :         b2, after b1, 1d
    Mermaid 图表测试    :         b3, after b2, 2d
    section 收尾阶段
    汇总问题            :         c1, after b3, 1d
```

## 10. 数学公式（LaTeX，需在 MD 配置中开启）

行内公式：$E = mc^2$

块级公式：

$$
\int_{-\infty}^{\infty} e^{-x^2} \, dx = \sqrt{\pi}
$$

## 11. 脚注与定义（扩展语法，视渲染器支持情况）

脚注示例[^1]。

[^1]: 这是一个脚注定义。

术语
: 定义列表的说明文本（非 CommonMark 标准）。

## 12. 综合内容

> **提示**
>
> 1. 先切换为 md 模式；
> 2. 确认表格、任务列表、代码高亮正常；
> 3. 检查 HTML 块是否按预期渲染；
> 4. 检查 Mermaid 代码块当前是渲染为图表，还是仅作为代码块显示。

最后更新：2026-12-13
