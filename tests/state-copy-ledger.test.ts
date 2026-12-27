import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

/**
 * 裸空状态文案台账（单向收敛闸门）。
 *
 * 目的：把「还有哪些页面没收敛到 src/lib/state-copy.ts 的 STATE_COPY」变成一条会失败的测试。
 * 收敛一页，就从 tests/fixtures/state-copy-ledger.json 删掉对应条目；新增裸文案会失败，
 * 已收敛但没删台账也会失败，失败信息会一次列出全部差异并给出剩余条数。
 *
 * 扫描规则（与台账 generation 字段一致）：
 * - 遍历 src/**\/*.{ts,tsx}；排除 src/lib/state-copy.ts（收敛目标本身，不算未收敛）、
 *   tests/**、*.test.*、*.d.ts；
 * - 逐行匹配 /暂无|还没有|没有可用的|尚未|无匹配/；
 * - 跳过 trim 后以 //、*、/* 开头的纯注释行；
 * - file 用相对仓库根、正斜杠；text 是该行 trim 后的原文；同一文件里完全相同的行存多条；
 * - ALLOWED 里的行是「本来就不是空状态」的文案，扫描时直接跳过，不要求登记；
 * - 与台账按 file+text 做集合比较，双向校验。
 *
 * src/components/layout/state-art/ 与 src/pages/DesignStatesPage.tsx 不排除：
 * 它们要用 STATE_COPY 取文案；页面里出现字面量就该被拦下。
 */

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC_ROOT = path.join(REPO_ROOT, "src");
const LEDGER_FILE = path.join(REPO_ROOT, "tests", "fixtures", "state-copy-ledger.json");

/** 收敛目标本身：STATE_COPY 的八类文案是终点，不记入台账，台账才可能清到 0。 */
const CANONICAL_COPY_FILE = "src/lib/state-copy.ts";
const BARE_COPY = /暂无|尚无|还没有|尚未|没有可用的|没有匹配|无匹配|未找到|未配置/;

interface LedgerEntry {
  file: string;
  text: string;
}

interface BareCopyLine extends LedgerEntry {
  line: number;
}

/**
 * 命中关键词但本来就不是空状态的行。分类写在这里，是为了让「为什么不算空状态」可被复查；
 * 新增一条必须给出归类的理由，不能顺手把台账删干净。
 */
