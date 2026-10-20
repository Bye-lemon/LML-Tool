export const cases = {
  gfm: [
    "# 中文回复与 GFM",
    "",
    "第一行中文\n第二行中文",
    "",
    "~~删除内容~~ https://example.com/docs",
    "",
    "- [x] 已完成",
    "- [ ] 待处理",
    "",
    "1. 一级",
    "   - 二级 **加粗**",
    "     - 三级",
    "",
    "| 项目 | 数值 |",
    "| :--- | ---: |",
    "| 中文 | 42 |",
    "| 转义管道 | a\\|b |",
    "",
    "[外部链接](https://example.com/path?q=1&lang=zh)",
    "",
    "```ts",
    "const name: string = '中文';",
    "console.log(name);",
    "```",
  ].join("\n"),
  unfinished: "正文 **未闭合强调\n\n[未闭合链接](https://example.com\n\n```ts\nconst pending = '<span>';",
  fences:
    "```unknown-language\n<script>alert('源码')</script>\n```\n\n```powershell\nGet-Process | Select-Object -First 3\n```",
  security: "<script>alert(1)</script>\n\n[危险](javascript:alert)\n\n[外部](https://example.com)\n\n正常正文",
  boundaries:
    "---\ntitle: 不应变成元数据\n---\n\n中文**加粗**结尾，中文_斜体_结尾\n\n#标题无空格\n\nwww.example.com a@example.com\n\n- 外层\n  1. 内层\n\n| A | B |\n| --- | --- |\n| 一 | 二 |",
};
export const streamCases = [
  "```ts\nconst answer = 42;\n```",
  "[官方文档](https://example.com/docs)",
  "**中文强调** 和 _斜体_。",
  "| A | B |\n| --- | --- |\n| 一 | 二 |",
];
export const longReply = Array.from({ length: 80 }, (_, i) => `## 第 ${i + 1} 段\n\n${cases.gfm}`).join("\n\n");
