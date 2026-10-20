import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import DatasetLabPage from "@/pages/nlp/DatasetLabPage";
import "@/index.css";
createRoot(document.getElementById("root")!).render(
  <MemoryRouter>
    <DatasetLabPage />
  </MemoryRouter>,
);
