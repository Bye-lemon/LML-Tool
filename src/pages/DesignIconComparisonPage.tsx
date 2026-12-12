import { useEffect, useState } from "react";
import { PageShell } from "@/components/layout/PageShell";
import { ToolPageHead } from "@/components/layout/ToolPageHead";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TOOL_ICONS } from "@/lib/tool-icons";

interface IconSpec {
  id: string;
  label: string;
  code: number;
  glyph: string;
  note?: string;
}

const SPECS: IconSpec[] = [
  { id: "smart-input", label: "智能输入法", code: 0xe765, glyph: "Keyboard" },
  {
    id: "ec2",
    label: "EC2 机器",
    code: 0xe950,
    glyph: "Server",
    note: "服务器；保持与存储/资源类图标区分。",
  },
  { id: "net-interface", label: "网卡配置", code: 0xe968, glyph: "Network" },
  { id: "nav", label: "网页导航", code: 0xe71b, glyph: "Link" },
  { id: "pdf-viewer", label: "PDF 注释查看器", code: 0xe9f9, glyph: "ReportDocument" },
  { id: "doc-lint", label: "文档体检", code: 0xe73e, glyph: "FileCheck" },
  { id: "code-stats", label: "代码量统计", code: 0xe9d2, glyph: "ChartColumn" },
  { id: "font-lab", label: "字体排版实验室", code: 0xe8d2, glyph: "Font" },
  { id: "image-gen", label: "GPT-Image 生图", code: 0xeb9f, glyph: "Photo2" },
  { id: "nlp", label: "分词实验室", code: 0xe8a5, glyph: "Document" },
  { id: "toolchains-dev", label: "环境诊断", code: 0xe9d5, glyph: "ClipboardCheck" },
  { id: "mirrors", label: "软件源与下载", code: 0xe7b8, glyph: "Layers" },
];

const SIZES = [16, 20, 24, 32] as const;

export default function DesignIconComparisonPage() {
  const [size, setSize] = useState<(typeof SIZES)[number]>(20);
  const [fontState, setFontState] = useState<"checking" | "available" | "missing">(() =>
    typeof document === "undefined" || !document.fonts ? "missing" : "checking",
  );

  useEffect(() => {
    const fonts = document.fonts;
    if (!fonts) return;
    let cancelled = false;
    void fonts
      .load('16px "Segoe Fluent Icons"')
      .then(() => {
        if (!cancelled) setFontState(fonts.check('16px "Segoe Fluent Icons"') ? "available" : "missing");
      })
      .catch(() => {
        if (!cancelled) setFontState("missing");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <PageShell wide>
      <ToolPageHead
        title="业务图标规范"
        help="全站业务图标使用 Segoe Fluent Icons；本页展示统一尺寸、码位和回退规则，不提供第二套图标入口。"
      />

      <div className="space-y-5">
        <section className="bg-card rounded-xl border p-4" aria-labelledby="icon-rule-heading">
          <h2 id="icon-rule-heading" className="text-sm font-semibold">
            规范
          </h2>
          <ul className="text-muted-foreground mt-2 list-disc space-y-1 pl-5 text-xs">
            <li>业务图标统一从 `@/components/ui/fluent-icons` 具名导入；禁止直接使用 icon font 字符或第二套图标库。</li>
            <li>默认 20px；紧凑工具栏可用 16px。图标随文字颜色继承，不单独设置 fill。</li>
            <li>纯图标按钮必须有可访问名称；装饰图标由组件默认 `aria-hidden`。</li>
            <li>Windows 10 使用 Segoe MDL2 Assets 回退；其他平台保留字体回退，页面不得依赖字形才能表达含义。</li>
          </ul>
          <p className="mt-3 text-xs" role="status">
            {fontState === "checking" && "正在检查 Segoe Fluent Icons 字体…"}
            {fontState === "available" && "已检测到 Segoe Fluent Icons。"}
            {fontState === "missing" &&
              "未检测到 Segoe Fluent Icons；下方字形可能回退到 Segoe MDL2 Assets 或其他字体。"}
          </p>
        </section>

        <section className="bg-card rounded-xl border p-4" aria-labelledby="icon-size-heading">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="icon-size-heading" className="text-sm font-semibold">
              实际尺寸
            </h2>
            <div className="flex items-center gap-1.5" role="group" aria-label="图标尺寸">
              {SIZES.map((value) => (
                <Button
                  key={value}
                  type="button"
                  size="sm"
                  variant={size === value ? "secondary" : "ghost"}
                  aria-pressed={size === value}
                  onClick={() => setSize(value)}
                >
                  {value}px
                </Button>
              ))}
            </div>
          </div>
          <div className="mt-3 overflow-x-auto">
            <Table className="w-full min-w-[38rem] border-collapse text-left text-sm">
              <TableCaption className="sr-only">业务 Segoe Fluent Icons 规范对照</TableCaption>
              <TableHeader>
                <TableRow className="text-muted-foreground border-b text-xs">
                  <TableHead scope="col" className="px-2 py-2 font-medium">
                    业务入口
                  </TableHead>
                  <TableHead scope="col" className="px-2 py-2 font-medium">
                    图标
                  </TableHead>
                  <TableHead scope="col" className="px-2 py-2 font-medium">
                    码位 / 名称
                  </TableHead>
                  <TableHead scope="col" className="px-2 py-2 font-medium">
                    使用规则
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {SPECS.map((spec) => {
                  const Icon = TOOL_ICONS[spec.id];
                  return (
                    <TableRow key={spec.id} className="border-border/60 border-b last:border-0">
                      <TableHead scope="row" className="px-2 py-2 font-normal">
                        {spec.label}
                      </TableHead>
                      <TableCell className="px-2 py-2">
                        <span className="bg-muted/50 inline-flex items-center justify-center rounded-md border p-1">
                          {Icon ? <Icon aria-hidden="true" style={{ width: size, height: size }} /> : "—"}
                        </span>
                      </TableCell>
                      <TableCell className="px-2 py-2 font-mono text-xs">
                        U+{spec.code.toString(16).toUpperCase()} · {spec.glyph}
                      </TableCell>
                      <TableCell className="text-muted-foreground px-2 py-2 text-xs">
                        {spec.note ?? "标准业务图标；保持单色实心。"}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </section>

        <section className="bg-card rounded-xl border p-4" aria-labelledby="icon-impl-heading">
          <h2 id="icon-impl-heading" className="text-sm font-semibold">
            实现约束
          </h2>
          <ol className="text-muted-foreground mt-2 list-decimal space-y-1 pl-5 text-xs">
            <li>新增图标先确认 Segoe Fluent Icons 中存在对应字形，再写入 `fluent-icons.tsx` 的码位表。</li>
            <li>不直接写 `font-family: "Segoe Fluent Icons"`；组件统一封装字体、尺寸和 SVG 缩放。</li>
            <li>同一层级只用一种图标语言；图标不承担唯一语义，可访问名称和文字说明必须保留。</li>
          </ol>
        </section>
      </div>
    </PageShell>
  );
}