const ALLOWED: LedgerEntry[] = [
  // 状态标签、回退值与说明：描述当前事实，不承担「没有东西」的引导。
  {
    file: "src/components/development/SourceDetailSheet.tsx",
    text: '<p className="font-mono text-sm break-all">{source.value || "尚未确认地址"}</p>',
  },
  { file: "src/components/development/ToolDetailSheet.tsx", text: '? "检测到 · 所选作用域无匹配记录"' },
  { file: "src/components/development/ToolDetailSheet.tsx", text: ': "安装记录尚未确认"}' },
  {
    file: "src/components/layout/TaskCenter.tsx",
    text: 'all: "暂无后台活动。计算任务、生图请求、下载、插件安装与端口转发开始后会出现在这里。",',
  },
  { file: "src/components/layout/TaskCenter.tsx", text: 'finished: "还没有已结束的活动。",' },
  { file: "src/components/materials/LogoMaterialsPanel.tsx", text: ': "尚未可用"}' },
  {
    file: "src/components/memory/MemoryResult.tsx",
    text: '<p className="text-muted-foreground text-xs">这个仓库没有可用的上下文档位，曲线未生成。</p>',
  },
  {
    file: "src/components/nlp/EmbeddingMultiscaleProfile.tsx",
    text: 'if (!row) return <p className="text-muted-foreground text-sm">没有可用的非自身近邻，多 K 诊断不适用。</p>;',
  },
  {
    file: "src/components/nlp/EmbeddingMultiscaleProfile.tsx",
    text: '<p className="text-sm">没有可用的标签邻域，归一化邻域熵不适用；其他多 K 统计仍可使用。</p>',
  },
  {
    file: "src/components/nlp/VectorProjectionView.tsx",
    text: '" 缺少原始向量或投影尚未完成，未定位命中仍可在检索列表查看。"}',
  },
  {
    file: "src/pages/EnvPage.tsx",
    text: '尚未配置 profile · 请在<strong className="text-foreground"> 环境变量 → Profile 管理 </strong>中添加',
  },
  { file: "src/pages/MaterialsPage.tsx", text: 'unavailable: "尚未缓存",' },
  { file: "src/pages/MaterialsPage.tsx", text: ': "尚未缓存"}' },
  { file: "src/pages/MaterialsPage.tsx", text: "图标库尚未可用，请检查来源状态后重试。" },
  {
    file: "src/pages/ModelMemoryPage.tsx",
    text: '<p className="text-[13px] font-semibold">{busy ? "正在读取元数据…" : "还没有结果"}</p>',
  },
  { file: "src/pages/NavPage.tsx", text: ': "尚未同步"}' },
  {
    file: "src/components/proxy-convert/StoreAcquirePanel.tsx",
    text: 'const formatDate = (value: string | null) => (value ? new Date(value).toLocaleString() : "尚未检查");',
  },
  {
    file: "src/components/proxy-convert/UnifiedFavoritesPanel.tsx",
    text: 'const formatDate = (value: string | null) => (value ? new Date(value).toLocaleString() : "尚未检查");',
  },
  { file: "src/components/proxy-convert/UnifiedFavoritesPanel.tsx", text: 'return "尚未建立基准";' },
  // 服务状态与交付状态标签：描述当前事实，不是空状态。
  { file: "src/pages/voice-input/VoiceConsoleTab.tsx", text: '? "已复制到剪贴板，尚未写入"' },
  { file: "src/pages/voice-input/VoiceConsoleTab.tsx", text: ': "尚未配置"}' },
  { file: "src/pages/nlp/UnicodePage.tsx", text: '{normalized === text ? "内容无变化" : "预览有变化，尚未修改输入"}' },
  {
    file: "src/pages/settings/NlpCacheSettings.tsx",
    text: '<p className="text-muted-foreground font-mono text-sm break-all">{current || "尚未读取"}</p>',
  },

  // 输入框/下拉占位符：属于控件文案，不是空状态。
  {
    file: "src/components/nlp/EmbeddingBuildPanel.tsx",
    text: '{!cachedModels.length && <NativeSelectOption value="">暂无完整缓存</NativeSelectOption>}',
  },
  {
    file: "src/components/nlp/RetrievalExplorer.tsx",
    text: '{!collections.length && <NativeSelectOption value="">暂无向量库</NativeSelectOption>}',
  },
  {
    file: "src/components/nlp/TokenizerPicker.tsx",
    text: 'placeholder={loading ? "正在读取已缓存分词器…" : items.length ? "搜索已缓存分词器" : "暂无已缓存分词器"}',
  },
  {
    file: "src/pages/nlp/EmbeddingLabPage.tsx",
    text: '{!collections.length && <NativeSelectOption value="">暂无向量库</NativeSelectOption>}',
  },
  {
    file: "src/pages/settings/ConfigBackupSettings.tsx",
    text: '<Input readOnly value={importPath} placeholder="尚未选择文件" />',
  },

  // 说明与校验：触发器配置说明、计时说明、输入校验，不是空状态。
  {
    file: "src/components/scenarios/WifiTriggerFields.tsx",
    text: "<ComboboxEmpty>没有匹配的 SSID，可直接使用输入的名称</ComboboxEmpty>",
  },
  {
    file: "src/components/scenarios/WifiTriggerFields.tsx",
    text: "还没有 WiFi 触发器。添加后，当连上符合条件的 WiFi 时，可以自动切换到这个情景。",
  },
  {
    file: "src/components/scenarios/WifiTriggerStatusCard.tsx",
    text: "尚未触发过。应用在托盘运行时会监听 WiFi；自动切换只执行已授权且预检通过的情景。",
  },
  {
    file: "src/lib/wifi-trigger.ts",
    text: "if (trigger.ssids.length === 0) return `第 ${position} 个 WiFi 触发器还没有填写 SSID`;",
  },
  // 错误、确认与文档字符串：失败态另有 StatePanel 与 toast，不走空状态。
  {
    file: "src/components/development/ToolDetailSheet.tsx",
    text: '<p className="text-muted-foreground text-sm">尚未取得该管理器的已安装版本记录，请刷新检测。</p>',
  },
  {
    file: "src/components/env/EnvironmentScenesPanel.tsx",
    text: '"当前编辑尚未保存，切换后将丢失名称、环境变量、镜像源、代理和网卡配置的修改。",',
  },
  {
    file: "src/components/materials/LogoMaterialsPanel.tsx",
    text: '<p className="text-muted-foreground py-12 text-center text-sm">来源尚未可用，请检查来源状态后重试。</p>',
  },
  {
    file: "src/components/settings/UnsavedChangesProvider.tsx",
    text: 'void showConfirm("离开未保存的配置", "当前修改尚未保存。离开将丢弃这些修改。", {',
  },
  {
    file: "src/lib/gh-proxy-api.ts",
    text: '? "未找到该 Tag 对应的 Release 版本或仓库不存在（404）"',
  },
  {
    file: "src/lib/nlp-input-templates.ts",
    text: '\'query 必须为非空字符串；id 唯一，category 可选。relevance 是文档 ID 到 0–3 整数等级的映射，例如 {"doc-001":3,"doc-002":0}；请依据真实相关性填写。空对象表示尚未标注，省略的文档表示未判断。使用已有向量库时，文档 ID 必须与该库一致。TXT 每行一条查询，不含标注。\',',
  },
  { file: "src/lib/nlp-vector-umap-engine.ts", text: 'if (!this.model) throw new Error("UMAP 尚未完成拟合。");' },
  { file: "src/lib/visual/workspace.ts", text: 'if (!image) throw new Error("当前结果尚未就绪，请检查图像与参数");' },
  {
    file: "src/pages/voice-input/voice-model.ts",
    text: 'if (settings.enabled && !providerReady) return "DeepSeek 服务尚未就绪，不能保存启用设置。";',
  },
  { file: "src/lib/webcam-capture/camera.ts", text: 'throw new Error("视频尚未就绪，无法冻结帧。");' },
  {
    file: "src/pages/HomePage.tsx",
    text: 'void showConfirm("放弃未保存的配置？", "当前模式的改动尚未保存，关闭后会丢失。", {',
  },
  {
    file: "src/pages/ImageGenPage.tsx",
    text: 'if (!maskBase64) throw new Error("蒙版尚未就绪，请等待原图加载后重试。");',
  },
  {
    file: "src/pages/ModelResourcesPage.tsx",
    text: '"下载尚未完成，离开会取消当前任务；已下载的分片会保留，可在「模型列表」恢复下载。",',
  },
  {
    file: "src/pages/settings/ConfigEditorPanel.tsx",
    text: 'if (!configFormRef.current) throw new Error("配置表单尚未就绪，请稍后重试。");',
  },
  { file: "src/components/model-inventory.tsx", text: 'title="本机还没有模型记录"' },
  {
    file: "src/components/dsh-plugins/ProfileSwitcher.tsx",
    text: '<span className="font-mono break-all">{value || "未找到 profile"}</span>',
  },
  { file: "src/components/layout/CommandPalette.tsx", text: "<CommandEmpty>未找到匹配项</CommandEmpty>" },
  {
    file: "src/components/materials/ImageMaterialsPanel.tsx",
    text: '{loading ? "正在搜索图片…" : result ? `本页 ${visible.length} 张 · 第 ${result.page} 页` : "尚无结果"}',
  },
  {
    file: "src/components/materials/LogoMaterialsPanel.tsx",
    text: '{loading ? "正在搜索 Logo…" : result ? `${result.total.toLocaleString()} 个结果` : "尚无结果"}',
  },
  {
    file: "src/components/network/NetworkDiagnosticsPanel.tsx",
    text: '{row.interface}：<span className="break-all">{row.servers.join("，") || "未配置"}</span>',
  },
  {
    file: "src/components/network/NetworkDiagnosticsPanel.tsx",
    text: '{value.enabled ? "已启用" : "已关闭"} · {value.server || "未配置地址"}',
  },
  {
    file: "src/components/network/NetworkDiagnosticsPanel.tsx",
    text: '{value.use_setup_script ? "已启用" : "已关闭"} · {value.pac_url || "未配置地址"}',
  },
  { file: "src/components/nlp/TokenizerPicker.tsx", text: "<ComboboxEmpty>没有匹配的已缓存分词器</ComboboxEmpty>" },
  {
    file: "src/lib/network-diagnostics-api.ts",
    text: '`手动代理${value.enabled ? "启用" : "关闭"}；地址=${value.server || "未配置"}；绕过=${value.bypass || "无"}；设置脚本${value.use_setup_script ? "启用" : "关闭"}；PAC=${value.pac_url || "未配置"}；自动检测${value.auto_detect ? "启用" : "关闭"}`,',
  },
  {
    file: "src/lib/office-lint/rules/docx.ts",
    text: 'description: "正文出现「错误! 未找到引用源」等未能解析的交叉引用占位文本。",',
  },
  {
    file: "src/lib/office-lint/rules/docx.ts",
    text: "/(?:错误[!！]\\s*未找到引用源|Error[!！]\\s*Reference source not found|未找到引用源|Reference source not found)/gi;",
  },
  {
    file: "src/lib/office-lint/zip.ts",
    text: 'if (eocd < 0) throw new Error("文件不是有效的 Office 文档（未找到 ZIP 目录）。");',
  },
  {
    file: "src/pages/Ec2Page.tsx",
    text: '<span className="font-mono">{selectedTenant?.aws?.region || "未配置"}</span>',
  },
  { file: "src/pages/LlmBenchmarkPage.tsx", text: 'empty = "尚无可绘制的已返回样本。",' },
  { file: "src/pages/LlmBenchmarkPage.tsx", text: 'empty="尚无同时具备完整 usage 和墙钟记录的档位。"' },
  { file: "src/pages/LlmBenchmarkPage.tsx", text: 'empty="尚无具备成功正文样本和墙钟记录的档位。"' },
  { file: "src/pages/MaterialsPage.tsx", text: ': "尚无结果"}' },
  { file: "src/pages/net/NetworkPage.tsx", text: '<dd>{selectedDetails.dns.join("，") || "未配置"}</dd>' },
  {
    file: "src/pages/net/ProxyPage.tsx",
    text: '<SelectValue placeholder={serverProfiles.length === 0 ? "未配置" : "选择代理 Profile"} />',
  },
  {
    file: "src/pages/settings/LlmSettings.tsx",
    text: '{savedApiKey ? `已保存 ${llmMaskKey(savedApiKey)}` : "未配置"} · 存于 Windows 凭据管理器，不写入',
  },
  {
    file: "src/pages/settings/LlmSettings.tsx",
    text: '{currentSavedKey ? `已保存 ${llmMaskKey(currentSavedKey)}` : "未配置"} · 存于 Windows',
  },
  {
    file: "src/pages/settings/VoiceServiceSettings.tsx",
    text: '{providerQuery.data?.api_key ? `已保存 ${llmMaskKey(providerQuery.data.api_key)}` : "未配置"} · 存于',
  },
  {
    file: "src/lib/tray-popover.ts",
    text: 'return fallback ? `直连 · ${fallback.name}` : "未配置";',
  },
];

