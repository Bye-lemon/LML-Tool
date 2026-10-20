import { Component, Suspense, lazy, useEffect, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowUpRight,
  Check,
  CheckCheck,
  Columns2,
  Download,
  LayoutGrid,
  Moon,
  RotateCcw,
  Search,
  Sun,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TooltipProvider } from "@/components/ui/tooltip";
import { MotionConfig } from "motion/react";
import { families, libraries, samples, type Sample, type LibraryId } from "./catalog-data";
import { applyMotionTokens } from "@/lib/motion-tokens";
import "@/index.css";
import "./catalog.css";
const Demo = lazy(() => import("./catalog-demos").then((module) => ({ default: module.CatalogDemo })));
const LOCAL_KEYS = new Set([
  "controls",
  "choices",
  "base-stepper",
  "base-number",
  "base-sortable",
  "reui-filters",
  "reui-tree",
  "reui-number",
  "reui-stepper",
  "reui-autocomplete",
  "reui-sortable",
  "kibo-tree",
  "kibo-combobox",
  "coss-number",
  "coss-autocomplete",
  "dice-stepper",
  "dice-sortable",
  "prompt-input",
  "prompt-system",
  "magic-number",
  "magic-border",
  "magic-shimmer",
  "aceternity-spotlight",
  "aceternity-background",
]);
const STORAGE_KEY = "lml-component-catalog-v1";
applyMotionTokens();
export function readChoices(storage: Pick<Storage, "getItem">): string[] {
  try {
    const value: unknown = JSON.parse(storage.getItem(STORAGE_KEY) || "[]");
    return Array.isArray(value)
      ? [
          ...new Set(
            value.filter((id): id is string => typeof id === "string" && samples.some((sample) => sample.id === id)),
          ),
        ]
      : [];
  } catch {
    return [];
  }
}
export function choiceMarkdown(ids: string[], notes: Record<string, string> = {}): string {
  return [
    "# lml-tool 组件候选选择",
    "",
    `导出日期：${new Date().toLocaleDateString("zh-CN")}`,
    "",
    "此清单表示候选偏好，不代表已完成生产接入或验收。",
    "",
    ...samples
      .filter((sample) => ids.includes(sample.id))
      .flatMap((sample) => [
        `## ${sample.task} · ${libraries.find((lib) => lib.id === sample.library)!.name}`,
        `- 组件：${sample.title}`,
        `- 范围：${sample.family}`,
        `- 来源：${sample.url}`,
        `- 本地样本：${sample.demo && LOCAL_KEYS.has(sample.demo) ? "有" : "无，仅官方参考"}`,
        `- 备注：${notes[sample.id] || "未填写"}`,
        "",
      ]),
  ].join("\n");
}
class SampleBoundary extends Component<{ children: ReactNode }, { error: string }> {
  state = { error: "" };
  static getDerivedStateFromError(error: Error) {
    return { error: error.message };
  }
  render() {
    return this.state.error ? (
      <div role="alert" className="sample-error">
        <strong>本地样本加载失败</strong>
        <p>{this.state.error}</p>
        <p>可使用卡片中的官方入口查看；此项不能视为运行通过。</p>
      </div>
    ) : (
      this.props.children
    );
  }
}
function OfficialReference({ sample }: { sample: Sample }) {
  const library = libraries.find((lib) => lib.id === sample.library)!;
  return (
    <div className="official-stage">
      <div className="reference-symbol" aria-hidden="true">
        {library.name.slice(0, 1)}
      </div>
      <h4>{sample.task}</h4>
      <p>{sample.description}</p>
      <a className="catalog-link" href={sample.url} target="_blank" rel="noreferrer">
        打开官方组件与预览 <ArrowUpRight size={15} />
      </a>
      <small>此项为官方参考，未放入本地运行样本。站点是否允许嵌入不影响来源访问。</small>
    </div>
  );
}
function SampleCard({
  sample,
  picked,
  compare,
  onPick,
  onCompare,
  note,
  onNote,
}: {
  sample: Sample;
  picked: boolean;
  compare: boolean;
  onPick: () => void;
  onCompare: () => void;
  note: string;
  onNote: (value: string) => void;
}) {
  const [epoch, setEpoch] = useState(0);
  const lib = libraries.find((lib) => lib.id === sample.library)!;
  const local = Boolean(sample.demo && LOCAL_KEYS.has(sample.demo));
  return (
    <article className={`sample-card ${picked ? "is-picked" : ""}`} aria-label={`${lib.name} · ${sample.title}`}>
      <header>
        <div className="sample-topline">
          <span className="library-name">{lib.name}</span>
          <span className={`evidence-label ${local ? "is-local" : ""}`}>{local ? "本地交互" : "官方参考"}</span>
        </div>
        <h3>{sample.title}</h3>
        <p>{sample.description}</p>
      </header>
      <div className="local-stage" key={epoch}>
        {local ? (
          <SampleBoundary>
            <Suspense
              fallback={
                <p role="status" className="loading-demo">
                  正在加载组件…
                </p>
              }
            >
              <Demo id={sample.demo!} />
            </Suspense>
          </SampleBoundary>
        ) : (
          <OfficialReference sample={sample} />
        )}
      </div>
      <footer>
        <div className="sample-meta">
          <span>{lib.base}</span>
          <a href={sample.url} target="_blank" rel="noreferrer" aria-label={`查看${lib.name} ${sample.title}来源`}>
            来源 <ArrowUpRight size={13} />
          </a>
        </div>
        <div className="sample-actions">
          <Button variant={picked ? "default" : "outline"} size="sm" aria-pressed={picked} onClick={onPick}>
            {picked ? <Check size={15} /> : null}
            {picked ? "已加入候选" : "加入候选"}
          </Button>
          <Button variant={compare ? "secondary" : "ghost"} size="sm" aria-pressed={compare} onClick={onCompare}>
            <Columns2 size={14} />
            {compare ? "移出并排" : "加入并排"}
          </Button>
          {local && (
            <Button variant="ghost" size="sm" onClick={() => setEpoch((v) => v + 1)} aria-label={`重置${sample.title}`}>
              <RotateCcw size={14} />
            </Button>
          )}
        </div>
        {picked && (
          <label className="choice-note">
            选择备注
            <Input value={note} onChange={(e) => onNote(e.target.value)} placeholder="记录喜欢的交互或需要修改的地方" />
          </label>
        )}
      </footer>
    </article>
  );
}
export function CatalogApp() {
  const [library, setLibrary] = useState<LibraryId | "all">("all");
  const [family, setFamily] = useState("all");
  const [query, setQuery] = useState("");
  const [localOnly, setLocalOnly] = useState(false);
  const [picked, setPicked] = useState<string[]>(() => {
    try {
      return readChoices(localStorage);
    } catch {
      return [];
    }
  });
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [comparison, setComparison] = useState<string[]>([]);
  const [view, setView] = useState<"gallery" | "compare" | "choices">("gallery");
  const [dark, setDark] = useState(false);
  const [paused, setPaused] = useState(false);
  const [normalize, setNormalize] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [page, setPage] = useState(1);
  const [epoch, setEpoch] = useState(0);
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);
  const visible = samples.filter(
    (sample) =>
      (library === "all" || sample.library === library) &&
      (family === "all" || sample.family === family) &&
      (!localOnly || Boolean(sample.demo && LOCAL_KEYS.has(sample.demo))) &&
      `${sample.title} ${sample.description} ${sample.task} ${libraries.find((lib) => lib.id === sample.library)!.name}`
        .toLowerCase()
        .includes(query.toLowerCase().trim()),
  );
  const firstPerLibrary = libraries.flatMap((lib) => visible.filter((sample) => sample.library === lib.id).slice(0, 1));
  const ordered =
    library === "all"
      ? [...firstPerLibrary, ...visible.filter((sample) => !firstPerLibrary.includes(sample))]
      : visible;
  const shown =
    view === "compare"
      ? samples.filter((sample) => comparison.includes(sample.id))
      : view === "choices"
        ? samples.filter((sample) => picked.includes(sample.id))
        : ordered.slice(0, page * 12);
  function resetFilters() {
    setLibrary("all");
    setFamily("all");
    setQuery("");
    setLocalOnly(false);
    setPage(1);
    setView("gallery");
  }
  function togglePicked(id: string) {
    const next = picked.includes(id) ? picked.filter((value) => value !== id) : [...picked, id];
    setPicked(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      setError("");
    } catch {
      setError("候选已在本页更新，但浏览器存储失败。请导出清单保存。");
    }
  }
  function toggleCompare(id: string) {
    if (comparison.includes(id)) {
      setComparison(comparison.filter((value) => value !== id));
      return;
    }
    if (comparison.length >= 4) {
      setMessage("并排区最多放 4 项，请先移出一项。");
      return;
    }
    setComparison([...comparison, id]);
    setMessage("");
  }
  function download() {
    const blob = new Blob([choiceMarkdown(picked, notes)], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "lml-tool-组件候选选择.md";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const selectedLibrary = libraries.find((lib) => lib.id === library);
  return (
    <MotionConfig reducedMotion={paused ? "always" : "user"}>
      <TooltipProvider>
        <div className={`catalog-root ${paused ? "pause-motion" : ""} ${normalize ? "normalize-fluent" : ""}`}>
          <header className="catalog-header">
            <div className="brand">
              <div className="brand-mark">
                <LayoutGrid size={20} />
              </div>
              <div>
                <h1>组件选型工作台</h1>
                <p>同一主题，逐项比较交互与接入成本</p>
              </div>
            </div>
            <div className="header-actions">
              <a href="./detail.html#filters" className="catalog-link">
                六项详细实验 <ArrowUpRight size={15} />
              </a>
              <Button variant="outline" onClick={() => setDark(!dark)}>
                {dark ? <Sun /> : <Moon />}
                {dark ? "浅色" : "深色"}
              </Button>
              <Button variant="outline" disabled={!picked.length} onClick={download}>
                <Download />
                导出候选
              </Button>
            </div>
          </header>
          <div className="catalog-layout">
            <aside className="catalog-sidebar">
              <p className="sidebar-label">组件来源</p>
              <button className={`provider-button ${library === "all" ? "active" : ""}`} onClick={resetFilters}>
                <span>全部来源</span>
                <span>{libraries.length}</span>
              </button>
              {libraries.map((lib) => (
                <button
                  key={lib.id}
                  className={`provider-button ${library === lib.id ? "active" : ""}`}
                  onClick={() => {
                    setLibrary(lib.id);
                    setView("gallery");
                    setPage(1);
                  }}
                >
                  <span>
                    {lib.name}
                    <small>{lib.tag}</small>
                  </span>
                  <span>{samples.filter((sample) => sample.library === lib.id).length}</span>
                </button>
              ))}
              <div className="sidebar-bottom">
                <p>选中项保存在当前浏览器；备注仅保留在本页，导出时一并带出。</p>
                <a href="./CATALOG.md" target="_blank" rel="noreferrer">
                  范围、来源与验收记录 ↗
                </a>
              </div>
            </aside>
            <main className="catalog-main">
              <section className="catalog-intro">
                <div>
                  <p className="intro-kicker">{selectedLibrary ? selectedLibrary.base : "SHADCN 生态 · 2026-10-20"}</p>
                  <h2>
                    {view === "choices"
                      ? "我的候选清单"
                      : view === "compare"
                        ? "并排比较"
                        : selectedLibrary
                          ? selectedLibrary.name
                          : "一次看全，再按组件选择"}
                  </h2>
                  <p>
                    {selectedLibrary
                      ? selectedLibrary.note
                      : "先按任务缩小范围，将相同用途的样本加入并排；选择可以来自不同组件库。"}
                  </p>
                </div>
                <div className="catalog-counts">
                  <span>
                    <strong>{libraries.length}</strong>个来源
                  </span>
                  <span>
                    <strong>{samples.length}</strong>个候选
                  </span>
                  <span>
                    <strong>{samples.filter((s) => s.demo && LOCAL_KEYS.has(s.demo)).length}</strong>个本地样本
                  </span>
                </div>
              </section>
              <div className="catalog-scope">
                <span className="evidence-label is-local">本地交互</span>运行真实来源组件，使用隔离数据与项目配色。
                <span className="evidence-label">官方参考</span>仅提供原站入口，不代表已完成本地验收。
              </div>
              <section className="catalog-toolbar">
                <div className="view-switch" role="group" aria-label="浏览方式">
                  <button aria-pressed={view === "gallery"} onClick={() => setView("gallery")}>
                    <LayoutGrid size={16} />
                    浏览样本
                  </button>
                  <button aria-pressed={view === "compare"} onClick={() => setView("compare")}>
                    <Columns2 size={16} />
                    并排比较 {comparison.length ? `(${comparison.length})` : ""}
                  </button>
                  <button aria-pressed={view === "choices"} onClick={() => setView("choices")}>
                    <CheckCheck size={16} />
                    我的候选 {picked.length ? `(${picked.length})` : ""}
                  </button>
                </div>
                <div className="catalog-search">
                  <Search size={16} />
                  <Input
                    aria-label="搜索组件"
                    placeholder="搜索组件、用途或组件库"
                    value={query}
                    onChange={(e) => {
                      setQuery(e.target.value);
                      setPage(1);
                      setView("gallery");
                    }}
                  />
                </div>
              </section>
              <div className="family-filters" role="group" aria-label="按用途筛选">
                <button
                  aria-pressed={family === "all"}
                  onClick={() => {
                    setFamily("all");
                    setPage(1);
                    setView("gallery");
                  }}
                >
                  全部用途
                </button>
                {families.map((value) => (
                  <button
                    key={value}
                    aria-pressed={family === value}
                    onClick={() => {
                      setFamily(value);
                      setPage(1);
                      setView("gallery");
                    }}
                  >
                    {value}
                  </button>
                ))}
                <label>
                  <input
                    type="checkbox"
                    checked={localOnly}
                    onChange={(e) => {
                      setLocalOnly(e.target.checked);
                      setPage(1);
                      setView("gallery");
                    }}
                  />
                  只看本地样本
                </label>
              </div>
              <div className="presentation-options">
                <label>
                  <input type="checkbox" checked={paused} onChange={(e) => setPaused(e.target.checked)} />
                  减少动态效果
                </label>
                <label>
                  <input type="checkbox" checked={normalize} onChange={(e) => setNormalize(e.target.checked)} />
                  统一 Fluent 输入边框
                </label>
                <Button variant="ghost" size="sm" onClick={() => setEpoch((v) => v + 1)}>
                  <RotateCcw size={14} />
                  重置样本状态
                </Button>
                <span>
                  {view === "gallery"
                    ? `匹配 ${visible.length} 项`
                    : view === "compare"
                      ? "每项状态独立，最多并排 4 项"
                      : "这些选择表示偏好，尚未进入生产"}
                </span>
              </div>
              {selectedLibrary && (
                <p className="license-note">
                  {selectedLibrary.license} ·{" "}
                  <a href={selectedLibrary.url} target="_blank" rel="noreferrer">
                    官方入口 ↗
                  </a>
                </p>
              )}
              {error && (
                <p role="alert" className="catalog-alert">
                  {error}
                </p>
              )}
              {message && (
                <p role="status" className="catalog-alert">
                  {message}
                </p>
              )}
              <div
                className={`catalog-grid ${view === "compare" ? "comparison-grid" : ""}`}
                data-count={shown.length}
                key={epoch}
              >
                {shown.map((sample) => (
                  <SampleCard
                    key={sample.id}
                    sample={sample}
                    picked={picked.includes(sample.id)}
                    compare={comparison.includes(sample.id)}
                    onPick={() => togglePicked(sample.id)}
                    onCompare={() => toggleCompare(sample.id)}
                    note={notes[sample.id] || ""}
                    onNote={(value) => setNotes((previous) => ({ ...previous, [sample.id]: value }))}
                  />
                ))}
              </div>
              {!shown.length && (
                <div className="empty-catalog">
                  <h3>
                    {view === "compare"
                      ? "先加入两到四个相同用途的样本"
                      : view === "choices"
                        ? "尚未选择候选"
                        : "没有匹配的组件"}
                  </h3>
                  <p>{view === "gallery" ? "修改筛选或搜索条件。" : "在浏览页点击卡片底部的按钮，即可加入此处。"}</p>
                  <Button variant="outline" onClick={resetFilters}>
                    查看全部来源
                  </Button>
                </div>
              )}
              {view === "gallery" && shown.length < visible.length && (
                <Button className="load-more" variant="outline" onClick={() => setPage((value) => value + 1)}>
                  继续显示 12 项 · 还有 {visible.length - shown.length} 项
                </Button>
              )}
              <section className="decision-guidance">
                <h3>如何选择</h3>
                <div>
                  <p>
                    <strong>工具控件</strong>先看官方、ReUI、Dice、Kibo。重点检查空值、禁用、错误、焦点与大数据。
                  </p>
                  <p>
                    <strong>输入与无障碍</strong>比较 coss 和 Intent UI 时，将底层迁移成本算进去。
                  </p>
                  <p>
                    <strong>AI 与展示</strong>聊天组件与动效按用途单选；喜欢某个效果，不等于选择整套基础。
                  </p>
                </div>
              </section>
            </main>
          </div>
          <div className="selection-dock">
            <div>
              <CheckCheck size={18} />
              <strong>已选 {picked.length} 项</strong>
              <span>按组件挑选，保留项目统一入口</span>
            </div>
            <div>
              <Button variant="ghost" size="sm" onClick={() => setView("choices")}>
                查看候选
              </Button>
              <Button variant="outline" size="sm" disabled={!comparison.length} onClick={() => setView("compare")}>
                并排 {comparison.length} 项
              </Button>
              <Button size="sm" disabled={!picked.length} onClick={download}>
                <Download size={14} />
                导出清单
              </Button>
              {view === "compare" && (
                <Button
                  size="icon"
                  variant="ghost"
                  onClick={() => {
                    setComparison([]);
                    setView("gallery");
                  }}
                  aria-label="清空并排区"
                >
                  <X />
                </Button>
              )}
            </div>
          </div>
        </div>
      </TooltipProvider>
    </MotionConfig>
  );
}
const mount = document.getElementById("root");
if (mount) {
  const root = createRoot(mount);
  root.render(<CatalogApp />);
  import.meta.hot?.dispose(() => root.unmount());
}
