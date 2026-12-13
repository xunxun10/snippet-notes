---
name: demo-skill
description: 这是一个用于验证 Snippet Notes 本地文件模式下 frontmatter 显示效果的示例 skill。它的 description 故意写成较长的一段，用来检查说明文字是否独占一行并自动折行，而不是和 name 挤在一起变成大标题。
---

# Demo Skill

## 用途

这个文件用来验证：

1. 顶部 YAML frontmatter 中的 `name` 和 `description` 分别占一行；
2. 超长 description 能按窗口宽度自动折行；
3. 切回文本模式后，内容仍然是 `---` 包裹的原始格式。

## 步骤

- 用 Snippet Notes 打开这个文件（本地文件模式）；
- 点击顶部 M 按钮进入 Markdown 编辑模式；
- 观察顶部说明的换行效果；
- 再切回文本模式，检查首尾的 `---` 是否保持不变。

```js
console.log('hello skill');
```

