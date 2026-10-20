import { Component, useEffect, useState, type ReactNode } from "react";
import { useTree } from "@headless-tree/react";
import { syncDataLoaderFeature, selectionFeature, hotkeysCoreFeature } from "@headless-tree/core";
import { ArrowDown, ArrowUp, File, Folder, GripVertical, Moon, Sun, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Checkbox } from "@/components/ui/checkbox";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Filters, type FilterField, type FilterQuery, type FilterNode } from "./components/filters/filters";
import { createFilterQuery, createFilterRule } from "./components/filters/filters-query";
import { Tree, TreeItem, TreeItemLabel } from "./components/tree";
import {
  NumberField,
  NumberFieldGroup,
  NumberFieldInput,
  NumberFieldIncrement,
  NumberFieldDecrement,
} from "./components/number-field";
import {
  Stepper,
  StepperNav,
  StepperItem,
  StepperTrigger,
  StepperIndicator,
  StepperTitle,
  StepperSeparator,
} from "./components/stepper";
import {
  Autocomplete,
  AutocompleteInput,
  AutocompleteContent,
  AutocompleteList,
  AutocompleteItem,
  AutocompleteEmpty,
} from "./components/autocomplete";
import { Sortable, SortableItem, SortableItemHandle } from "./components/sortable";
import { applyMotionTokens } from "@/lib/motion-tokens";
import "@/index.css";

applyMotionTokens();
const cases = [
  {
    id: "filters",
    name: "条件筛选",
    en: "Filters",
    task: "找出 Codex 来源、含失败调用的会话",
    verdict: "有条件采用",
    benefit: "条件可见且能逐项撤销，适合多字段检索。",
    cost: "高：查询树、中文文案、弹层及领域谓词适配。",
    boundary: "简单筛选保留现有控件；先确认使用频率，再决定是否需要完整条件构建器。",
  },
  {
    id: "tree",
    name: "层级浏览",
    en: "Tree",
    task: "展开模型目录并选中 tokenizer.json",
    verdict: "建议小范围试点",
    benefit: "统一目录展开、焦点移动与选择。",
    cost: "中：新增 Headless Tree，需明确加载与节点身份。",
    boundary: "用于目录和层级；不替代 Agent 交叉调用关系图。",
  },
  {
    id: "number",
    name: "数值输入",
    en: "Number Field",
    task: "将并发数调到 8，检查 1–16 的边界",
    verdict: "优先评估",
    benefit: "可见的加减操作、上下限与空值契约。",
    cost: "中：即使 Radix 版本也依赖 Base UI。",
    boundary: "只为需要频繁微调的字段采用；保留空值，提交时校验。",
  },
  {
    id: "stepper",
    name: "步骤导航",
    en: "Stepper",
    task: "完成字段选择，进入运行页，再返回检查",
    verdict: "优先评估",
    benefit: "集中表达完成状态、当前位置及下一步限制。",
    cost: "低至中：流程校验和数据仍由实验室拥有。",
    boundary: "组件只是导航；它不会自动完成校验、保存、取消或任务调度。",
  },
  {
    id: "autocomplete",
    name: "输入补全",
    en: "Autocomplete",
    task: "输入 Qwen，选择仓库，再输入一个自定义仓库",
    verdict: "有条件采用",
    benefit: "同时支持候选选择和自由输入。",
    cost: "中：同样依赖 Base UI，远程候选还需取消和竞态控制。",
    boundary: "固定枚举继续用 Select；实验仅验证本地候选。",
  },
  {
    id: "sortable",
    name: "顺序调整",
    en: "Sortable",
    task: "将“模型仓库”移到首位，再用键盘调整",
    verdict: "按需采用",
    benefit: "直接拖动排序，并保留明确的移动按钮。",
    cost: "中：新增 dnd-kit，需持久化顺序与稳定 ID。",
    boundary: "仅用于用户可定义的顺序；不改变自动任务的调度顺序。",
  },
];
type CaseId = (typeof cases)[number]["id"];
const sessions = [
  { title: "模型下载超时诊断", source: "Codex", status: "失败", turns: 18 },
  { title: "代理规则整理", source: "WorkBuddy", status: "正常", turns: 9 },
  { title: "Tokenizer 缓存检查", source: "Codex", status: "正常", turns: 12 },
  { title: "端口占用分析", source: "Codex", status: "失败", turns: 6 },
];
const initialQuery = () =>
  createFilterQuery([createFilterRule({ id: "source", path: ["source"], operator: "is", value: "Codex" })]);
