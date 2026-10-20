import { useId, useState } from "react";
import { ArrowUp, ArrowDown, Check, GripVertical, Send, Search, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { Command, CommandInput, CommandList, CommandItem, CommandEmpty } from "@/components/ui/command";
import { Experiment } from "./main";
import * as KTree from "./catalog-vendor/kibo-tree";
import * as KCombo from "./catalog-vendor/kibo-combobox";
import * as CNumber from "./catalog-vendor/coss-number";
import * as CAutocomplete from "./catalog-vendor/coss-autocomplete";
import * as DStep from "./catalog-vendor/dice-stepper";
import * as DSort from "./catalog-vendor/dice-sortable";
import * as Prompt from "./catalog-vendor/prompt-input";
import { SystemMessage } from "./catalog-vendor/prompt-system";
import { NumberTicker } from "./catalog-vendor/magic-number";
import { BorderBeam } from "./catalog-vendor/magic-border";
import { ShimmerButton } from "./catalog-vendor/magic-shimmer";
import { Spotlight } from "./catalog-vendor/aceternity-spotlight";
import { BackgroundBeams } from "./catalog-vendor/aceternity-background";
export const localDemos = new Set([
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
const repos = ["Qwen/Qwen3-Embedding-0.6B", "BAAI/bge-m3", "BAAI/bge-small-zh-v1.5"];
const initialOrder = ["Agent 分析", "模型仓库", "分词实验室", "端口监控"];
function Controls() {
  const [on, setOn] = useState(true);
  const [text, setText] = useState("");
  const [saved, setSaved] = useState(false);
  return (
    <div className="demo-stack">
      <label>
        任务名称
        <Input
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setSaved(false);
          }}
          placeholder="输入任务名称"
        />
      </label>
      <label className="inline-label">
        <Switch checked={on} onCheckedChange={setOn} />
        跟随会话更新
      </label>
      <div className="demo-actions">
        <Button disabled={!text.trim()} onClick={() => setSaved(true)}>
          {saved ? <Check /> : null}
          {saved ? "已确认" : "确认配置"}
        </Button>
        <Button variant="outline" disabled>
          不可用操作
        </Button>
      </div>
      <output>{text.trim() ? `当前任务：${text}` : "填写名称后可确认"}</output>
    </div>
  );
}
function Choices({ kibo = false }: { kibo?: boolean }) {
  const [value, setValue] = useState("");
  const [open, setOpen] = useState(false);
  return (
    <div className="demo-stack">
      {kibo ? (
        <KCombo.Combobox
          data={repos.map((value) => ({ value, label: value }))}
          type="仓库"
          value={value}
          onValueChange={setValue}
        >
          <KCombo.ComboboxTrigger variant="outline">{value || "选择仓库"}</KCombo.ComboboxTrigger>
          <KCombo.ComboboxContent>
            <KCombo.ComboboxInput placeholder="搜索仓库" />
            <KCombo.ComboboxList>
              <KCombo.ComboboxEmpty>没有匹配的仓库</KCombo.ComboboxEmpty>
              {repos.map((repo) => (
                <KCombo.ComboboxItem key={repo} value={repo}>
                  {repo}
                </KCombo.ComboboxItem>
              ))}
            </KCombo.ComboboxList>
          </KCombo.ComboboxContent>
        </KCombo.Combobox>
      ) : (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button variant="outline" className="w-full justify-between" role="combobox" aria-expanded={open}>
              {value || "选择仓库"}
              <Search />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-80 p-0">
            <Command>
              <CommandInput placeholder="搜索仓库" />
              <CommandList>
                <CommandEmpty>没有匹配的仓库</CommandEmpty>
                {repos.map((repo) => (
                  <CommandItem
                    key={repo}
                    value={repo}
                    onSelect={() => {
                      setValue(repo);
                      setOpen(false);
                    }}
                  >
                    {repo}
                  </CommandItem>
                ))}
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
      )}
      <output>已选：{value || "无"}</output>
    </div>
  );
}
function KiboTree() {
  const [selected, setSelected] = useState<string[]>([]);
  return (
    <div>
      <KTree.TreeProvider defaultExpandedIds={["qwen"]} selectedIds={selected} onSelectionChange={setSelected}>
        <KTree.TreeView>
          <KTree.TreeNode nodeId="qwen">
            <KTree.TreeNodeTrigger>
              <KTree.TreeExpander hasChildren />
              <KTree.TreeIcon hasChildren />
              <KTree.TreeLabel>Qwen3-Embedding</KTree.TreeLabel>
            </KTree.TreeNodeTrigger>
            <KTree.TreeNodeContent hasChildren>
              {["config.json", "tokenizer.json", "model.safetensors"].map((name, i) => (
                <KTree.TreeNode nodeId={name} level={1} isLast={i === 2} key={name}>
                  <KTree.TreeNodeTrigger>
                    <KTree.TreeIcon />
                    <KTree.TreeLabel>{name}</KTree.TreeLabel>
                  </KTree.TreeNodeTrigger>
                </KTree.TreeNode>
              ))}
            </KTree.TreeNodeContent>
          </KTree.TreeNode>
        </KTree.TreeView>
      </KTree.TreeProvider>
      <output>已选：{selected.join("、") || "无"}</output>
    </div>
  );
}
function CossNumber() {
  const [value, setValue] = useState<number | null>(4);
  const [disabled, setDisabled] = useState(false);
  const id = useId();
  return (
    <div className="demo-stack">
      <label htmlFor={id}>并发数</label>
      <CNumber.NumberField id={id} value={value} onValueChange={setValue} min={1} max={16} step={1} disabled={disabled}>
        <CNumber.NumberFieldGroup>
          <CNumber.NumberFieldDecrement aria-label="减少并发数" />
          <CNumber.NumberFieldInput />
          <CNumber.NumberFieldIncrement aria-label="增加并发数" />
        </CNumber.NumberFieldGroup>
      </CNumber.NumberField>
      <label className="inline-label">
        <Checkbox checked={disabled} onCheckedChange={(v) => setDisabled(v === true)} />
        禁用输入
      </label>
      <output>当前值：{value ?? "空值"} · 范围 1–16</output>
    </div>
  );
}
function CossAutocomplete() {
  const [value, setValue] = useState("");
  const id = useId();
  return (
    <div className="demo-stack">
      <label htmlFor={id}>模型仓库</label>
      <CAutocomplete.Autocomplete items={repos} value={value} onValueChange={setValue}>
        <CAutocomplete.AutocompleteInput
          id={id}
          showTrigger
          showClear
          placeholder="组织 / 仓库名"
          triggerProps={{ "aria-label": "显示候选" }}
          clearProps={{ "aria-label": "清空仓库" }}
        />
        <CAutocomplete.AutocompletePopup>
          <CAutocomplete.AutocompleteEmpty>没有候选，可继续输入。</CAutocomplete.AutocompleteEmpty>
          <CAutocomplete.AutocompleteList>
            {(repo: string) => (
              <CAutocomplete.AutocompleteItem key={repo} value={repo}>
                {repo}
              </CAutocomplete.AutocompleteItem>
            )}
          </CAutocomplete.AutocompleteList>
        </CAutocomplete.AutocompletePopup>
      </CAutocomplete.Autocomplete>
      <output>当前输入：{value || "空"}</output>
    </div>
  );
}
function DiceSteps() {
  const [step, setStep] = useState("data");
  const [confirmed, setConfirmed] = useState(false);
  const steps = [
    { id: "data", label: "选择数据" },
    { id: "fields", label: "配置字段" },
    { id: "run", label: "运行实验" },
  ];
  return (
    <DStep.Stepper
      value={step}
      onValueChange={setStep}
      onValidate={(target, direction) => direction === "prev" || target !== "run" || confirmed}
    >
      <DStep.StepperList className="flex items-center gap-2">
        {steps.map((s, i) => (
          <DStep.StepperItem
            key={s.id}
            value={s.id}
            completed={steps.findIndex((x) => x.id === step) > i}
            disabled={i === 2 && !confirmed}
            className="flex flex-1 items-center gap-2"
          >
            <DStep.StepperTrigger className="flex items-center gap-2">
              <DStep.StepperIndicator className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground flex size-7 items-center justify-center rounded-full border">
                {i + 1}
              </DStep.StepperIndicator>
              <DStep.StepperTitle className="text-sm">{s.label}</DStep.StepperTitle>
            </DStep.StepperTrigger>
            {i < 2 && <DStep.StepperSeparator className="bg-border h-px flex-1" />}
          </DStep.StepperItem>
        ))}
      </DStep.StepperList>
      <div className="step-body">
        <DStep.StepperContent value="data">已载入 reviews.csv · 240 行</DStep.StepperContent>
        <DStep.StepperContent value="fields">
          <label className="inline-label">
            <Checkbox checked={confirmed} onCheckedChange={(v) => setConfirmed(v === true)} />
            确认 candidate 与 reference
          </label>
          {!confirmed && <p className="demo-hint">确认字段后才能进入运行步骤。</p>}
        </DStep.StepperContent>
        <DStep.StepperContent value="run">按源行配对 · 240 对文本</DStep.StepperContent>
      </div>
      <div className="demo-actions">
        <DStep.StepperPrev className="demo-native-button">上一步</DStep.StepperPrev>
        <DStep.StepperNext className="demo-native-button" disabled={step === "fields" && !confirmed}>
          下一步
        </DStep.StepperNext>
      </div>
      <output>当前步骤：{steps.findIndex((x) => x.id === step) + 1} / 3</output>
    </DStep.Stepper>
  );
}
function DiceSort() {
  const [items, setItems] = useState(initialOrder);
  function move(i: number, delta: number) {
    const next = [...items];
    [next[i], next[i + delta]] = [next[i + delta], next[i]];
    setItems(next);
  }
  return (
    <>
      <DSort.Sortable value={items} onValueChange={setItems} getItemValue={(item) => item}>
        <DSort.SortableContent className="demo-stack">
          {items.map((item, i) => (
            <DSort.SortableItem key={item} value={item} className="sort-row">
              <DSort.SortableItemHandle aria-label={`拖动${item}`} className="drag-handle">
                <GripVertical size={18} />
              </DSort.SortableItemHandle>
              <span className="flex-1">{item}</span>
              <Button
                size="icon"
                variant="ghost"
                aria-label={`${item}上移`}
                disabled={i === 0}
                onClick={() => move(i, -1)}
              >
                <ArrowUp />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                aria-label={`${item}下移`}
                disabled={i === items.length - 1}
                onClick={() => move(i, 1)}
              >
                <ArrowDown />
              </Button>
            </DSort.SortableItem>
          ))}
        </DSort.SortableContent>
      </DSort.Sortable>
      <output>顺序：{items.join(" → ")}</output>
    </>
  );
}
function PromptDemo() {
  const [text, setText] = useState("");
  const [sent, setSent] = useState("");
  function submit() {
    if (text.trim()) {
      setSent(text.trim());
      setText("");
    }
  }
  return (
    <div className="demo-stack">
      <Prompt.PromptInput value={text} onValueChange={setText} onSubmit={submit}>
        <Prompt.PromptInputTextarea placeholder="输入一条消息，Enter 确认草稿" aria-label="消息草稿" />
        <Prompt.PromptInputActions className="justify-end">
          <Button size="icon" disabled={!text.trim()} onClick={submit} aria-label="确认草稿">
            <Send />
          </Button>
        </Prompt.PromptInputActions>
      </Prompt.PromptInput>
      <output>{sent ? `已确认草稿：${sent}` : "等待输入"}</output>
    </div>
  );
}
function SystemDemo() {
  const [retried, setRetried] = useState(false);
  return (
    <div className="demo-stack">
      <SystemMessage variant="action">已选择模型缓存，可继续配置。</SystemMessage>
      <SystemMessage variant="warning" fill>
        当前输入超过候选窗口。
      </SystemMessage>
      <SystemMessage variant="error" cta={{ label: "重试", onClick: () => setRetried(true) }}>
        读取任务失败。
      </SystemMessage>
      {retried && <output>已触发重试操作；实验不访问服务。</output>}
    </div>
  );
}
function MagicDemo({ id }: { id: string }) {
  const [count, setCount] = useState(128);
  const [pressed, setPressed] = useState(false);
  if (id === "magic-number")
    return (
      <div className="demo-stack">
        <span className="demo-hint">已索引会话</span>
        <NumberTicker key={count} value={count} className="text-5xl font-semibold tracking-tight" />
        <Button variant="outline" onClick={() => setCount((v) => v + 32)}>
          增加 32 条
        </Button>
      </div>
    );
  if (id === "magic-shimmer")
    return (
      <div className="visual-stage">
        <ShimmerButton onClick={() => setPressed(true)}>{pressed ? "已触发操作" : "探索组件目录"}</ShimmerButton>
      </div>
    );
  return (
    <div className="visual-stage relative rounded-xl border">
      <div className="relative z-10 text-center">
        <CheckCircle2 className="mx-auto mb-3" />
        <h4>任务已完成</h4>
        <p>观察边框动效对阅读的影响</p>
      </div>
      <BorderBeam duration={6} />
    </div>
  );
}
function AceternityDemo({ id }: { id: string }) {
  return (
    <div className="visual-stage dark-showcase">
      {id === "aceternity-spotlight" ? <Spotlight className="-top-20 left-0" fill="white" /> : <BackgroundBeams />}
      <div className="relative z-10 text-center">
        <span className="text-xs text-neutral-400">LML TOOL</span>
        <h4 className="mt-3 text-3xl font-semibold text-white">工具与模型工作台</h4>
        <p className="mt-3 text-neutral-300">比较展示风格与工具界面的差异</p>
      </div>
    </div>
  );
}
export function CatalogDemo({ id }: { id: string }) {
  if (id.startsWith("reui-")) return <Experiment id={id.slice(5)} reui />;
  if (id.startsWith("base-")) return <Experiment id={id.slice(5)} reui={false} />;
  if (id === "controls") return <Controls />;
  if (id === "choices") return <Choices />;
  if (id === "kibo-tree") return <KiboTree />;
  if (id === "kibo-combobox") return <Choices kibo />;
  if (id === "coss-number") return <CossNumber />;
  if (id === "coss-autocomplete") return <CossAutocomplete />;
  if (id === "dice-stepper") return <DiceSteps />;
  if (id === "dice-sortable") return <DiceSort />;
  if (id === "prompt-input") return <PromptDemo />;
  if (id === "prompt-system") return <SystemDemo />;
  if (id.startsWith("magic-")) return <MagicDemo id={id} />;
  return <AceternityDemo id={id} />;
}
