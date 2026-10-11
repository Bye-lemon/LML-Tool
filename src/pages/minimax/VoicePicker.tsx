import { useEffect, useRef, useState } from "react";
import { AudioLines, Check, Plus, RefreshCw, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

type Voice = { id: string; name: string; source: "official" | "custom" };
const storageKey = "lml-tool.minimax.voices.v1";
const known: Record<string, [string, string]> = {
  "male-qn-qingse": ["青涩青年", "男声"],
  "male-qn-jingying": ["精英青年", "男声"],
  "male-qn-badao": ["霸道青年", "男声"],
  "male-qn-daxuesheng": ["大学生", "男声"],
  "female-shaonv": ["少女", "女声"],
  "female-yujie": ["御姐", "女声"],
  "female-chengshu": ["成熟女性", "女声"],
  "female-tianmei": ["甜美女声", "女声"],
};
const officialVoice = (id: string): Voice => ({ id, name: known[id]?.[0] ?? id, source: "official" });
const validId = (id: string) => !!id && id.length <= 256 && !/\s/.test(id);
function readVoices(): { items: Voice[]; error: string } {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
    if (
      !Array.isArray(raw) ||
      !raw.every(
        (v) =>
          v &&
          typeof v.id === "string" &&
          validId(v.id) &&
          typeof v.name === "string" &&
          ["official", "custom"].includes(v.source),
      )
    )
      throw new Error();
    return { items: raw, error: "" };
  } catch {
    return { items: [], error: "无法读取已保存音色，请检查应用存储权限或数据。" };
  }
}