function listSourceFiles(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      listSourceFiles(fullPath, found);
      continue;
    }
    if (!/\.(?:ts|tsx)$/.test(entry.name)) continue;
    if (/\.test\./.test(entry.name) || /\.d\.ts$/.test(entry.name)) continue;
    found.push(fullPath);
  }
  return found;
}

function keyOf(entry: LedgerEntry): string {
  return `${entry.file}\u0000${entry.text}`;
}

function scanBareCopy(): BareCopyLine[] {
  const allowed = new Set(ALLOWED.map(keyOf));
  const found: BareCopyLine[] = [];
  for (const fullPath of listSourceFiles(SRC_ROOT).sort()) {
    const file = path.relative(REPO_ROOT, fullPath).split(path.sep).join("/");
    if (file === CANONICAL_COPY_FILE || file.startsWith("tests/")) continue;
    const lines = readFileSync(fullPath, "utf8").split(/\r?\n/);
    lines.forEach((raw, index) => {
      const text = raw.trim();
      if (!text) return;
      if (text.startsWith("//") || text.startsWith("*") || text.startsWith("/*")) return;
      if (!BARE_COPY.test(text)) return;
      const entry = { file, text };
      if (allowed.has(keyOf(entry))) return;
      found.push({ ...entry, line: index + 1 });
    });
  }
  return found;
}

