import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { Renderer as Baseline } from "./Baseline";
import { Renderer as Candidate } from "./Candidate";
import { Renderer as Plain } from "./Plain";
import { cases, longReply } from "./cases";
import "./styles.css";

const renderers = { baseline: Baseline, plain: Plain, candidate: Candidate };
async function benchmark() {
  const result = [];
  for (const [name, Renderer] of Object.entries(renderers)) {
    const host = document.createElement("div");
    host.style.cssText = "position:absolute;left:-12000px;top:0;width:760px;visibility:hidden";
    document.body.appendChild(host);
    const root = createRoot(host);
    const samples: number[] = [];
    for (let round = 0; round < 2; round++) {
      for (let step = 1; step <= 32; step++) {
        const source = longReply.slice(0, Math.floor((longReply.length * step) / 32));
        const start = performance.now();
        flushSync(() => root.render(<Renderer source={source} />));
        void host.offsetHeight;
        samples.push(performance.now() - start);
        if (step % 4 === 0) await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      }
    }
    root.unmount();
    host.remove();
    const sorted = [...samples].sort((a, b) => a - b);
    result.push({
      renderer: name,
      updates: samples.length,
      sourceChars: longReply.length,
      totalMs: +samples.reduce((a, b) => a + b, 0).toFixed(2),
      p50Ms: +sorted[Math.floor(sorted.length * 0.5)].toFixed(2),
      p95Ms: +sorted[Math.floor(sorted.length * 0.95)].toFixed(2),
      maxMs: +sorted.at(-1)!.toFixed(2),
    });
  }
  return result;
}
function App() {
  const params = new URLSearchParams(location.search);
  const [selected, setSelected] = useState<keyof typeof cases>((params.get("case") as keyof typeof cases) || "gfm");
  const [count, setCount] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [metrics, setMetrics] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const source = cases[selected];
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(
      () =>
        setCount((current) => {
          const next = (current ?? 0) + 4;
          if (next >= source.length) {
            setPlaying(false);
            return source.length;
          }
          return next;
        }),
      20,
    );
    return () => clearInterval(timer);
  }, [playing, source]);
  return (
    <main>
      <h1>聊天 Markdown 渲染验证</h1>
      <div className="controls">
        <label>
          内容{" "}
          <select
            aria-label="内容"
            value={selected}
            onChange={(event) => {
              setSelected(event.target.value as keyof typeof cases);
              setCount(null);
              setPlaying(false);
            }}
          >
            {Object.keys(cases).map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </label>
        <button
          onClick={() => {
            document.documentElement.classList.toggle("dark");
          }}
        >
          切换深浅主题
        </button>
        <button
          onClick={() => {
            document.documentElement.classList.toggle("contrast");
          }}
        >
          对比度回退预览
        </button>
        <button
          onClick={() => {
            setCount(0);
            setPlaying(true);
          }}
        >
          按字符播放
        </button>
        <button
          onClick={() => {
            setPlaying(false);
            setCount(null);
          }}
        >
          显示完整结果
        </button>
        <label>
          流式字符{" "}
          <input
            aria-label="流式字符"
            type="range"
            min={0}
            max={source.length}
            value={count ?? source.length}
            onChange={(e) => {
              setPlaying(false);
              setCount(Number(e.target.value));
            }}
          />
        </label>
      </div>
      <div className="comparison">
        {Object.entries(renderers).map(([name, Renderer]) => (
          <section key={name} aria-label={name}>
            <h2>
              {name === "baseline"
                ? "当前 react-markdown + GFM"
                : name === "plain"
                  ? "TanStack Markdown"
                  : "TanStack Markdown + Highlight"}
            </h2>
            <Renderer source={count === null ? source : source.slice(0, count)} />
          </section>
        ))}
      </div>
      <section className="benchmark">
        <h2>长回复更新基准</h2>
        <p>
          每种渲染器将 {longReply.length} 字符回复分 32 次累积更新，重复两轮。计时包括同步 React
          提交和强制布局，分批让出主线程；不包含网络和模型时间。
        </p>
        <button
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              setMetrics(await benchmark());
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? "正在测量…" : "运行更新基准"}
        </button>
        <pre aria-label="性能结果">{JSON.stringify(metrics, null, 2)}</pre>
      </section>
    </main>
  );
}
if (new URLSearchParams(location.search).get("theme") === "dark") document.documentElement.classList.add("dark");
const visualState = new URLSearchParams(location.search).get("state");
if (visualState === "dark" || visualState === "contrast") document.documentElement.classList.add("dark");
if (visualState === "contrast") document.documentElement.classList.add("contrast");
createRoot(document.getElementById("root")!).render(<App />);