const fields: FilterField[] = ["source", "status"].map((id) => ({
  id,
  label: id === "source" ? "来源" : "状态",
  type: "select",
  options: (id === "source" ? ["Codex", "WorkBuddy"] : ["正常", "失败"]).map((value) => ({ value, label: value })),
  operators: [{ value: "is", label: "等于", arity: "one" }],
}));
function matches(node: FilterNode, row: (typeof sessions)[number]): boolean {
  if (node.type === "group")
    return node.combinator === "or"
      ? node.rules.some((n) => matches(n, row))
      : node.rules.every((n) => matches(n, row));
  if (!node.operator || node.value == null || node.value === "") return true;
  const result = row[node.path[0] as "source" | "status"] === node.value;
  return node.negated ? !result : result;
}
function SessionRows({ rows }: { rows: typeof sessions }) {
  return (
    <div className="results" aria-live="polite">
      <p className="result-count">
        匹配 {rows.length} / {sessions.length} 条
      </p>
      {rows.map((row) => (
        <div className="session-row" key={row.title}>
          <span>
            {row.title}
            <small>
              {row.source} · {row.turns} 轮
            </small>
          </span>
          <span className={row.status === "失败" ? "text-destructive" : "text-muted-foreground"}>{row.status}</span>
        </div>
      ))}
      {!rows.length && <p>没有匹配的会话。</p>}
    </div>
  );
}
function FilterExperiment({ reui }: { reui: boolean }) {
  const [source, setSource] = useState("Codex");
  const [status, setStatus] = useState("全部");
  const [query, setQuery] = useState<FilterQuery>(initialQuery);
  return (
    <>
      <div className="control-area">
        {reui ? (
          <Filters
            fields={fields}
            query={query}
            onQueryChange={setQuery}
            showClear
            labels={{
              addFilter: "添加条件",
              clearAll: "清空条件",
              searchFields: "搜索字段",
              searchOptions: "搜索选项",
              selectCondition: "选择条件",
              apply: "应用",
              back: "返回",
              remove: "移除",
              filtersLabel: "筛选条件",
              clear: "清空",
              empty: "没有结果",
              chipMenu: (label) => `${label}条件操作`,
              duplicate: "复制",
              negate: "取反",
              convertToAdvanced: "高级编辑",
              selectPlaceholder: "请选择",
            }}
          />
        ) : (
          <div className="flex flex-wrap gap-3">
            <label>
              来源
              <NativeSelect aria-label="基线来源" value={source} onChange={(e) => setSource(e.target.value)}>
                <option>全部</option>
                <option>Codex</option>
                <option>WorkBuddy</option>
              </NativeSelect>
            </label>
            <label>
              状态
              <NativeSelect aria-label="基线状态" value={status} onChange={(e) => setStatus(e.target.value)}>
                <option>全部</option>
                <option>正常</option>
                <option>失败</option>
              </NativeSelect>
            </label>
          </div>
        )}
      </div>
      <SessionRows
        rows={sessions.filter((row) =>
          reui
            ? matches(query, row)
            : (source === "全部" || row.source === source) && (status === "全部" || row.status === status),
        )}
      />
    </>
  );
}
type FileNode = { name: string; children?: string[] };
const files: Record<string, FileNode> = {
  root: { name: "模型仓库", children: ["qwen", "bge"] },
  qwen: { name: "Qwen3-Embedding", children: ["config", "tokenizer", "weights"] },
  config: { name: "config.json" },
  tokenizer: { name: "tokenizer.json" },
  weights: { name: "model.safetensors" },
  bge: { name: "bge-small-zh", children: ["bgeconfig", "bgeweights"] },
  bgeconfig: { name: "config.json" },
  bgeweights: { name: "model.onnx" },
};
function ReuiTree() {
  const [selected, setSelected] = useState<string[]>([]);
  const tree = useTree<FileNode>({
    rootItemId: "root",
    getItemName: (item) => item.getItemData().name,
    isItemFolder: (item) => Boolean(item.getItemData().children),
    dataLoader: { getItem: (id) => files[id], getChildren: (id) => files[id].children ?? [] },
    features: [syncDataLoaderFeature, selectionFeature, hotkeysCoreFeature],
    initialState: { expandedItems: ["qwen"] },
    state: { selectedItems: selected },
    setSelectedItems: setSelected,
  });
  return (
    <>
      <Tree tree={tree} aria-label="ReUI 模型文件">
        {tree.getItems().map((item) => (
          <TreeItem item={item} key={item.getId()}>
            <TreeItemLabel>
              <span className="flex items-center gap-2">
                {item.isFolder() ? <Folder size={16} /> : <File size={16} />}
                {item.getItemName()}
              </span>
            </TreeItemLabel>
          </TreeItem>
        ))}
      </Tree>
      <output>已选：{selected.map((id) => files[id].name).join("、") || "无"}</output>
    </>
  );
}
function BaselineTree() {
  const [selected, setSelected] = useState("");
  return (
    <>
      <div className="baseline-files">
        {["qwen", "bge"].map((id) => (
          <details open key={id}>
            <summary>
              <Folder size={16} />
              {files[id].name}
            </summary>
            <div>
              {files[id].children?.map((child) => (
                <button key={child} className={selected === child ? "selected" : ""} onClick={() => setSelected(child)}>
                  <File size={16} />
                  {files[child].name}
                </button>
              ))}
            </div>
          </details>
        ))}
      </div>
      <output>已选：{files[selected]?.name ?? "无"}</output>
    </>
  );
}
function NumericExperiment({ reui }: { reui: boolean }) {
  const [value, setValue] = useState<number | null>(4);
  const [disabled, setDisabled] = useState(false);
  const valid = value != null && Number.isInteger(value) && value >= 1 && value <= 16;
  const id = reui ? "reui-concurrency" : "base-concurrency";
  return (
    <>
      <label htmlFor={id}>并发数</label>
      <div className="mt-2 max-w-64">
        {reui ? (
          <NumberField id={id} value={value} onValueChange={setValue} min={1} max={16} step={1} disabled={disabled}>
            <NumberFieldGroup>
              <NumberFieldDecrement aria-label="减少并发数" />
              <NumberFieldInput />
              <NumberFieldIncrement aria-label="增加并发数" />
            </NumberFieldGroup>
          </NumberField>
        ) : (
          <Input
            id={id}
            type="number"
            min={1}
            max={16}
            step={1}
            disabled={disabled}
            value={value ?? ""}
            onChange={(e) => setValue(e.target.value === "" ? null : e.target.valueAsNumber)}
          />
        )}
      </div>
      <p className="field-help">整数，范围 1–16。</p>
      <label className="mt-6 flex items-center gap-2">
        <Checkbox checked={disabled} onCheckedChange={(v) => setDisabled(v === true)} />
        禁用输入
      </label>
      <output aria-live="polite">
        当前值：{value == null ? "空值" : value} · {valid ? "可提交" : "请输入 1–16 的整数"}
      </output>
    </>
  );
}
const stepNames = ["选择数据", "配置字段", "运行实验"];
function StepsExperiment({ reui }: { reui: boolean }) {
  const [step, setStep] = useState(1);
  const [confirmed, setConfirmed] = useState(false);
  const [ran, setRan] = useState(false);
  function go(next: number) {
    if (next < 3 || confirmed) setStep(next);
  }
  return (
    <>
      {reui ? (
        <Stepper value={step} onValueChange={go}>
          <StepperNav className="gap-2">
            {stepNames.map((name, i) => (
              <StepperItem step={i + 1} key={name} completed={step > i + 1} disabled={i === 2 && !confirmed}>
                <StepperTrigger>
                  <StepperIndicator>{i + 1}</StepperIndicator>
                  <StepperTitle>{name}</StepperTitle>
                </StepperTrigger>
                {i < 2 && <StepperSeparator />}
              </StepperItem>
            ))}
          </StepperNav>
        </Stepper>
      ) : (
        <nav className="base-steps" aria-label="基线步骤">
          {stepNames.map((name, i) => (
            <Button
              key={name}
              variant={step === i + 1 ? "default" : "outline"}
              disabled={i === 2 && !confirmed}
              onClick={() => go(i + 1)}
            >
              {i + 1}. {name}
            </Button>
          ))}
        </nav>
      )}
      {reui &&
        stepNames.map((_, i) =>
          i + 1 !== step ? (
            <div
              key={i}
              id={`stepper-panel-${i + 1}`}
              role="tabpanel"
              aria-labelledby={`stepper-tab-${i + 1}`}
              hidden
            />
          ) : null,
        )}
      <div
        className="step-body"
        id={reui ? `stepper-panel-${step}` : undefined}
        role={reui ? "tabpanel" : undefined}
        aria-labelledby={reui ? `stepper-tab-${step}` : undefined}
      >
        <h3>{stepNames[step - 1]}</h3>
        {step === 1 && <p>已载入 reviews.csv · 240 行 · 3 列</p>}
        {step === 2 && (
          <label className="flex items-center gap-2">
            <Checkbox
              checked={confirmed}
              onCheckedChange={(v) => {
                setConfirmed(v === true);
                setRan(false);
              }}
            />
            使用 candidate 与 reference 两列
          </label>
        )}
        {step === 3 && (
          <>
            <p>按源行配对 · 240 对文本</p>
            <Button disabled={ran} onClick={() => setRan(true)}>
              {ran ? "配置已确认" : "确认实验配置"}
            </Button>
            {ran && <p role="status">已确认 candidate 与 reference，按源行配对。</p>}
          </>
        )}
      </div>
      {step === 2 && !confirmed && <p className="field-help">确认字段后才能进入运行步骤。</p>}
      <div className="flex gap-2">
        <Button variant="outline" disabled={step === 1} onClick={() => go(step - 1)}>
          上一步
        </Button>
        <Button disabled={step === 3 || (step === 2 && !confirmed)} onClick={() => go(step + 1)}>
          下一步
        </Button>
      </div>
      <output>当前步骤：{step} / 3</output>
    </>
  );
}
const repositories = [
  "Qwen/Qwen3-Embedding-0.6B",
  "Qwen/Qwen3-Embedding-4B",
  "BAAI/bge-small-zh-v1.5",
  "BAAI/bge-m3",
  "sentence-transformers/all-MiniLM-L6-v2",
];
function CompletionExperiment({ reui }: { reui: boolean }) {
  const [value, setValue] = useState("");
  const id = reui ? "reui-repo" : "base-repo";
  return (
    <>
      <label htmlFor={id}>模型仓库</label>
      <div className="mt-2">
        {reui ? (
          <Autocomplete items={repositories} value={value} onValueChange={setValue}>
            <AutocompleteInput id={id} placeholder="组织 / 仓库名" showClear showTrigger aria-label="ReUI 模型仓库" />
            <AutocompleteContent>
              <AutocompleteEmpty>没有候选，可继续输入自定义仓库。</AutocompleteEmpty>
              <AutocompleteList>
                {(item: string) => (
                  <AutocompleteItem key={item} value={item}>
                    {item}
                  </AutocompleteItem>
                )}
              </AutocompleteList>
            </AutocompleteContent>
          </Autocomplete>
        ) : (
          <>
            <Input
              id={id}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              list="repos"
              placeholder="组织 / 仓库名"
            />
            <datalist id="repos">
              {repositories.map((repo) => (
                <option key={repo} value={repo} />
              ))}
            </datalist>
          </>
        )}
      </div>
      <p className="field-help">可输入自定义仓库；候选不限制输入内容。</p>
      <output aria-live="polite">
        当前输入：{value || "空"}
        {value && <small>{repositories.includes(value) ? "候选仓库" : "自定义输入，尚未验证仓库是否存在"}</small>}
      </output>
    </>
  );
}
const initialOrder = ["Agent 分析", "模型仓库", "分词实验室", "端口监控"];
function SortExperiment({ reui }: { reui: boolean }) {
  const [items, setItems] = useState(initialOrder);
  function move(index: number, delta: number) {
    const next = [...items];
    [next[index], next[index + delta]] = [next[index + delta], next[index]];
    setItems(next);
  }
  const rows = items.map((item, index) => {
    const body = (
      <>
        <span className="order-num">{index + 1}</span>
        <span className="flex-1">{item}</span>
        <Button
          variant="ghost"
          size="icon"
          aria-label={`${item}上移`}
          disabled={index === 0}
          onClick={() => move(index, -1)}
        >
          <ArrowUp />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label={`${item}下移`}
          disabled={index === items.length - 1}
          onClick={() => move(index, 1)}
        >
          <ArrowDown />
        </Button>
      </>
    );
    return reui ? (
      <SortableItem key={item} value={item} className="sort-row">
        <SortableItemHandle aria-label={`拖动${item}`} className="drag-handle">
          <GripVertical size={18} />
        </SortableItemHandle>
        {body}
      </SortableItem>
    ) : (
      <div key={item} className="sort-row">
        {body}
      </div>
    );
  });
  return (
    <>
      {reui ? (
        <Sortable value={items} onValueChange={setItems} getItemValue={(item) => item} className="space-y-2">
          {rows}
        </Sortable>
      ) : (
        <div className="space-y-2">{rows}</div>
      )}
      <p className="field-help">
        {reui ? "拖动手柄；键盘用空格拾起、方向键移动、空格放下，Escape 取消。" : "使用上移、下移按钮调整顺序。"}
      </p>
      <output aria-live="polite">顺序：{items.join(" → ")}</output>
    </>
  );
}
export function Experiment({ id, reui }: { id: CaseId; reui: boolean }) {
  if (id === "filters") return <FilterExperiment reui={reui} />;
  if (id === "tree") return reui ? <ReuiTree /> : <BaselineTree />;
  if (id === "number") return <NumericExperiment reui={reui} />;
  if (id === "stepper") return <StepsExperiment reui={reui} />;
  if (id === "autocomplete") return <CompletionExperiment reui={reui} />;
  return <SortExperiment reui={reui} />;
}
class ErrorBoundary extends Component<{ children: ReactNode }, { error: string }> {
  state = { error: "" };
  static getDerivedStateFromError(error: Error) {
    return { error: error.message };
  }
  render() {
    return this.state.error ? (
      <p role="alert" className="text-destructive">
        组件运行异常：{this.state.error}
      </p>
    ) : (
      this.props.children
    );
  }
}
export function App() {
  const [active, setActive] = useState(() =>
    cases.some((c) => c.id === location.hash.slice(1)) ? location.hash.slice(1) : "filters",
  );
  const [dark, setDark] = useState(false);
  const [mica, setMica] = useState(false);
  const [epoch, setEpoch] = useState(0);
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    document.documentElement.dataset.windowBackdrop = mica ? "mica" : "none";
  }, [dark, mica]);
  useEffect(() => {
    const update = () => {
      const id = location.hash.slice(1);
      if (cases.some((c) => c.id === id)) setActive(id);
    };
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  const entry = cases.find((c) => c.id === active)!;
  return (
    <TooltipProvider>
      <div className="eval-shell">
        <header className="eval-header">
          <div>
            <h1>ReUI 组件实验室</h1>
            <p>六类交互 · 基线与候选方案对比</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={mica} onCheckedChange={(v) => setMica(v === true)} />
              Mica 填充
            </label>
            <Button variant="outline" onClick={() => setDark(!dark)}>
              {dark ? <Sun /> : <Moon />}
              {dark ? "浅色" : "深色"}
            </Button>
            <Button variant="outline" onClick={() => setEpoch((v) => v + 1)}>
              <RotateCcw />
              重置本页
            </Button>
          </div>
        </header>
        <div className="eval-layout">
          <aside>
            <nav aria-label="组件实验">
              {cases.map((c, i) => (
                <a key={c.id} href={`#${c.id}`} aria-current={active === c.id ? "page" : undefined}>
                  <span className="nav-number">0{i + 1}</span>
                  <span>
                    {c.name}
                    <small>{c.en}</small>
                  </span>
                </a>
              ))}
            </nav>
            <p className="aside-note">
              左右独立操作，使用同一组固定数据。基线按现有控件方式重组，不是正式页面的完整复制。
            </p>
            <a className="report-link" href="./REPORT.md" target="_blank" rel="noreferrer">
              查看研判记录 ↗
            </a>
          </aside>
          <main className="app-content">
            <div className="case-head">
              <p className="text-muted-foreground text-sm">{entry.en}</p>
              <h2>{entry.name}</h2>
              <p>{entry.task}</p>
            </div>
            <div className="comparison" key={`${active}-${epoch}`}>
              {[false, true].map((reui) => (
                <section className="compare-pane" aria-label={reui ? "ReUI 方案" : "现有方式基线"} key={String(reui)}>
                  <header>
                    <h3>{reui ? "ReUI 方案" : "现有方式基线"}</h3>
                    <span>{reui ? "上游组件 + Fluent 适配" : "复用项目基础控件"}</span>
                  </header>
                  <div className="pane-body">
                    <ErrorBoundary>
                      <Experiment id={active} reui={reui} />
                    </ErrorBoundary>
                  </div>
                </section>
              ))}
            </div>
            <section className="assessment">
              <h3>
                接入研判 <span>{entry.verdict}</span>
              </h3>
              <dl>
                <div>
                  <dt>收益</dt>
                  <dd>{entry.benefit}</dd>
                </div>
                <div>
                  <dt>成本</dt>
                  <dd>{entry.cost}</dd>
                </div>
                <div>
                  <dt>边界</dt>
                  <dd>{entry.boundary}</dd>
                </div>
              </dl>
            </section>
            <details className="scope">
              <summary>实验范围与验收条件</summary>
              <p>
                数据与状态仅存在于本实验页面，不调用 Tauri、远程仓库或真实任务。Mica
                开关只验证网页填充和颜色继承，不代表原生 Windows Mica
                验收。每项需检查鼠标、键盘、深浅主题、空值、禁用及窄屏；研判不等于生产接入许可。
              </p>
            </details>
          </main>
        </div>
      </div>
    </TooltipProvider>
  );
}
