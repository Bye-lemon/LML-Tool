import { createRoot } from "react-dom/client";
import { useState } from "react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { EmbeddingProfileDetails } from "@/components/nlp/EmbeddingProfileDetails";
import { EmbeddingMultiscaleProfile } from "@/components/nlp/EmbeddingMultiscaleProfile";
import { VectorNeighborhoodTable } from "@/components/nlp/VectorCharts";
import { RetrievalDiagnostics } from "@/components/nlp/RetrievalDiagnostics";
import { RetrievalJudgments } from "@/components/nlp/RetrievalJudgments";
import { RetrievalSensitivity } from "@/components/nlp/RetrievalSensitivity";
import { RETRIEVAL_STRATEGIES } from "@/lib/nlp-retrieval-explorer";
import {
  vectorReport,
  retrievalReport,
  retrievalDocuments,
  retrievalActive,
  retrievalVariants,
} from "./diagnostic-tables-data";
import "@/index.css";

function Preview() {
  const [active, setActive] = useState(retrievalActive),
    [line, setLine] = useState(0),
    [queryId, setQueryId] = useState("query-1");
  const [relevance, setRelevance] = useState(retrievalReport.queries[0].relevance);
  const query = { ...retrievalReport.queries[0], result: retrievalVariants[active], relevance };
  return (
    <TooltipProvider>
      <main className="bg-background text-foreground min-h-screen space-y-5 p-4">
        <h1>合成数据表格验收 · 未连接模型、原生IPC或保存功能</h1>
        <p role="status">
          已定位源行 {line} · Query {queryId}
        </p>
        <EmbeddingMultiscaleProfile report={vectorReport} onSelectLines={(lines) => setLine(lines[0] ?? 0)} />
        <EmbeddingProfileDetails report={vectorReport} />
        <VectorNeighborhoodTable report={vectorReport} onSelect={setLine} />
        <RetrievalSensitivity
          report={retrievalReport}
          strategies={RETRIEVAL_STRATEGIES}
          category=""
          active={active}
          onSelect={setActive}
          onQuery={setQueryId}
        />
        <RetrievalDiagnostics
          query={query}
          baseline={retrievalReport.queries[0].result}
          strategies={RETRIEVAL_STRATEGIES}
          topK={20}
          rrfConstant={60}
          documents={retrievalDocuments}
        />
        <RetrievalJudgments
          query={query}
          baseline={retrievalReport.queries[0].result}
          strategies={RETRIEVAL_STRATEGIES}
          topK={20}
          locked={false}
          documents={retrievalDocuments}
          onJudge={(id, grade) => setRelevance({ ...relevance, [id]: Number(grade) })}
        />
      </main>
    </TooltipProvider>
  );
}
createRoot(document.getElementById("root")!).render(<Preview />);
