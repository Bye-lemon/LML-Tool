import { useState } from "react";
import { createRoot } from "react-dom/client";
import { TokenizerPicker } from "@/components/nlp/TokenizerPicker";
import { RepositoryFileActions } from "@/components/RepositoryFileActions";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import "./dice-selection.css";
const models = [
  "Qwen/Qwen3-Embedding-0.6B",
  "deepseek-ai/DeepSeek-V3",
  "organization/long-model-name-for-tokenizer-selection-and-layout-check",
].map((model) => ({ model, algorithm: "BPE", vocab_size: 151000, bytes: 1000000 }));
function Preview() {
  const [model, setModel] = useState(models[0].model);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  return (
    <main className="mx-auto max-w-4xl space-y-6 p-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">Dice 选择控件验收</h1>
        <Button onClick={() => document.documentElement.classList.toggle("dark")}>切换主题</Button>
      </div>
      <section className="bg-card space-y-4 rounded-md border p-5">
        <h2 className="font-semibold">分词器 Combobox</h2>
        <TokenizerPicker items={models} value={model} onValueChange={setModel} />
        <p className="text-sm break-all">当前模型：{model}</p>
      </section>
      <section className="bg-card space-y-4 rounded-md border p-5">
        <h2 className="font-semibold">模型仓库文件多选</h2>
        {["config.json", "tokenizer.json", "model.safetensors"].map((file) => (
          <label key={file} className="flex items-center gap-3 rounded-md border p-3">
            <Checkbox
              checked={selected.includes(file)}
              disabled={busy}
              onCheckedChange={(checked) =>
                setSelected((current) => (checked ? [...current, file] : current.filter((item) => item !== file)))
              }
            />
            {file}
          </label>
        ))}
        <RepositoryFileActions
          count={selected.length}
          total={3}
          busy={busy}
          onClear={() => setSelected([])}
          onDownload={() => {
            setBusy(true);
            setStatus("正在验证忙碌状态…");
            setTimeout(() => {
              setBusy(false);
              setStatus("验收回调完成；选择保留。未发起网络下载。");
            }, 2000);
          }}
        />
        <p aria-live="polite" className="text-sm">
          {status}
        </p>
      </section>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<Preview />);
