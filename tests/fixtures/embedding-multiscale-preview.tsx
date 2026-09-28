// Visual-only test fixture, never included in the application route or corpus inputs.
import { createRoot } from "react-dom/client";
import { useState } from "react";
import { EmbeddingMultiscaleProfile } from "../../src/components/nlp/EmbeddingMultiscaleProfile";
import { Button } from "../../src/components/ui/button";
import { report } from "./embedding-multiscale-data";
import "../../src/index.css";

function Preview() {
  const [lines, setLines] = useState<number[]>([]);
  return (
    <main className="bg-background text-foreground min-h-screen space-y-4 p-6">
      <Button onClick={() => document.documentElement.classList.toggle("dark")}>切换主题</Button>
      <EmbeddingMultiscaleProfile report={report} onSelectLines={setLines} />
      <p>已选源行：{lines.join(", ")}</p>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<Preview />);
