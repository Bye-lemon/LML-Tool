# 素材搜索

桌面入口为「资产中心 → 素材搜索」，路径 `/assets/materials`。页面包含「图标与 SVG」「图片」「Logo」三个页签，分别保留搜索状态。图标提供 SVG/透明 PNG 复制与导出；图片通过 Unsplash 搜索并下载完整尺寸图片；Logo 支持按品牌名称搜索、预览、单文件下载与复制。

## 图标使用

1. 首次打开时读取四个图标库。未缓存的库从公开 npm 下载；之后的搜索直接使用缓存。「更新图标库」主动检查最新版。
2. 输入中文或英文关键词，按图标库及线性/填充风格筛选。中文通过内置常见概念词典展开，例如「搜索」对应 `search`、`find`、`magnifying-glass`。多个概念同时匹配，未知中文可能没有结果，可以改用英文。
3. 点击图标查看详情，勾选加入导出。切换查询、筛选或分页保留选择；最多选择 200 项。
4. 设置颜色、尺寸与格式，点击「导出所选」，在确认列表中选择保存位置。导出 ZIP 包含图标、完整许可和来源清单；已有同名文件不会覆盖。

「仅搜索本地缓存」关闭联网读取。更新失败时，已缓存图标继续可用，来源卡片显示失败原因。损坏的缓存通过新建快照恢复，不替换原有文件。

SVG 复制与 ZIP 导出的尺寸指输出宽度（16–1024 px），高度保持原始比例。「PNG 复制长边」独立设置为 512、1024、2048 或 4096 px，默认 1024 px；从 SVG 矢量路径按目标分辨率重新渲染，保持比例和透明背景。SVG 保留 `viewBox`。导出期间冻结选择及输出参数；取消、保存对话框关闭或导出失败都保留选择。已经写入并完成同步的文件才显示「已导出」。

三个页签的筛选项均将标签放在控件上方。宽内容区横向排列并加宽控件，窄内容区自动换行、占满可用宽度。详情中的导出格式、预览背景与 PNG 尺寸采用相同排列。颜色和尺寸使用同高控件。取色器采用 Windows 11 Fluent 风格浮层，支持色谱、色相滑条、常用颜色及十六进制输入；它是应用内控件，不调用旧式 Win32 颜色对话框。拖动时仅更新当前图标的详情和选中缩略图，结束后才更新其他图标；键盘与精确颜色输入直接提交。

## 来源与许可

