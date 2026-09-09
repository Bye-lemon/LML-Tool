import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { copyTextToClipboard } from "@/lib/feedback";
import { decodeUtf8Base64, encodeUtf8Base64 } from "@/lib/base64-codec";
const TEXT_LIMIT = 1024 * 1024;
export default function Base64TextPanel() {
  const [text, setText] = useState("");
  const [encoded, setEncoded] = useState("");
  const [urlSafe, setUrlSafe] = useState(false);
  const [padding, setPadding] = useState(true);
  const [error, setError] = useState("");
  const run = (direction: "encode" | "decode") => {
    setError("");
    try {
      const sizeError = "文本模式最多处理 1 MiB UTF-8 数据；大文件请使用文件模式";
      if (direction === "encode") {
        if (text.length > TEXT_LIMIT || new TextEncoder().encode(text).length > TEXT_LIMIT) throw new Error(sizeError);
        setEncoded(encodeUtf8Base64(text, urlSafe, padding));
      } else {
        if (encoded.length > Math.ceil(TEXT_LIMIT / 3) * 4) throw new Error(sizeError);
        const decoded = decodeUtf8Base64(encoded);
        if (new TextEncoder().encode(decoded).length > TEXT_LIMIT) throw new Error(sizeError);
        setText(decoded);
      }
    } catch (e) {
      setError(String(e).replace(/^Error:\s*/, ""));
    }
  };
  return (
    <div className="space-y-4">
      <p className="text-muted-foreground text-sm">
        UTF-8 文本编解码；支持标准和 URL-safe 字符，解码接受省略填充。无效字符、混合字符集与非 UTF-8 字节将报错。
      </p>
      <div className="flex flex-wrap gap-4">
        <div className="flex items-center gap-2">
          <Switch id="text-url-safe" checked={urlSafe} onCheckedChange={setUrlSafe} />
          <Label htmlFor="text-url-safe">URL-safe 输出（- 和 _）</Label>
        </div>
        <div className="flex items-center gap-2">
          <Switch id="text-padding" checked={padding} onCheckedChange={setPadding} />
          <Label htmlFor="text-padding">保留 = 填充</Label>
        </div>
      </div>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="utf8-source">UTF-8 文本</Label>
          <Textarea id="utf8-source" value={text} onChange={(e) => setText(e.target.value)} className="min-h-64" />
          <Button onClick={() => run("encode")}>编码文本 →</Button>
          <Button variant="outline" onClick={() => void copyTextToClipboard(text)}>
            复制文本
          </Button>
        </div>
        <div className="space-y-2">
          <Label htmlFor="utf8-base64">文本的 Base64</Label>
          <Textarea
            id="utf8-base64"
            value={encoded}
            onChange={(e) => setEncoded(e.target.value)}
            className="min-h-64 font-mono"
          />
          <Button onClick={() => run("decode")}>← 解码为文本</Button>
          <Button variant="outline" onClick={() => void copyTextToClipboard(encoded)}>
            复制编码
          </Button>
        </div>
      </div>
    </div>
  );
}
