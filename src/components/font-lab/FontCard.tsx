import type { ReactNode as DataGridRowContent } from "react";
import { DataGridRecords } from "@/components/ui/data-grid";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import {
  DataGridColumns,
  DataGridCaption,
  DataGridRow,
  DataGridHead,
  DataGridCell,
  DataGridScrollRegion,
} from "@/components/ui/data-grid";
import { type ReactNode } from "react";
import { FileDropzone } from "@/components/ui/file-dropzone";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { isTauriRuntime } from "@/lib/tools";
import { formatFileSize } from "@/lib/base64";
import type { FontInfo, FontSlot } from "@/lib/font-lab/types";

interface Props {
  slot: FontSlot;
  info?: FontInfo;
  size: number;
  busy: boolean;
  onFile: (file: File) => void;
  onNativePick: () => void;
  onFace: (index: number) => void;
  systemPicker?: ReactNode;
}
export function FontCard({ slot, info, size, busy, onFile, onNativePick, onFace, systemPicker }: Props) {
  const label = slot === "cjk" ? "CJK 字体" : "西文字体";
  const units = (value: number | null) =>
    value === null ? "未提供" : `${value} · ${((value / info!.unitsPerEm) * size).toFixed(2)} px`;
  return (
    <Card className="h-full shadow-none">
      <CardHeader className="flex flex-row items-start justify-between gap-3 pb-3">
        <div className="min-w-0 space-y-1">
          {info && <p className="text-muted-foreground text-xs">{label}</p>}
          <CardTitle className="truncate text-base" title={info?.family}>
            {info?.family ?? label}
          </CardTitle>
          <p className="text-muted-foreground truncate text-xs" title={info?.fileName}>
            {info ? `${info.subfamily} · ${info.fileName}` : null}
          </p>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <FileDropzone
          label={info ? `替换${label}` : `选择${label}`}
          inputLabel={`导入${label}`}
          accept=".ttf,.otf,.ttc,.otc,.woff,.woff2"
          hint="TTF / OTF / TTC / OTC / WOFF / WOFF2 · 最大 64 MiB，本机解析"
          disabled={busy}
          onNativePick={isTauriRuntime() ? onNativePick : undefined}
          onFiles={(files) => {
            if (files[0]) onFile(files[0]);
          }}
        />
        {systemPicker}
        {info ? (
          <>
            <div className="responsive-metrics gap-2 border-y py-3">
              {[
                { label: "字符数 · cmap", value: info.characterCount.toLocaleString() },
                { label: "字形数 · maxp", value: info.glyphCount.toLocaleString() },
                { label: "文件大小", value: formatFileSize(info.fileSize) },
              ].map((item) => (
                <div key={item.label}>
                  <p className="text-muted-foreground text-xs">{item.label}</p>
                  <p className="mt-1 font-mono text-lg font-medium tabular-nums">{item.value}</p>
                </div>
              ))}
            </div>
            {info.faces.length > 1 && (
              <label className="flex items-center gap-3 text-xs">
                集合字面
                <NativeSelect
                  aria-label={`${label}集合字面`}
                  className="bg-background min-w-0 flex-1 rounded-md border p-2"
                  value={info.faceIndex}
                  disabled={busy}
                  onChange={(e) => onFace(Number(e.target.value))}
                >
                  {info.faces.map((face, index) => (
                    <NativeSelectOption key={index} value={index}>
                      {index}: {face}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </label>
            )}
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
              <span>{info.format}</span>
              <span>
                UPM <b className="font-mono">{info.unitsPerEm}</b>
              </span>
              <span>
                预览字号 <b className="font-mono">{size.toFixed(1)} px</b>
              </span>
            </div>
            <details className="text-xs">
              <summary className="text-muted-foreground cursor-pointer">字体度量、覆盖范围与可变轴</summary>
              <DataGridScrollRegion label={`${label}度量，可横向滚动`} axis="horizontal">
                <DataGridRecords
                  unwrapped
                  aria-label={`${label}度量`}
                  className="w-full text-left text-xs tabular-nums"
                  records={(["hhea", "typo", "win"] as const).map((source, __gridIndex) => {
                    return {
                      id: String(source),
                      cells: [
                        <DataGridHead scope="row" className="h-auto py-2 font-medium">
                          {source === "hhea" ? "hhea" : source === "typo" ? "OS/2 Typo" : "OS/2 Win"}
                        </DataGridHead>,
                        ...(["ascent", "descent", "lineGap"] as const).map((field) => (
                          <DataGridCell className="py-2 font-mono text-[11px]" key={field}>
                            {info.metrics[source] ? units(info.metrics[source]![field]) : "未提供"}
                          </DataGridCell>
                        )),
                      ],
                      renderRow: (__gridCells: DataGridRowContent) => (
                        <DataGridRow className="border-b last:border-0">{__gridCells}</DataGridRow>
                      ),
                    };
                  })}
                  header={
                    <>
                      <DataGridCaption className="text-muted-foreground mb-2 text-left">
                        字体单位 · 换算像素（降部保留符号）
                      </DataGridCaption>
                      <DataGridColumns
                        rowClassName="text-muted-foreground border-b"
                        headClassName="pb-2 font-normal"
                        labels={["度量来源", "升部", "降部", "行间隙"]}
                      />
                    </>
                  }
                />
              </DataGridScrollRegion>
              <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 break-words">
                <dt>大写高度</dt>
                <dd className="font-mono">{units(info.capHeight)}</dd>
                <dt>x-height</dt>
                <dd className="font-mono">{units(info.xHeight)}</dd>
                <dt>字体边界</dt>
                <dd className="font-mono">
                  [{[info.bbox.minX, info.bbox.minY, info.bbox.maxX, info.bbox.maxY].join(", ")}]
                </dd>
                <dt>USE_TYPO_METRICS</dt>
                <dd>{info.useTypoMetrics ? "是" : "否"}</dd>
                {info.coverage.map((c) => (
                  <div key={c.label} className="contents">
                    <dt>{c.label}</dt>
                    <dd className="font-mono">{c.count.toLocaleString()}</dd>
                  </div>
                ))}
                <dt>PostScript</dt>
                <dd className="break-all">{info.postscriptName}</dd>
                <dt>版本</dt>
                <dd className="break-all">{info.version}</dd>
                <dt>可变轴</dt>
                <dd>
                  {info.axes.length
                    ? info.axes.map((a) => `${a.tag}: ${a.min}…${a.max}（默认 ${a.default}）`).join("；")
                    : "无"}
                </dd>
              </dl>
              <p className="text-muted-foreground mt-3 leading-relaxed">
                字符数为 cmap 中映射到非 .notdef 字形的唯一 Unicode
                码点，不含变体序列；多个字符可共用一个字形，连字也可由多个字符组成。集合大小为整个文件。
              </p>
            </details>
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}