| 图标库              | 图标许可                              | 上游                                                            |
| ------------------- | ------------------------------------- | --------------------------------------------------------------- |
| Fluent System Icons | MIT                                   | [Microsoft](https://github.com/microsoft/fluentui-system-icons) |
| Tabler Icons        | MIT                                   | [Tabler](https://github.com/tabler/tabler-icons)                |
| Lucide              | ISC，部分派生图标同时保留 Feather MIT | [Lucide 许可](https://lucide.dev/license)                       |
| Heroicons           | MIT                                   | [Tailwind Labs](https://github.com/tailwindlabs/heroicons)      |

接入范围由固定白名单控制，图标数据使用 `@iconify-json/<collection>` 包。下载验证包名、版本、固定 npm 地址、SHA-512 完整性以及包内 SPDX 许可；许可发生变化时停止接入并显示错误。

库中的隐藏图标、`brand-*` 图标和已知品牌名称不进入结果。这是产品过滤规则，不能穷尽识别所有品牌；MIT/ISC 不授予商标权。分发素材或其修改版本时仍需保留原始版权与许可声明。

完整许可快照位于 `src-tauri/resources/material-licenses/`，其中 Lucide 包含 Cole Bemis 的 Feather MIT 声明。`provenance.json` 记录快照来源、获取日期、包版本和校验摘要。维护脚本 `scripts/fetch-material-license-snapshots.mjs` 从上游 npm 包读取许可，不执行下载包中的代码；Fluent 的许可由其官方仓库快照提供。新增来源或上游许可内容变化时，需维护完整快照。

## 输出与缓存

ZIP 中包含：

- `icons/`：所选 SVG 或 PNG，文件名包含图标库、名称及内容版本摘要。
- `LICENSES/<collection>.txt`：所涉及图标库的完整许可文本。
- `LICENSES/provenance.json`：许可快照的来源证据。
- `THIRD_PARTY_NOTICES.txt`：图标库和许可原始链接。
- `asset-manifest.json`：每个文件的来源、图标包版本/地址/完整性、素材内容版本、许可摘要、输出摘要及颜色/尺寸/格式修改记录。

「复制 SVG」将来源和完整许可文本内嵌到 `<metadata>`。「复制 PNG」按当前颜色与独立的 PNG 复制长边生成透明图片，PNG 的 UTF-8 iTXt 元数据保留来源与完整许可；剪贴板同时写入 PNG 和带 Alpha 通道的 Windows CF_DIBV5 位图。PNG 文件导出与复制共用矢量渲染器，尺寸参数独立。粘贴应用如何处理透明度与元数据需单独验收。

缓存位于 `%USERPROFILE%\.lml-tool\materials\catalogs\<collection>\`，以图标数据的 SHA-256 内容版本标识不可变快照。导出重新从缓存解析图标，前端不传入任意 SVG 内容；更新后，已选旧版本仍使用对应快照导出。

缓存文件在后台阻塞任务中按长度限制一次读入缓冲区，再解析 JSON 并验证 SHA-256。每个内存中的图标库版本只建立一次搜索索引，建立时完整检查名称、品牌过滤及 SVG 安全规则；后续搜索复用索引，只为当前页生成 SVG。索引不写入磁盘，读取缓存时重新建立，缓存格式保持兼容。首次下载仍取决于网络与上游服务。

SVG 只允许静态几何、分组、渐变、裁剪和蒙版，拒绝脚本、事件、外部引用、CSS、DTD 和嵌入页面。预览使用图片数据 URL，透明 PNG 由 Rust 本地渲染。下载压缩包限制 16 MiB、展开数据限制 48 MiB，单批图标内容限制 64 MiB。

## 图片使用

1. 打开「图片」页签，在「图片来源」中配置 Unsplash 开发者应用的 Access Key。密钥保存在 Windows 凭据管理器中，不回传前端、不写入浏览器存储。配置界面仅显示是否已保存，搜索请求验证实际访问权限。获取入口：[Unsplash 应用管理](https://unsplash.com/oauth/applications)。
2. 输入关键词并提交搜索。输入过程中不请求服务；提交搜索、调整方向/排序、翻页时发送关键词和筛选条件。部分常用中文概念转换为英文，结果上方显示实际检索词。方向对应 landscape / portrait / squarish，排序支持相关度和最新；最低长边在当前来源页本地筛选，未知尺寸排除。
3. 网格和列表均使用 API 返回的 small 直链，详情使用 regular 直链，保留 ixid 等参数。每张图片附摄影师及 Unsplash 链接，链接包含 utm_source=lml-tool 和 utm_medium=referral。下载清单同样显示署名。
4. 勾选最多 20 张图片，查看逐图清单并选择 ZIP 保存位置。跨搜索、布局和页签保留选择。复制署名包含作者、作品、许可链接及本应用未修改图片的说明。

图片适用 [Unsplash License](https://unsplash.com/license)，允许免费商用并限制未经修改的照片转售等用途；不标注为 CC0 或 CC BY。人物、商标等其他权利按具体用途核对。开发者演示应用通常每小时 50 次 API 请求，生产额度需要申请；产品发布资格与额度遵循 [API 接入规则](https://help.unsplash.com/en/articles/2511245-unsplash-api-guidelines) 和 [API 条款](https://unsplash.com/api-terms)。

搜索使用 Client-ID 请求头和 Accept-Version: v1，不把密钥放入 URL。每页 20 张，最多访问前 100 页；相同查询使用 10 分钟内存缓存，最多 32 个来源页，按密钥区分并在配置变更时清空。结果显示查询时的剩余额度，缓存命中时这不是实时额度。401、额度耗尽和 429 限流分别提示，不自动连续重试。

### 图片归档与下载边界

用户确认本地保存位置后，逐张读取最新 `/photos/{id}` 记录，检查作品编号、署名链接、图片地址与许可，再请求 API 返回的 `links.download_location` 上报下载。上报失败会停止本次归档。搜索、预览、加入选择和取消保存对话框均不触发下载上报。上报响应不用于图片预览或图片下载，实际下载使用原记录的 `urls.full`。参考 [官方 API 文档](https://unsplash.com/documentation)。

ZIP 中包含：

- `images/<Unsplash ID>.<扩展名>`：完整尺寸 full 图片，保留实际 JPG、PNG 或 WebP 字节，不由本应用转换或裁剪。CDN full 版本不宣称等同摄影师上传的原始文件。
- `source-and-license.json`：最新作品记录、摄影师、原始作品/图片链接、许可、读取时间、下载上报状态、实际尺寸、字节数与 SHA-256；其他权利核验明确为未核验。
- `ATTRIBUTION.txt`：摄影师与 Unsplash 署名、作品和许可链接、本应用未修改图片的说明。

图片请求使用应用代理设置，仅允许 Unsplash CDN HTTPS 地址，每次重定向再次校验，并拒绝内网解析、账号密码 URL、非标准端口及 HTTPS 降级；API 密钥不发送给 CDN。单图最多 40 MiB、总量最多 200 MiB，单边最多 30000 像素、总画布最多 1 亿像素。API 声明尺寸用于筛选，归档使用实际文件尺寸。

进度按逐图字节更新；响应未提供总量时显示已接收字节。保存采用任务独立临时归档，完成后同步写入新文件。已有同名文件不会覆盖；失败或取消只清理本次临时文件和未完成的目标文件，选择保留。关闭保存对话框不会显示成功。

## Logo 使用

1. 打开第三个「Logo」页签，首次读取公开目录；无需密钥。按品牌名称搜索并筛选来源、浅色或深色文件版本。每页 48 个版本，不把图形、文字及明暗变体合并成一个文件。
2. 点击结果后加载原始 SVG，在详情预览经本地解析的静态版本。原色保留，预览背景可选择透明棋盘、浅色或深色；背景不会写入下载文件。
3. 「下载 SVG」保存矢量文件，「下载 PNG」按 128–2048 px 长边生成透明图片并保持比例。「复制 SVG」「复制 PNG」复用已确认的文件版本；PNG 使用 Windows 原生剪贴板格式。已有同名文件不会覆盖。
4. 「更新来源」读取新目录，单一来源失败不会隐藏其他来源。更新失败且存在有效缓存时继续使用旧目录并显示原因。Svgl 目录中的重复或无效地址被跳过，数量直接显示。加载预览失败时下载、复制禁用，可重试。

| 来源                                                   | 目录与文件                                                                                           | 库代码许可 |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- | ---------- |
| [Svgl](https://svgl.app/docs/api)                      | `api.svgl.app` 公开目录，`svgl.app` SVG                                                              | MIT        |
| [SVG Logos](https://github.com/gilbarbara/logos)       | 官方仓库 `logos.json` 及 `logos/*.svg`                                                               | CC0-1.0    |
| [LobeHub Icons](https://github.com/lobehub/lobe-icons) | npm 静态 SVG 包，UNPKG 按确切版本读取，验证每文件 SHA256 SRI；兼容 `icons/` 与旧版 `light/`、`dark/` | MIT        |

**Logo 的商标和版权属于各品牌。库的代码许可不授予品牌使用权。** 详情提供来源、库许可、品牌官网，以及来源提供的品牌规范入口；不能把 Logo 标注为已获得商用商标授权。通用图标页的品牌过滤规则继续保留。

搜索词在完整目录中本地匹配；联网获取目录和网格 SVG 时对应来源会收到连接信息。缓存位于 `%USERPROFILE%\.lml-tool\materials\logos\<source>\`：目录和许可按 SHA256 保存快照，选中后按实际 SVG 内容摘要保存文件，下载使用详情已确认的摘要，前端不能传入任意 SVG 或下载 URL。库许可快照和来源摘要位于 `src-tauri/resources/material-licenses/logo-*.txt`、`logo-provenance.json`，来源许可变化时需维护这些快照。SVG 的 `<metadata>`、PNG 的 UTF-8 iTXt 内嵌来源、品牌规范、权利说明及完整库许可。

官方资源请求遵循应用代理设置，只允许白名单 HTTPS 主机并验证公网解析；不跟随未经确认的重定向。目录最多 8 MiB，单 SVG 最多 512 KiB、8192 元素。Logo 独立解析静态 CSS、渐变、内部引用与过滤器，随后转为本地渲染器的静态 SVG；拒绝脚本、事件、外部引用、字体文本、DTD、嵌入页面及位图，不修改通用图标的校验规则。不支持的文件会显示预览错误。

## 验证

图标交互测试位于 `tests/materials-page.test.tsx`，后端与剪贴板数据测试分别位于 `src-tauri/src/commands/materials/tests.rs` 和 `clipboard.rs`。图片交互测试位于 `tests/material-images.test.tsx`，后端验证位于 `images/tests.rs`。普通测试不写入真实剪贴板，不依赖公网或真实 Windows 凭据。

Logo 交互测试位于 `tests/material-logos.test.tsx`，目录、文件校验、缓存、SVG 与透明 PNG 测试位于 `src-tauri/src/commands/materials/logos.rs`。图标测试覆盖拖动中仅选中预览变化、拖动结束再同步网格。

PNG 测试检查独立输出分辨率、长宽比例、实际像素颜色、透明度及完整许可；搜索索引测试检查版本内复用、过滤规则、计数与分页。已有 Fluent 缓存的本地读取和搜索计时可单独运行；该测试只读缓存，不访问公网或写入真实剪贴板：

```powershell
cargo test --manifest-path src-tauri/Cargo.toml --lib commands::materials::tests::benchmark_cached_fluent_search --offline -- --ignored --nocapture
```

该计时测量 Rust 测试构建中的缓存读取与查询耗时，不能替代原生窗口或首次联网下载的完整体验验收。

联网验收单独运行：

```powershell
cargo test --manifest-path src-tauri/Cargo.toml --lib commands::materials::tests::online_catalogues_and_real_svg_png_exports --offline -- --ignored --nocapture
cargo test --manifest-path src-tauri/Cargo.toml --lib commands::materials::logos::tests::live_logo_sources --offline -- --ignored --nocapture
# 在当前进程安全设置 LML_UNSPLASH_ACCESS_KEY 后运行：
cargo test --manifest-path src-tauri/Cargo.toml --lib commands::materials::images::tests::online_unsplash_search_and_archive --offline -- --ignored --nocapture
```

`--offline` 只限制 Cargo 拉取依赖；联网测试仍访问公开 npm 或 Unsplash API/CDN。构建、模拟交互、真实联网数据、Windows 原生保存和目标应用粘贴验收属于不同证据层级。
