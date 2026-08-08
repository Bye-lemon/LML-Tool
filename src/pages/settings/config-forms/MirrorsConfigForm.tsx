import { forwardRef } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { ConfigFormSection } from "./ConfigFormSection";
import { useValidatedConfigFormRef } from "./useValidatedConfigFormRef";
import type { ConfigFormHandle, ConfigFormProps } from "./types";

interface MirrorsFormValues {
  presets: Array<{ id: string; url: string }>;
  active: Record<string, string>;
  files: Record<string, boolean>;
}

function parseMirrorsFormData(data: Record<string, unknown>): MirrorsFormValues {
  const mirrors = (data.mirrors as Record<string, unknown> | undefined) ?? data;
  const presetsRaw = (mirrors.presets as Record<string, string> | undefined) ?? {};
  const activeRaw = (mirrors.active as Record<string, string> | undefined) ?? {};
  const filesRaw = (mirrors.files as Record<string, boolean> | undefined) ?? {};

  return {
    presets: Object.entries(presetsRaw).map(([id, url]) => ({ id, url: String(url ?? "") })),
    active: Object.fromEntries(ACTIVE_KEYS.map((k) => [k, activeRaw[k] ?? ""])),
    files: {
      npmrc: filesRaw.npmrc ?? true,
      pip_ini: filesRaw.pip_ini ?? true,
      maven_settings: filesRaw.maven_settings ?? true,
      gradle_init: filesRaw.gradle_init ?? false,
      cargo_config: filesRaw.cargo_config ?? true,
    },
  };
}

function serializeMirrorsForm(values: MirrorsFormValues): Record<string, unknown> {
  const presets: Record<string, string> = {};
  for (const p of values.presets) {
    const id = p.id.trim();
    if (id) presets[id] = p.url.trim();
  }
  const active: Record<string, string> = {};
  for (const [k, v] of Object.entries(values.active)) {
    if (v.trim()) active[k] = v.trim();
  }
  return {
    mirrors: {
      presets,
      active,
      files: values.files,
    },
  };
}

const ACTIVE_KEYS = ["npm", "pip", "uv", "goproxy", "cargo", "maven", "gradle"] as const;
const FILE_KEYS = [
  { key: "npmrc", label: "写入用户 .npmrc" },
  { key: "pip_ini", label: "写入 pip.ini" },
  { key: "maven_settings", label: "写入 Maven settings.xml" },
  { key: "gradle_init", label: "写入 Gradle init" },
  { key: "cargo_config", label: "写入 Cargo config.toml" },
] as const;

const mirrorsFormSchema = z.object({
  presets: z.array(z.object({ id: z.string(), url: z.string() })),
  active: z.record(z.string(), z.string()),
  files: z.record(z.string(), z.boolean()),
});

export const MirrorsConfigForm = forwardRef<ConfigFormHandle, ConfigFormProps>(function MirrorsConfigForm(
  { initialData },
  ref,
) {
  const defaults = parseMirrorsFormData(initialData);
  const form = useForm<MirrorsFormValues>({
    defaultValues: defaults,
    mode: "onBlur",
  });

  useValidatedConfigFormRef(ref, form, mirrorsFormSchema, serializeMirrorsForm);

  const presets = form.watch("presets");

  return (
    <Form {...form}>
      <div className="space-y-6">
        <ConfigFormSection title="Preset 定义" hint="白名单 URL，应用时仅能选择此处定义的 id">
          <div className="space-y-3">
            {presets.map((_, index) => (
              <div key={index} className="grid gap-2 sm:grid-cols-2">
                <FormField
                  control={form.control}
                  name={`presets.${index}.id`}
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Preset ID</FormLabel>
                      <FormControl>
                        <Input {...field} className="font-mono text-sm" placeholder="npm_npmmirror" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name={`presets.${index}.url`}
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>URL</FormLabel>
                      <FormControl>
                        <Input {...field} className="font-mono text-sm" placeholder="https://..." />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>
            ))}
            {presets.length === 0 ? (
              <p className="text-muted-foreground text-sm">暂无 preset，请使用 Raw 模式编辑或添加默认模板。</p>
            ) : null}
          </div>
        </ConfigFormSection>

        <ConfigFormSection title="期望生效（active）" hint="与各生态 scan 结果对比，用于漂移检测">
          <div className="grid gap-3 sm:grid-cols-2">
            {ACTIVE_KEYS.map((key) => (
              <FormField
                key={key}
                control={form.control}
                name={`active.${key}`}
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{key}</FormLabel>
                    <FormControl>
                      <Input
                        value={field.value ?? ""}
                        onChange={field.onChange}
                        onBlur={field.onBlur}
                        className="font-mono text-sm"
                        placeholder="preset id"
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            ))}
          </div>
        </ConfigFormSection>

        <ConfigFormSection title="文件写入开关" hint="关闭后 apply scope=file 将跳过对应文件">
          <div className="space-y-3">
            {FILE_KEYS.map(({ key, label }) => (
              <FormField
                key={key}
                control={form.control}
                name={`files.${key}`}
                render={({ field }) => (
                  <FormItem className="flex items-center justify-between gap-4 rounded-lg border px-3 py-2">
                    <FormLabel className="font-normal">{label}</FormLabel>
                    <FormControl>
                      <Switch checked={!!field.value} onCheckedChange={field.onChange} />
                    </FormControl>
                  </FormItem>
                )}
              />
            ))}
          </div>
        </ConfigFormSection>
      </div>
    </Form>
  );
});
