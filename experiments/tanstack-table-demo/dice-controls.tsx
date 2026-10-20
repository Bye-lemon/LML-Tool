import { lazy, Suspense, useState } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Button } from "@/components/ui/button";
import { setDatasetFiles } from "@/lib/nlp-dataset";
import { parseTextCorpus } from "@/lib/nlp-corpus";
import "./dice-controls.css";
const DatasetLabPage = lazy(() => import("@/pages/nlp/DatasetLabPage"));
const CvBenchPage = lazy(() => import("@/pages/CvBenchPage"));

function Preview() {
  const [view, setView] = useState("dataset");
  const [dark, setDark] = useState(false);
  return (
    <TooltipProvider>
      <MemoryRouter initialEntries={["/nlp/datasets?analysis=unicode"]}>
        <div className="flex gap-3 border-b p-4">
          <Button onClick={() => setView("dataset")}>数据集步骤</Button>
          <Button onClick={() => setView("cv")}>图像流水线</Button>
          <Button
            onClick={() => {
              setDark(!dark);
              document.documentElement.classList.toggle("dark", !dark);
            }}
          >
            切换主题
          </Button>
          <Button
            onClick={() =>
              setDatasetFiles("/nlp/datasets", [
                {
                  data: parseTextCorpus("acceptance.jsonl", '{"text":"验证一"}\n{"text":"验证二"}'),
                  field: "text",
                  idField: "",
                  groupField: "",
                },
              ])
            }
          >
            载入验收数据
          </Button>
        </div>
        <Suspense
          fallback={
            <p role="status" className="p-4">
              加载业务页面…
            </p>
          }
        >
          {view === "dataset" ? <DatasetLabPage /> : <CvBenchPage />}
        </Suspense>
      </MemoryRouter>
    </TooltipProvider>
  );
}
const root = createRoot(document.getElementById("root")!);
root.render(<Preview />);
import.meta.hot?.dispose(() => root.unmount());
