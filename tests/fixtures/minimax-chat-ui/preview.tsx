// Isolated UI evidence entry; production routes do not import fixture data or adapters.
import { createRoot } from "react-dom/client";
import MiniMaxChatPage from "../../../src/pages/minimax/MiniMaxChatPage";
import "./preview.css";
if (new URLSearchParams(location.search).get("theme") === "dark") document.documentElement.classList.add("dark");
createRoot(document.getElementById("root")!).render(<MiniMaxChatPage />);
