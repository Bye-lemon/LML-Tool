import { createRoot } from "react-dom/client";
import { Renderer } from "@eval/renderer";
import { cases } from "./cases";
import "./styles.css";
createRoot(document.getElementById("root")!).render(<Renderer source={cases.gfm} />);