function readLedger(): LedgerEntry[] {
  const parsed = JSON.parse(readFileSync(LEDGER_FILE, "utf8")) as { entries?: LedgerEntry[] };
  if (!Array.isArray(parsed.entries)) {
    throw new Error(`台账格式错误：${LEDGER_FILE} 需要 { generation, entries } 结构。`);
  }
  return parsed.entries;
}

it("裸空状态文案必须与台账一致：新增要改用 STATE_COPY，收敛后要删台账", () => {
  const scanned = scanBareCopy();
  const ledger = readLedger();
  const scannedKeys = new Set(scanned.map(keyOf));
  const ledgerKeys = new Set(ledger.map(keyOf));

  const unregistered = scanned.filter((entry) => !ledgerKeys.has(keyOf(entry)));
  const stale = ledger.filter((entry) => !scannedKeys.has(keyOf(entry)));

  if (!unregistered.length && !stale.length) {
    console.log(`空状态文案台账：${scanned.length} 条待收敛`);
    return;
  }

  const failures = [
    ...unregistered.map(
      (entry) =>
        `新增的空状态文案未登记：${entry.file} "${entry.text}"（请改用 src/lib/state-copy.ts 的 STATE_COPY，或在 ALLOWED 里说明为什么不是空状态）\n  ↳ ${entry.file}:${entry.line}`,
    ),
    ...stale.map((entry) => `台账已过期：${entry.file} "${entry.text}"（这一页已经收敛，请从台账删除该条）`),
    `剩 ${scanned.length} 条待收敛`,
  ];

  expect(failures, `空状态文案台账与源码不一致（新增 ${unregistered.length} 条，过期 ${stale.length} 条）`).toEqual([]);
});
