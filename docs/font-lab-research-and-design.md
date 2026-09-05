# 字体排版实验室：需求调研与实现

调研日期：2026-09-05。入口：视觉工具箱 → 字体排版实验室，路由 `/font-lab`。

## 1. 问题与需求

图像标注中的 CJK 与西文常由两个字体分别绘制。仅共用字号和左上角坐标，会混淆三种独立的量：字体的设计坐标与行度量、指定字符的实际轮廓边界、排版后的横向推进量。

| 需求层 | 用户需要解决的问题 | 已实现 |
| --- | --- | --- |
| 字体来源 | 直接选系统字体，或检查一个字体文件 | Windows 系统／用户安装字体搜索下拉、刷新、文件导入、TTC/OTC 字面选择、内置 OFL 示例 |
| 字体检查 | 字体到底覆盖多少字符、包含多少字形、度量是多少 | 文件字节数、cmap 有效码点数、maxp 字形数、UPM、hhea / OS/2 Typo / OS/2 Win、cap-height、x-height、全局 bbox、覆盖分组、默认可变轴 |
| 混排校准 | 同字号视觉大小不一致、基线错位、换行裁切 | 真实字形轮廓；5 种对齐策略、西文比例／偏移、行距、字体切换间距、参考字、字偶距与连字开关 |
| 诊断与迁移 | 找到缺字来源，并将结果带回脚本 | 显式缺字／回退、对照预览、每段 advance 与 bbox、SVG / PNG / JSON / Python 导出 |

## 2. 调研结论与一手资料

