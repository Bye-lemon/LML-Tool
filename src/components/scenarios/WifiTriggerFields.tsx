import { useQuery } from "@tanstack/react-query";
import { Plus, RefreshCw, Trash2, X } from "@/components/ui/fluent-icons";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Combobox,
  ComboboxAnchor,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxGroup,
  ComboboxGroupLabel,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxTrigger,
} from "@/components/ui/combobox";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatError } from "@/lib/feedback";
import { wifiSsidApi, type WifiSsidOperator, type WifiTrigger } from "@/lib/environment-scenes";
import { WIFI_OPERATOR_OPTIONS, isSingleSsidOperator, newWifiTrigger, wifiTriggerError } from "@/lib/wifi-trigger";
import { cn } from "@/lib/utils";

function Choice({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <div className="grid gap-1.5">
      <Label className="text-muted-foreground text-xs">{label}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function SsidCombobox({
  label,
  value,
  onChange,
  saved,
  visible,
  loading,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  saved: string[];
  visible: string[];
  loading: boolean;
}) {
  return (
    <Combobox
      allowCustomValue
      value={value === "" ? null : value}
      itemToLabel={(item) => item}
      onValueChange={(next) => {
        onChange(typeof next === "string" ? next : "");
      }}
      onQueryChange={(query) => {
        if (query !== value) onChange(query);
      }}
      className="min-w-0 flex-1"
    >
      <ComboboxAnchor className="w-full">
        <ComboboxInput
          aria-label={label}
          maxLength={32}
          placeholder={loading ? "正在读取 WiFi 列表，也可直接输入" : "输入或选择 WiFi 名称（SSID）"}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.nativeEvent.isComposing || event.keyCode === 229)) {
              event.preventDefault();
            }
          }}
        />
        <ComboboxTrigger aria-label={`展开 ${label} 的 WiFi 候选`} />
      </ComboboxAnchor>
      <ComboboxContent>
        <ComboboxEmpty>没有匹配的 SSID，可直接使用输入的名称</ComboboxEmpty>
        <ComboboxList>
          {saved.length > 0 && (
            <ComboboxGroup>
              <ComboboxGroupLabel>已保存</ComboboxGroupLabel>
              {saved.map((ssid) => (
                <ComboboxItem key={`saved-${ssid}`} value={ssid} label={ssid}>
                  <span className="min-w-0 break-all">{ssid}</span>
                </ComboboxItem>
              ))}
            </ComboboxGroup>
          )}
          {visible.length > 0 && (
            <ComboboxGroup>
              <ComboboxGroupLabel>附近可搜索</ComboboxGroupLabel>
              {visible.map((ssid) => (
                <ComboboxItem key={`visible-${ssid}`} value={ssid} label={ssid}>
                  <span className="min-w-0 break-all">{ssid}</span>
                </ComboboxItem>
              ))}
            </ComboboxGroup>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

export default function WifiTriggerFields({
  value,
  onChange,
}: {
  value: WifiTrigger[];
  onChange: (next: WifiTrigger[]) => void;
}) {
  const ssidQuery = useQuery({
    queryKey: ["wifi-ssid-options"],
    queryFn: wifiSsidApi.options,
    enabled: value.length > 0,
    staleTime: 30_000,
    retry: false,
  });
  const options = ssidQuery.data;
  const saved = options?.saved ?? [];
  const visible = (options?.visible ?? []).filter((ssid) => !saved.includes(ssid));
  const update = (index: number, patch: Partial<WifiTrigger>) => {
    onChange(value.map((trigger, item) => (item === index ? { ...trigger, ...patch } : trigger)));
  };
  const changeOperator = (index: number, operator: WifiSsidOperator) => {
    const trigger = value[index];
    if (isSingleSsidOperator(operator)) {
      update(index, { operator, ssids: [trigger.ssids[0] ?? ""] });
    } else {
      update(index, { operator });
    }
  };
  const changeSsid = (index: number, ssidIndex: number, ssid: string) => {
    const trigger = value[index];
    if (trigger.ssids[ssidIndex] === ssid) return;
    const ssids = [...trigger.ssids];
    ssids[ssidIndex] = ssid;
    update(index, { ssids });
  };
  const error = wifiTriggerError(value);
  return (
    <div className="space-y-3">
      {value.length === 0 && (
        <p className="text-muted-foreground text-sm">
          还没有 WiFi 触发器。添加后，当连上符合条件的 WiFi 时，可以自动切换到这个情景。
        </p>
      )}
      {value.length > 0 && (
        <div className="space-y-1">
          <div className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            <span>
              {ssidQuery.isError
                ? `读取 WiFi 候选项失败：${formatError(ssidQuery.error)}；可直接手动输入 SSID`
                : ssidQuery.isPending
                  ? "正在读取已保存和附近的 WiFi…"
                  : `已保存 ${saved.length} 个，附近 ${options?.visible.length ?? 0} 个；也可以直接输入 SSID`}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-6 gap-1 px-1.5 text-xs"
              disabled={ssidQuery.isFetching}
              onClick={() => void ssidQuery.refetch()}
            >
              <RefreshCw className={cn("size-3", ssidQuery.isFetching && "animate-spin")} />
              刷新
            </Button>
          </div>
          {options?.saved_error && <p className="text-warning text-xs">已保存的 WiFi：{options.saved_error}</p>}
          {options?.visible_error && (
            <p className="text-warning text-xs">附近的 WiFi：{options.visible_error}；仍可直接输入 SSID。</p>
          )}
        </div>
      )}
      {value.map((trigger, index) => {
        const single = isSingleSsidOperator(trigger.operator);
        const position = index + 1;
        return (
          <article
            key={index}
            aria-label={`WiFi 触发器 ${position}`}
            className={cn("space-y-3 rounded-lg border p-3", !trigger.enabled && "bg-muted/30")}
          >
            <header className="flex items-center gap-2">
              <Checkbox
                id={`wifi-trigger-enabled-${index}`}
                checked={trigger.enabled}
                onCheckedChange={(checked) => update(index, { enabled: checked === true })}
              />
              <Label htmlFor={`wifi-trigger-enabled-${index}`} className="text-sm font-medium">
                启用触发器 {position}
              </Label>
              <div className="grow" />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-8"
                aria-label={`删除触发器 ${position}`}
                onClick={() => onChange(value.filter((_, item) => item !== index))}
              >
                <Trash2 className="size-3.5" />
              </Button>
            </header>
            <Choice
              label={`连上 WiFi 且第 ${position} 个触发器的 SSID 条件`}
              value={trigger.operator}
              options={WIFI_OPERATOR_OPTIONS}
              onChange={(next) => changeOperator(index, next as WifiSsidOperator)}
            />
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <Label className="text-muted-foreground text-xs">SSID</Label>
                <span className="text-muted-foreground text-xs">
                  {single ? "等于/不等于只填一个 SSID" : "属于/不属于可以填多个 SSID"}
                </span>
              </div>
              <div className="space-y-2">
                {trigger.ssids.map((ssid, ssidIndex) => (
                  <div key={ssidIndex} className="flex items-center gap-2">
                    <SsidCombobox
                      label={`第 ${position} 个触发器的 SSID ${ssidIndex + 1}`}
                      value={ssid}
                      onChange={(next) => changeSsid(index, ssidIndex, next)}
                      saved={saved}
                      visible={visible}
                      loading={ssidQuery.isPending}
                    />
                    {!single && trigger.ssids.length > 1 && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="size-8 shrink-0"
                        aria-label={`删除第 ${position} 个触发器的 SSID ${ssidIndex + 1}`}
                        onClick={() => update(index, { ssids: trigger.ssids.filter((_, item) => item !== ssidIndex) })}
                      >
                        <X className="size-3.5" />
                      </Button>
                    )}
                  </div>
                ))}
              </div>
              {!single && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={trigger.ssids.length >= 32}
                  onClick={() => update(index, { ssids: [...trigger.ssids, ""] })}
                >
                  <Plus className="size-3.5" />
                  添加 SSID
                </Button>
              )}
            </div>
          </article>
        );
      })}
      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={value.length >= 16}
        onClick={() => onChange([...value, newWifiTrigger()])}
      >
        <Plus className="size-3.5" />
        添加触发器
      </Button>
    </div>
  );
}