export function VoicePicker({
  value,
  onChange,
  ids,
  loading,
  error,
  refresh,
  disabled,
}: {
  value: string;
  onChange: (id: string) => void;
  ids: string[];
  loading: boolean;
  error?: string;
  refresh: () => void;
  disabled: boolean;
}) {
  const [stored, setStored] = useState(readVoices);
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<Voice | null>(null);
  const current =
    chosen?.id === value ? chosen : (stored.items.find((v) => v.id === value) ?? (value ? officialVoice(value) : null));
  function persist(items: Voice[]) {
    try {
      localStorage.setItem(storageKey, JSON.stringify(items));
      setStored({ items, error: "" });
      return true;
    } catch {
      return false;
    }
  }
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <div className="space-y-3 border-y py-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-medium">当前音色</h3>
          <DialogTrigger asChild>
            <Button variant="outline" disabled={disabled}>
              更换音色
            </Button>
          </DialogTrigger>
        </div>
        <div className="flex items-center gap-3">
          <AudioLines className="bg-muted text-muted-foreground size-10 shrink-0 rounded-full p-2" aria-hidden="true" />
          <div className="min-w-0">
            <p className="font-medium break-words">{current?.name ?? "尚未选择音色"}</p>
            {current && (
              <>
                <p className="text-muted-foreground font-mono text-xs break-all">{value}</p>
                <p className="text-muted-foreground text-xs">{current.source === "custom" ? "手动 ID" : "官方音色"}</p>
              </>
            )}
          </div>
        </div>
      </div>
      <DialogContent size="large" className="max-w-[900px]" aria-describedby="voice-picker-description">
        <DialogHeader>
          <DialogTitle>选择音色</DialogTitle>
          <DialogDescription id="voice-picker-description" className="sr-only">
            选择来源、分类或搜索音色，确认后应用到配音设置。
          </DialogDescription>
        </DialogHeader>
        {open && (
          <VoicePickerSession
            current={current}
            ids={ids}
            stored={stored.items}
            storageError={stored.error}
            persist={persist}
            loading={loading}
            error={error}
            refresh={refresh}
            cancel={() => setOpen(false)}
            confirm={(v) => {
              setChosen(v);
              onChange(v.id);
              setOpen(false);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function VoicePickerSession({
  current,
  ids,
  stored,
  storageError,
  persist,
  loading,
  error,
  refresh,
  cancel,
  confirm,
}: {
  current: Voice | null;
  ids: string[];
  stored: Voice[];
  storageError: string;
  persist: (items: Voice[]) => boolean;
  loading: boolean;
  error?: string;
  refresh: () => void;
  cancel: () => void;
  confirm: (v: Voice) => void;
}) {
  const [draft, setDraft] = useState(current);
  const [tab, setTab] = useState("official");
  const [filter, setFilter] = useState("全部");
  const [search, setSearch] = useState("");
  const [manual, setManual] = useState(false);
  const [id, setId] = useState("");
  const [name, setName] = useState("");
  const [notice, setNotice] = useState({ text: "", error: false });
  const input = useRef<HTMLInputElement>(null);
  const confirmButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (manual) input.current?.focus();
  }, [manual]);
  const filters = tab === "official" ? ["全部", "男声", "女声", "其他"] : ["全部", "收藏的官方音色", "保存的 ID"];
  const list = (tab === "official" ? [...new Set(ids)].map(officialVoice) : stored).filter((v) => {
    const category =
      tab === "official" ? (known[v.id]?.[1] ?? "其他") : v.source === "official" ? "收藏的官方音色" : "保存的 ID";
    return (
      (filter === "全部" || category === filter) &&
      `${v.name} ${v.id}`.toLowerCase().includes(search.trim().toLowerCase())
    );
  });
  function save(items: Voice[], success: string) {
    const ok = persist(items);
    setNotice({ text: ok ? success : "保存失败，请检查应用存储权限后重试。", error: !ok });
    return ok;
  }
  function applyManual(keep: boolean) {
    const nextId = id.trim();
    if (!validId(nextId)) {
      setNotice({ text: "请输入不含空白字符的音色 ID，最多 256 个字符。", error: true });
      input.current?.focus();
      return;
    }
    const next: Voice = { id: nextId, name: name.trim() || nextId, source: "custom" };
    if (keep && !save([...stored.filter((v) => v.id !== nextId), next], "已保存，确认后使用")) return;
    if (!keep) setNotice({ text: "已暂选，确认后使用", error: false });
    setDraft(next);
    setManual(false);
    if (keep) {
      setTab("mine");
      setFilter("保存的 ID");
      setSearch("");
    }
    confirmButton.current?.focus();
  }
  return (
    <>
      <DialogBody>
        {!manual ? (
          <div className="flex justify-end">
            <Button
              variant="outline"
              onClick={() => {
                setManual(true);
                setNotice({ text: "", error: false });
              }}
            >
              <Plus className="size-4" aria-hidden="true" />
              手动输入 ID
            </Button>
          </div>
        ) : (
          <div className="space-y-3 border-b pb-4">
            <div className="flex items-center justify-between">
              <h3 className="font-medium">添加音色</h3>
              <Button variant="ghost" onClick={() => setManual(false)}>
                关闭手动输入
              </Button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1">
                <span>音色名称（可选）</span>
                <Input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
              </label>
              <label className="space-y-1">
                <span>音色 ID</span>
                <Input
                  ref={input}
                  value={id}
                  onChange={(e) => setId(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      applyManual(true);
                    }
                  }}
                />
              </label>
            </div>
            <p className="text-muted-foreground text-sm">
              ID 将原样用于配音，可用性在生成时校验。保存后可再次选择；取消选择不会撤销保存。
            </p>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => applyManual(true)}>保存到我的音色</Button>
              <Button variant="outline" onClick={() => applyManual(false)}>
                暂选此 ID
              </Button>
            </div>
          </div>
        )}
        <div className="flex gap-5 border-b" aria-label="音色来源">
          {[
            ["official", "官方音色"],
            ["mine", "我的音色"],
          ].map(([key, label]) => (
            <Button
              key={key}
              variant="ghost"
              aria-pressed={tab === key}
              className={tab === key ? "text-primary border-primary rounded-none border-b-2" : "rounded-none"}
              onClick={() => {
                setTab(key);
                setFilter("全部");
                setSearch("");
                setNotice({ text: "", error: false });
              }}
            >
              {label}
              <span className="text-muted-foreground text-xs">
                {key === "official" ? new Set(ids).size : stored.length}
              </span>
            </Button>
          ))}
        </div>
        <Input
          aria-label="搜索音色名称或 ID"
          placeholder="搜索音色名称或 ID"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <div className="flex flex-wrap gap-2" aria-label="音色分类">
          {filters.map((item) => (
            <Button
              key={item}
              variant="outline"
              size="sm"
              className={filter === item ? "border-primary bg-primary/10 text-primary rounded-full" : "rounded-full"}
              aria-pressed={filter === item}
              onClick={() => setFilter(item)}
            >
              {item}
            </Button>
          ))}
        </div>
        {storageError && (
          <p role="alert" className="text-destructive text-sm">
            {storageError}
          </p>
        )}
        {notice.text && (
          <p
            role={notice.error ? "alert" : "status"}
            className={notice.error ? "text-destructive text-sm" : "text-primary text-sm"}
          >
            {notice.text}
          </p>
        )}
        {tab === "official" && (
          <>
            <div className="flex items-center justify-between gap-2">
              <p className="text-muted-foreground text-sm">{loading ? "正在读取音色列表…" : `${list.length} 个音色`}</p>
              <Button variant="ghost" size="sm" disabled={loading} onClick={refresh}>
                <RefreshCw className="size-4" aria-hidden="true" />
                刷新列表
              </Button>
            </div>
            {error && (
              <p role="alert" className="text-destructive text-sm">
                {error}
              </p>
            )}
          </>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          {list.map((v) => (
            <div
              key={v.id}
              className={`relative flex min-w-0 items-start gap-2 rounded-lg border p-4 ${draft?.id === v.id ? "border-primary bg-primary/10" : "bg-card"}`}
            >
              <button
                type="button"
                className="focus-windows absolute inset-0 rounded-lg"
                aria-label={`选用${v.name}`}
                aria-pressed={draft?.id === v.id}
                onClick={() => {
                  setDraft(v);
                  setNotice({ text: "", error: false });
                }}
              />
              <div className="pointer-events-none min-w-0 flex-1 space-y-2">
                <p className="font-medium break-words">{v.name}</p>
                <p className="text-muted-foreground text-xs">
                  {v.source === "custom" ? "手动保存" : (known[v.id]?.[1] ?? "官方音色")}
                </p>
                <p className="text-muted-foreground font-mono text-xs break-all">{v.id}</p>
              </div>
              {draft?.id === v.id && (
                <Check className="text-primary pointer-events-none size-4 shrink-0" aria-hidden="true" />
              )}
              <Button
                className="relative shrink-0"
                variant="ghost"
                size={tab === "official" ? "icon" : "sm"}
                aria-label={tab === "official" ? `收藏${v.name}` : `移除${v.name}`}
                disabled={tab === "official" && stored.some((item) => item.id === v.id)}
                onClick={() =>
                  tab === "official"
                    ? save([...stored, v], "已收藏到我的音色")
                    : save(
                        stored.filter((item) => item.id !== v.id),
                        "已从我的音色移除",
                      )
                }
              >
                {tab === "official" ? (
                  <Star
                    className={`size-4 ${stored.some((item) => item.id === v.id) ? "text-primary fill-current" : ""}`}
                    aria-hidden="true"
                  />
                ) : (
                  "移除"
                )}
              </Button>
            </div>
          ))}
        </div>
        {!list.length && !loading && (
          <p className="text-muted-foreground py-8 text-center text-sm">
            {search
              ? "没有匹配的音色"
              : tab === "mine"
                ? "我的音色为空，可收藏官方音色或手动输入 ID。"
                : "此分类暂无音色，可刷新列表或手动输入 ID。"}
          </p>
        )}
      </DialogBody>
      <DialogFooter className="flex-row flex-wrap items-center justify-between sm:justify-between">
        <div className="min-w-0 flex-1">
          <p className="text-muted-foreground text-xs">待使用音色</p>
          <p className="font-medium break-words">{draft?.name ?? "尚未选择"}</p>
          {draft && <p className="text-muted-foreground font-mono text-xs break-all">{draft.id}</p>}
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={cancel}>
            取消
          </Button>
          <Button ref={confirmButton} disabled={!draft} onClick={() => draft && confirm(draft)}>
            使用此音色
          </Button>
        </div>
      </DialogFooter>
    </>
  );
}