- **Pillow 的默认锚点不是基线。** 横排默认 `la`（left-ascender）。两个字体共用这个 y，可能仍有不同的 baseline；`ls` 可明确指定左侧基线。参考：[Pillow text anchors](https://pillow.readthedocs.io/en/stable/handbook/text-anchors.html)。
- **bbox 与 advance 不可互换。** 空格可能有 advance 而没有轮廓；斜体会探出推进范围。`textbbox()` 用于包围绘制结果，`textlength()` 用于决定下一段起点；字偶距意味着分段后再累加宽度可能与整段不同。参考：[Pillow ImageDraw](https://pillow.readthedocs.io/en/stable/reference/ImageDraw.html)、[FreeType glyph metrics](https://freetype.org/freetype2/docs/glyphs/glyphs-3.html)。
- **升降部有多套来源。** hhea、OS/2 Typo、OS/2 Win 应分别展示。Win 值主要描述裁剪范围；这里把 WinDescent 转成负值供几何计算，lineGap 记为 0，因为该组没有此字段。参考：[OpenType OS/2](https://learn.microsoft.com/en-us/typography/opentype/spec/os2)。
- **字符与字形是多对多关系。** 一个字符可能经替换得到不同字形，多个字符可形成连字。必须进行 shaping，而不是简单逐字符累加。参考：[HarfBuzz overview](https://harfbuzz.github.io/what-is-harfbuzz.html)。
- **OpenCV 标准 putText 不是任意字体加载器。** 标准绘制接口主要采用 Hershey 字体；Unicode 字体可采用 FreeType/HarfBuzz contrib 模块，或 Pillow 绘制再转换 RGB/BGR。参考：[OpenCV drawing functions](https://docs.opencv.org/4.x/d6/d6e/group__imgproc__draw.html)、[OpenCV FreeType](https://docs.opencv.org/4.x/d4/dfc/group__freetype.html)。

## 3. 开源方案比较与选择

| 项目 | 适用范围 | 本功能采用方式 |
| --- | --- | --- |
| [fontkit](https://github.com/foliojs/fontkit) · MIT | 浏览器／Node 读取 TTF、OTF、WOFF、WOFF2、TTC；字符映射、shaping、轮廓路径 | 选用并锁定 2.0.4，在 Web Worker 中解析和排版；不依赖系统 CSS fallback |
| [opentype.js](https://github.com/opentypejs/opentype.js) · MIT | 读写 OpenType、字形路径与基本排版 | 备选；本次更重视 Windows 字体集合与压缩网页字体的统一读取 |
| [FontTools](https://fonttools.readthedocs.io/en/latest/ttLib/ttFont.html) | Python 访问原始表、子集、格式转换 | 用于导出脚本读取度量，并将 WOFF/WOFF2 或集合字面转成 Pillow 可读取的 SFNT |
| [FreeType](https://freetype.org/) / [HarfBuzz](https://harfbuzz.github.io/) | 栅格化／复杂 shaping 的底层实现 | 通过 Pillow/可选 libraqm 或 OpenCV contrib 使用；作为进一步验证的参考实现 |
| [Fontsource](https://fontsource.org/) / Noto Sans SC / Geist Sans | 可随应用分发的 OFL 字体资源 | 复用仓库已有包中的简体与拉丁子集，不下载用户字体或打包 Windows 商业字体 |

选择 fontkit 的主要理由是统一解析与轮廓度量能力。浏览器 FontFace / Canvas 通常只能得到当前文本的运行时度量，不能单独满足 cmap 字符数、maxp 字形数、各套字体表度量和集合字面的检查需求。

## 4. 几何规则

字体单位按 `sizePx / unitsPerEm` 转像素；字体坐标 y 向上，预览／Pillow 画布 y 向下。以下 `a`、`d` 都是缩放后的数值，`d` 保留负号。CJK 基线为 0，西文基线向下移动 `Δy`：

| 策略 | Δy（不含手动偏移） |
| --- | --- |
| 共用基线 | `0` |
| 升部对齐 | `aLatin - aCjk` |
| 度量框居中 | `(aLatin + dLatin - aCjk - dCjk) / 2` |
| 参考字面顶部 | `yMaxLatin - yMaxCjk` |
| 参考字面居中 | `(yMaxLatin + yMinLatin - yMaxCjk - yMinCjk) / 2` |

参考字默认「永国」／「Hx」，以固定参考字测量，避免正文改动导致偏移跳变。“匹配参考字面高度”给出两组轮廓高度之比，可作为起点，但不能替代对字重、字宽和视觉重心的判断。

字素簇分段保留组合附加符号和 variation selector；CJK 脚本、CJK 标点及全角字符优先选 CJK。其他字符优先选西文，半角标点可指定槽位。回退以完整字素簇为单位，仅尝试另一槽位，不调用系统自动替代字体。每个连续字体段进行 shaping，并保留 glyph offsets 与 advances。

## 5. 系统字体与实现边界

Windows 字体注册机制参考 [Microsoft Font installation](https://learn.microsoft.com/en-us/windows/win32/gdi/font-installation-and-deletion) 与微软自身的 [WindowsDeveloperConfig 用户字体安装实现](https://github.com/microsoft/WindowsDeveloperConfig/blob/main/windows-dev-config/README.md)。本功能只读取这些注册信息。

- Windows 后端只读枚举 HKLM 与 HKCU 的 `SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts`，覆盖系统安装和当前用户安装的文件字体。相对路径分别解析到 Windows Fonts 和用户 Fonts 目录；绝对路径与环境变量值也支持。合并同一路径别名，跳过不存在的文件与 `.fon` 位图字体。
- 两个槽位分别提供搜索框和字体下拉；选择后读取该字体的实际文件字节，走与手动导入一致的度量流程。注册表名称只是选择标签，最终家族名和度量来自字体文件。
- 仅按需加载 fontkit Worker。64 MiB 文件限制、128 MiB 解压声明／表总大小限制、30 秒 Worker 超时；导出 PNG 限制总像素和边长。
- 独立线程内保留字体对象，JSON 报告只包含元数据和排版参数。SVG 为轮廓路径，不依赖原字体安装。载入失败保留上一份有效字体；Worker 致命错误清空字体并允许重新载入。
- 当前处理从左到右的横排，显式换行，不做段落自动换行、竖排或完整双向布局。可变字体显示轴信息并使用默认值；彩色 Emoji 不保证彩色／序列渲染。
- 文件大小为原始导入文件字节数，TTC 为整个集合。字符数排除 `.notdef`，不计 Unicode variation sequences；字形数包含 `.notdef` 和替换字形。示例是子集，不代表完整字族。
- 字体文件不嵌入 JSON／Python。Python 导出要求用户指定原字体路径，保留 TTC 索引，并用 Pillow 重测 bbox 与 advance。栅格 hinting、字号取整和 shaping 实现差异可能造成像素差异，不宣称与 SVG 完全一致。

## 6. 文件与验证入口

- 页面与系统字体选择：`src/pages/FontLabPage.tsx`、`src/components/font-lab/`。
- 字体解析、几何规则、Worker 与导出：`src/lib/font-lab/`。
- Windows 枚举命令：`src-tauri/src/commands/font_lab.rs`，通过 `src/lib/tauri-commands.ts` 调用。
- 回归：`tests/font-lab.test.ts`（真实 OFL 字体、TTC 集合、shaping、几何、缺字与导出）、`tests/font-lab-page.test.tsx`（系统字体选择、刷新与失败保留）。
- 运行：`npm run typecheck`、`npm run lint:ci`、`npm run build`、`npm test`；Rust：`cargo test --lib commands::font_lab`。

### 本次验证记录

- 33 项相关前端测试通过：字体解析与几何 14 项、系统字体页面交互 3 项、路由 7 项、工具启用持久化 9 项。
- Windows 实际枚举与路径过滤 2 项 Rust 测试通过。
- `typecheck`、`lint:ci`、`format:check` 与生产构建通过；构建保留仓库已有依赖的大体积 chunk 等提示。
- `node tests/smoke/font-lab-worker.mjs` 通过：直接执行生产构建出的浏览器 Worker，验证 WOFF2 解压、字符统计、混排和 SVG 路径。
- `node tests/smoke/font-lab.mjs` 通过：五种策略和 Windows TTC + Arial 斜体，共 6 组真实 Python 运行。6 组 Pillow 与 OpenCV 输出分别进行像素比较，结果一致；FontTools 独立核对 cmap、maxp、UPM、Typo 和 Win 数据。
- 构建版浏览器实测示例加载、字号／偏移调节和 PNG 导出。48 px 示例的 hhea 升部对齐偏移为 −11.52 px；西文放大到 1.25× 并叠加 +5.5 px 后为 +5.02 px，与公式一致。
- Python 验证环境位于忽略的 `.venv/font-lab/`；脚本可通过 `FONT_LAB_PYTHON` 指定其他环境，不是运行桌面功能的前提。
