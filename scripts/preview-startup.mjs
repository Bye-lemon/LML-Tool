import { createServer } from "node:http";
import { readFile } from "node:fs/promises";

// Standalone visual QA only. The production app never delays startup for this preview.
const assets = new Map([
  ["/startup.css", ["public/startup.css", "text/css"]],
  ["/startup.js", ["public/startup.js", "text/javascript"]],
  ["/startup-logo.svg", ["public/startup-logo.svg", "image/svg+xml"]],
]);
createServer(async (req, res) => {
  const url = new URL(req.url, "http://127.0.0.1:4174");
  if (url.pathname === "/") {
    const html = (await readFile("index.html", "utf8"))
      .replace('<script type="module" src="/src/main.tsx"></script>', "")
      .replace('id="app" inert', 'id="app"');
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(html);
    return;
  }
  const asset = assets.get(url.pathname);
  if (!asset) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "Content-Type": asset[1] });
  res.end(await readFile(asset[0]));
}).listen(4174, "127.0.0.1", () => console.log("Startup preview: http://127.0.0.1:4174/ (no app initialization)"));
