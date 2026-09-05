# 视觉工具箱：项目调研、专业化审计与图像流转设计

> **实施状态入口（2026-09-05）：[视觉工具箱 P0 实施说明](visual-toolbox-p0.md)。** 本轮已接入 19 个视觉叶页面及 GPT-Image，支持图像／二值 mask／alpha mask 的兼容槽位流转、双图输入、会话草稿与资源来源，并落地完整输入 Worker、HSV／形态学真实 OpenCV、严格差分尺寸策略和批处理取消。
>
> **交互决策已更新：`Ctrl + Shift + Space` 唤起唯一流转模态，页面不增加常驻资产栏、流转按钮或“应用并发送”按钮。** 下文涉及这些控件的建议已被此决策覆盖。
>
> **下文为改造前调研快照。** 问题表、候选路线图、“尚未创建”路径及历史测试数均不代表当前实施状态。P0 仍限于当前会话、RGBA8 工作路径；跨重启项目、统一 ROI／标注几何传播和 ICC 专业处理链尚未完成。部分 TS 算法及 Python 脚本不保证逐像素一致；OpenCV 本地懒加载文件约 15.5 MB，当前批量 PNG 使用浏览器下载。完整边界和最终验收记录以实施说明及本轮验收结果为准。

改造前调研日期：2026-09-05。依据：当时工作区代码、12 个测试文件、补充的内存执行验证，以及成熟项目的官方仓库和文档。以下内容形成时尚未实施产品代码改造，未安装外部引擎，也未完成 Windows 安装包、GPU 或性能基准验证。

**核心建议：优先建设统一图像工作区、可靠的算子契约和可复用管线。** 现有功能已经覆盖大量基础视觉处理，下一阶段的价值在于让一张图及其 mask、ROI、检测结果可以连续处理、比较、复现和批量执行。

按用户本次明确的范围，OCR 不纳入功能建议与路线图。主流程为：导入/生成 → 几何与色彩预处理 → 分割/掩码 → 检测/测量 → 对比验证 → 批量导出。AI 抠图或外部生成工作流是可选扩展。

**1. 已有能力：12 个一级入口，19 个叶页面。**

入口依据为 [nav-groups.ts](D:/PlayGround/lml-tool/src/lib/nav-groups.ts:73)，实际页面以 [main.tsx](D:/PlayGround/lml-tool/src/main.tsx) 的路由为准。分析学内部的多个分析标签不另外计作叶页面。GPT-Image 属 AI 分组，不计入这 12 个视觉入口，但适合作为统一工作区的输入和结果来源。

| 一级入口     | 实际已有能力                                                                                            | 最有价值的增强                                                               |
| ------------ | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| 扫描件效果   | PDF/图片输入、DPI、倾斜、灰度、纸色、噪声、模糊、阴影、JPEG 质量、预设和 PDF 输出                       | PDF 单页进入共享资产栏；处理后的图片组装 PDF；记录随机种子                   |
| 色彩实验室   | HSV 阈值/取色/容差/H 环绕；RGB/HSV/Lab/YCrCb 通道；CLAHE、Gamma、亮度与对比度                           | 原图与 mask 双输出；统一色彩与通道解释；记录后端语义                         |
| 分析学实验室 | 直方图、统计、像素探针/放大镜、线剖面、ROI/投影、Hue/HS 分布、调色板、FFT、清晰度/噪声/局部对比度、EXIF | 原图/派生图/ROI 联动比较；保存分析表；统一坐标、单位、版本                   |
| 分割与边缘   | 全局/Otsu/自适应均值/自适应高斯阈值、开闭清理、轮廓过滤；Canny/Sobel；Hough 直线/圆                     | 输出真实 mask、轮廓、线/圆对象；连通性/轮廓度量可配置；算法准确性验证        |
| 几何变换     | 缩放、最近邻/双线性、比例保持；重解释/中心裁剪/填充；旋转/缩放/平移/翻转/剪切；四点透视                 | 全部选区存原图坐标；变换同步到 mask/ROI；高质量缩小；透明边界；交互裁剪      |
| 形态学实验室 | 腐蚀、膨胀、开、闭、梯度、顶帽、黑帽；矩形/椭圆/十字核；二值/灰度                                       | 直接接收上游 mask，避免重复阈值；保留原图叠加参照；明确核大小与单位          |
| 滤波实验室   | 盒式、高斯、中值、双边、Unsharp；前后对比                                                               | 同一区域 1:1 对比；统一边界/Alpha 策略；噪声与细节指标联动                   |
| 检测测量     | Blob 阈值、面积/圆度过滤、统计覆盖；距离/角度/矩形面积、像素/物理单位标定                               | mask → labels/轮廓 → 对象表；图表和画布双向选中；标定随图像版本变化          |
| 模板匹配     | SQDIFF/CCORR/CCOEFF 归一化、多尺度、最佳框、热力图                                                      | 明确搜索图/模板输入槽；搜索 ROI；多结果与 NMS；结果阈值；可选旋转搜索        |
| 图像差分     | 绝对差分、阈值 mask、SSIM 图                                                                            | 明确 A/B 角色与对齐策略；差异统计；阈值/Alpha/抗锯齿设置；差异 mask 继续分析 |
| 摄像头实况   | 预览、冻结单帧、PNG 下载                                                                                | 冻结即登记为资产，可直接送入任意兼容工具；记录采集尺寸和时间                 |
| 图像调试台   | 多图、18 类操作、启停/添加/删除、JSON/Python、单图/全部 PNG                                             | 步骤重排、逐步预览、命名输出、类型校验、队列、取消、逐图失败与重试           |

调试台已有 18 类操作：crop、grayscale、equalize、blur、hsvInRange、morphOpen、morphClose、morphology、filter、affineWarp、resize、reshape、distanceTransform、clahe、gamma、canny、threshold、perspectiveWarp。见 [ops.ts](D:/PlayGround/lml-tool/src/lib/cv-bench/ops.ts:13)。已有 SSIM、ROI、EXIF、CLAHE、多图处理和比较模式应继续增强，不重复立项。

目前核心视觉运算主要为自行实现的 TypeScript `ImageData` 算法。OpenCV 风格参数和 Python 导出，不代表运行时已经接入 OpenCV。已经实际使用的相关第三方项目是：

| 已有项目             | 现有用途                    | 复用方向                                |
| -------------------- | --------------------------- | --------------------------------------- |
| exifr                | EXIF 读取                   | 资产导入时解析一次，集中显示和缓存      |
| recharts             | 直方图及分析图表            | 跨版本/ROI 指标比较与报告               |
| pdfjs-dist / pdf-lib | PDF 渲染与扫描效果 PDF 重组 | PDF 页作为图像输入，图像组作为 PDF 输出 |
| konva / react-konva  | GPT-Image 蒙版编辑          | 通用 ROI、mask 笔刷、测量/检测覆盖层    |
| Zod                  | 仓库已有配置校验依赖        | 算子参数、管线文件和输入尺寸校验        |

依赖证据见 [package.json](D:/PlayGround/lml-tool/package.json)、[EXIF 读取](D:/PlayGround/lml-tool/src/lib/image-exif/parse.ts:3)、[蒙版编辑器](D:/PlayGround/lml-tool/src/components/image-gen/ImageGenMaskEditor.tsx:3)。以下调研项目属于候选，不应被描述为现有依赖。

**2. 专业化首先要解决的可靠性问题。**

旧计划的验收口径允许前端算法与 OpenCV 近似，见 [既有扩展计划](D:/PlayGround/lml-tool/docs/plans/2026-08-08-001-feat-visual-toolbox-expand-plan.md)。本次专业化应提高结果一致性与可复现标准；其中透明通道丢失、区域错位仍应独立修正。

| 优先级 | 已核实问题                                                        | 对使用的影响                                          | 建议                                                        |
| ------ | ----------------------------------------------------------------- | ----------------------------------------------------- | ----------------------------------------------------------- |
| P0     | 页面各自保存 `ImageData`；VisualHubLayout 只共享布局/操作区       | 切换工具需要重新导入，mask/ROI/结果来源无法沿流程保存 | 应用级资产目录 + 工具输入槽 + 统一结果登记                  |
| P0     | 下采样把 Alpha 写为 255                                           | 大透明图预览变成不透明，后续抠图/合成判断失真         | 保留 Alpha；统一预乘/非预乘和透明边界约定                   |
| P0     | 调试台对缩小预览和原图使用同一组像素坐标参数                      | 裁剪/透视/平移等预览与最终结果可能操作不同区域        | 每一步记录输入坐标系与变换；预览计划由完整管线语义生成      |
| P0     | 部分 Python 导出与前端算法语义不同                                | 页面调好的参数在 Python 中产生不同结果                | 同源算子描述；明确 engine/version；等价性测试或清楚标为近似 |
| P0     | 管线导入仅检查 version 与 ops 数组，未知类型/无效参数可以进入执行 | 无效步骤可能静默跳过或产生误导性结果                  | Zod 判别联合 + 范围/尺寸/类型校验 + 步骤级错误              |
| P0/P1  | 延迟预览仍是主线程同步计算；批处理先生成所有结果                  | 大图卡顿、峰值内存增长，取消和进度不可依赖            | Worker/原生任务执行，按图处理并释放，按预算限制并发         |
| P1     | 参数信封只有 toolId/version/params                                | 缺少图像来源、引擎版本、坐标和输出对应关系            | 升级为带输入/输出、引擎、版本、空间、种子的配方             |
| P1     | 元数据仅作为局部分析信息；Canvas 不是原始文件容器                 | 多次处理不能自动保留 ICC/位深/EXIF 语义               | 原始 bytes 独立保管，工作色彩/位深和导出策略明确显示        |

图像共享现状证据：[HSV 页局部 source](D:/PlayGround/lml-tool/src/pages/HsvThresholdPage.tsx:87)、[分析页局部 source](D:/PlayGround/lml-tool/src/pages/AnalyticsLabPage.tsx:448)、[VisualHubLayout](D:/PlayGround/lml-tool/src/components/visual/VisualHubLayout.tsx)、[生成结果 DTO](D:/PlayGround/lml-tool/src/lib/tauri-commands.ts:152)。

可复现的具体例子如下：

- **透明预览**：在内存中执行现有 `downsampleForPreview`，2048×2 图像首像素 Alpha=0，得到 1024×1 预览后 Alpha=255；原图仍为 0。原因是 [preview.ts](D:/PlayGround/lml-tool/src/lib/visual/preview.ts:30) 固定写入 255。
- **裁剪错位**：2048×2 图像左半红通道=10、右半=200，管线裁剪 x=512、width=100；预览首像素为 200，原图执行首像素为 10。代码分别在 [缩小预览执行](D:/PlayGround/lml-tool/src/pages/CvBenchPage.tsx:804) 和 [原图导出执行](D:/PlayGround/lml-tool/src/pages/CvBenchPage.tsx:886)。连续 resize/crop/warp 会改变后续空间，不能只对管线入口乘一次比例。
- **亮度导出**：像素 20、brightness=-50、contrast=1，前端实际得到 0；生成的 Python 使用 `convertScaleAbs`，按其定义会得到 30。见 [前端公式](D:/PlayGround/lml-tool/src/lib/color-lab/enhance.ts:155)、[脚本生成](D:/PlayGround/lml-tool/src/lib/color-lab/opencv-script.ts:46)、[OpenCV 运算定义](https://docs.opencv.org/4.10.0/d2/de8/group__core__array.html)。本次没有安装 Python OpenCV 做全脚本对照。
- **其他脚本差异**：HSV 前端支持 H 跨零范围，但导出只执行一次 inRange；Blob 前端为 4 连通，脚本为 8 连通；调试台仿射脚本遗漏 shearX。见 [HSV 判断](D:/PlayGround/lml-tool/src/lib/hsv-threshold/hsv.ts:54)、[HSV 导出](D:/PlayGround/lml-tool/src/lib/hsv-threshold/opencv-script.ts:15)、[Blob 实现](D:/PlayGround/lml-tool/src/lib/blob-lab/blobs.ts:72)、[Blob 导出](D:/PlayGround/lml-tool/src/lib/blob-lab/opencv-script.ts:17)、[调试台仿射导出](D:/PlayGround/lml-tool/src/lib/cv-bench/opencv-script.ts:89)。
- **导入校验**：实际执行确认未知 op 和缺参数/负宽 crop 均会被 `parsePipelineJson` 接受。见 [ops.ts](D:/PlayGround/lml-tool/src/lib/cv-bench/ops.ts:595)。

性能问题来自 [useDeferredImagePreview](D:/PlayGround/lml-tool/src/hooks/useDeferredImagePreview.ts:52) 的 rAF 内同步计算、[批处理 map](D:/PlayGround/lml-tool/src/lib/cv-bench/batch.ts:24) 和 [全部计算后才开始让步下载](D:/PlayGround/lml-tool/src/pages/CvBenchPage.tsx:911)。一张 6000×4000 的 RGBA8 图像，仅像素缓冲即 96 MB；10 张输入加 10 张结果约 1.92 GB，未计 Canvas、临时缓冲和编码。这是内存容量估算，不是本次实测峰值。

**3. 著名项目应如何借鉴或集成。**

选择顺序由本工具箱的使用流程和维护成本决定。官方项目能力是事实；下面的优先级与接入方式是针对当前仓库的工程建议。没有用 star 数或未经实测的体积/速度做承诺。

| 项目                                                                                                                       | 与当前工具箱最相关的能力/最佳实践                                           | 建议方式                                                                                    | 优先级               |
| -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | -------------------- |
| [OpenCV / OpenCV.js](https://docs.opencv.org/4.x/d0/d84/tutorial_js_usage.html)                                            | 成熟的滤波、阈值、形态学、轮廓/连通域、模板匹配、几何变换；参数与结果定义   | 先建立算法契约和样本基准；再在 Worker 内选择性接入 OpenCV.js，逐个替换需要一致性的算子      | P0 契约，P1 引擎试点 |
| [ImageJ2 / Fiji](https://github.com/imagej/imagej2)                                                                        | ROI 管理、单位标定、测量表、宏和 headless 批处理；同一命令服务 GUI 与自动化 | 借鉴 ROI Manager、结果表与参数化命令模型；保留 Tauri/React 界面                             | P0/P1                |
| [napari](https://napari.org/stable/getting_started/layers.html)                                                            | Image、Labels、Shapes、Points 图层及空间变换；显示与数据分离                | 借鉴资产/图层类型；原图、mask、轮廓与标注分开；不直接捆绑第二套 Qt GUI                      | P0                   |
| [CellProfiler](https://cellprofiler-manual.s3.amazonaws.com/CellProfiler-4.2.8/help/pipelines_building.html)               | 命名的图像/对象输出、顺序模块管线、样例配方、项目保存、批量测量             | 作为 cv-bench 的主要工作流参照：步骤列表 → 单图调试 → 批量处理 → 结果表                     | P0/P1                |
| [ComfyUI](https://github.com/Comfy-Org/ComfyUI)                                                                            | 有类型的节点、保存工作流、队列、局部重算与缓存；外部 API                    | 先借鉴任务引擎与版本记录；后续可选连接用户已有本地实例，回收结果到资产栏                    | P1 实践，P2 连接器   |
| [Squoosh](https://github.com/GoogleChromeLabs/squoosh) / [jSquash](https://github.com/jamsinclair/jSquash)                 | 本地压缩、体积/画质对比、JPEG/WebP/AVIF/PNG 编解码                          | 借鉴 Squoosh 交互；直接集成 jSquash 的所需编解码模块，按格式懒加载                          | P1 导出              |
| [pixelmatch](https://github.com/mapbox/pixelmatch)                                                                         | 逐像素差异、抗锯齿处理、阈值、差异计数和 mask                               | 加入现有差分页，与已有 SSIM、目视比较分别呈现                                               | P1                   |
| [libvips](https://www.libvips.org/) / [sharp](https://sharp.pixelplumbing.com/)                                            | 大图缩放、批量转换、颜色处理、较低内存的处理策略                            | 真正遇到大图/编码瓶颈后评估一个后端；Tauri 可使用 libvips sidecar，sharp 需要 Node 运行环境 | P2/按基准提前        |
| [ExifTool](https://github.com/exiftool/exiftool)                                                                           | 广泛的 EXIF/XMP/IPTC 读取、比较和按策略写出                                 | 常见只读信息继续用已有 exifr；复杂元数据治理再加可选 sidecar                                | P1/P2                |
| [Konva](https://konvajs.org/docs/react/Undo-Redo.html) / [Cropper.js](https://fengyuanchen.github.io/cropperjs/guide.html) | 可编辑图形、变换、撤销；交互选区与比例裁剪                                  | 优先复用已有 Konva；仅在交互能力不足时引入 Cropper，统一输出原图坐标                        | P1                   |
| [CVAT Community](https://github.com/cvat-ai/cvat)                                                                          | 框、多边形、mask、关键点与人工校正，COCO/YOLO 等交换                        | 借鉴轻量 ROI/mask 修订和标准交换；团队协作需求明确后再接 API                                | P2                   |
| [ImageMagick](https://github.com/ImageMagick/ImageMagick)                                                                  | 多格式/多帧、拼图、复杂批转换                                               | 特殊格式、动画或复杂批处理需求出现时作为可选 sidecar                                        | P2                   |
| [rembg](https://github.com/danielgatis/rembg) / [ONNX Runtime](https://onnxruntime.ai/docs/tutorials/web/)                 | 背景移除、分割模型执行、session 复用                                        | 可选模型扩展，产出 mask 与透明图，进入已有形态学/合成/导出管线                              | P2                   |
| [ShareX](https://getsharex.com/actions.html)                                                                               | 采集后继续编辑、复制、保存、调用外部程序的工作流                            | 借鉴“完成这一步后继续处理”和剪贴板入口；外部软件可通过文件交换接入                          | P1 交互，P2 外部桥接 |

ImageJ 的 [批处理实践](https://imagej.github.io/scripting/batch) 与 CellProfiler 的 [模块管线](https://cellprofiler-manual.s3.amazonaws.com/CellProfiler-4.2.8/help/pipelines_building.html) 尤其适合当前定位：交互页面与批处理共用一份参数化处理逻辑；图像分析可以输出对象与数值，不局限于最终 PNG。

集成时会影响工程选择的边界如下：

- OpenCV 4.5+ 为 Apache-2.0；JavaScript 接口的 `cv.Mat` 需要显式释放。应固定构建版本、支持的模块和资源释放规则，逐个验证算法，不假设换引擎就自动等价。[许可](https://opencv.org/license/)、[OpenCV.js 使用说明](https://docs.opencv.org/4.x/d0/d84/tutorial_js_usage.html)
- ImageJ2 核心是 BSD-2-Clause；Fiji 是包含多种组件的发行集合，不能把全部插件按 ImageJ2 核心许可处理。napari 核心为 BSD-3-Clause，但直接集成会带入 Python/Qt 等运行环境。本方案优先借鉴这些项目的数据结构与交互。[ImageJ2](https://github.com/imagej/imagej2)、[Fiji](https://imagej.net/software/fiji/)、[napari](https://github.com/napari/napari)
- Squoosh 与 jSquash 为 Apache-2.0。本次可见的 Squoosh dev 提交记录较旧，jSquash 有后续维护；选择独立编解码库比依赖旧 Squoosh CLI 更合适。jSquash 官方列出 Vite/WASM 与嵌套 Worker 注意事项，必须验证生产构建及安装包。[Squoosh 提交记录](https://github.com/GoogleChromeLabs/squoosh/commits/dev/)、[jSquash](https://github.com/jamsinclair/jSquash)
- sharp 为 Apache-2.0，依赖 Node-API；其 WASM 方案也不是浏览器前端库。libvips 为 LGPL-2.1-or-later。现有 Tauri WebView 不能因为安装了 sharp npm 包就直接运行它。[sharp 安装说明](https://sharp.pixelplumbing.com/install/)、[libvips 仓库](https://github.com/libvips/libvips)
- pixelmatch 为 ISC。它适合逐像素回归比较，不是通用感知质量评分。已有 SSIM 功能可完善定义与样本；常见 `ssim.js` 仓库已归档，不建议把它作为新的核心依赖。[pixelmatch](https://github.com/mapbox/pixelmatch)、[ssim.js 归档状态](https://github.com/obartra/ssim)
- ExifTool 官方说明为 Perl Artistic License 或 GPL 二选一；Windows 分发包含可执行程序及配套资源。写元数据应作用于派生文件；像素已自动旋转后，不能继续回填旧方向信息。[官方仓库](https://github.com/exiftool/exiftool)、[Windows 安装说明](https://exiftool.org/install.html)
- ComfyUI 核心 GPL-3.0，CVAT Community 核心 MIT；custom nodes、模型、serverless 资源需要独立核对。外部 API 连接是维护边界选择，不代表能自动得出分发许可结论。[ComfyUI](https://github.com/Comfy-Org/ComfyUI)、[CVAT](https://github.com/cvat-ai/cvat)
- rembg/ONNX Runtime 代码许可不能代替模型许可。扩展需要固定本地模型、哈希、预后处理和执行后端，避免依赖随版本变化的默认模型或网络后端。ONNX Web 的 GPU 后端有算子覆盖限制，必须测试实际 Windows WebView2；CPU/WASM 作为兼容路径。[rembg](https://github.com/danielgatis/rembg)、[ONNX Web](https://onnxruntime.ai/docs/tutorials/web/)

**4. 图像在多个工具之间流转的最小完整设计。**

用户操作应该是：导入一次 → 在工具内预览调参 → 点击“应用并发送到…” → 选择兼容下游工具与输入槽 → 继续处理。每个结果都可回到原图、比较上一步、另开分支、加入批处理或导出。文件保存是输出动作，不应成为工具之间传递数据的前置动作。

建议采用统一资产目录、不可变版本、工具输入槽、执行任务四部分。它们可以支持现有页面，并不要求第一版就做节点连线编辑器。

```mermaid
flowchart LR
    F[文件 / 剪贴板 / 摄像头 / PDF页 / AI生成] --> A[资产目录与原始文件]
    A --> I[工具输入槽]
    I --> G[几何 / 色彩 / 滤波]
    G --> S[阈值 / HSV / 形态学]
    S --> D[Blob / 轮廓 / 检测 / 测量]
    G --> C[差异 / 统计 / 对比]
    D --> R[图像 / mask / 对象 / 表格]
    S --> R
    C --> R
    R --> A
    R --> E[图像 / 配方 / 报告导出]
    P[配方与任务队列] -. 调用同一算子 .-> G
    P -. 调用同一算子 .-> S
    P -. 调用同一算子 .-> D
```

**共享对象。** 图像像素、mask 和结构化结果需要不同类型，避免把带颜色的叠加预览当成下一步的原始数据。

| 对象          | 必要字段/约束                                                           | 示例                         |
| ------------- | ----------------------------------------------------------------------- | ---------------------------- |
| 图像资产      | id、contentHash、原始 bytes/缓存引用、尺寸、位深、色彩空间、Alpha、来源 | 导入照片、冻结帧、生图结果   |
| 派生版本      | id、父版本/输入端口、runId、输出端口、内容引用                          | 裁剪结果、校色结果           |
| 二值 mask     | 关联图像版本、尺寸、0/1 语义、前景约定、坐标系                          | HSV 前景、差异区域           |
| alpha mask    | 关联版本、连续透明度范围、用途约定                                      | 抠图透明度、编辑区域         |
| label map     | 整数对象 ID、背景 ID、颜色仅为显示映射                                  | Blob 实例区域                |
| ROI/轮廓/标注 | 图像版本、坐标系、几何、类别、可选单位标定                              | 搜索区域、透视四角、测量线   |
| 数值结果表    | 来源 runId/assetId/objectId、字段、单位、度量定义                       | 面积、周长、匹配分数、直方图 |
| 执行记录      | opId/opVersion、engine/version、参数、输入/输出、耗时、状态             | 可复现单步处理               |

原始文件只保存一份；派生版本不覆盖原图。缓存可以回收，但被项目引用的原图与结果不能作为普通缩略图缓存清理。Alpha mask、二值 mask 和整数 labels 不做隐式互转；例如模型编辑接口的透明区域语义，由适配器明确转换。

**工具输入与输出契约。** 单图工具、多图工具和分析工具共用注册表，但端口角色不同：

| 工具/操作      | 输入槽                                   | 主要输出                       | 流转规则                                           |
| -------------- | ---------------------------------------- | ------------------------------ | -------------------------------------------------- |
| 几何/滤波/色彩 | source:image；可选 roi/mask              | image；可选变换后的附件        | 输出正式版本；空间变化同步到附件                   |
| HSV/阈值       | source:image；可选 roi                   | binary-mask；可选 contours     | 原图继续作为叠加底图，无需把原图染色后再输入       |
| 形态学         | mask:binary-mask，或 gray:image          | 相同语义的处理结果             | 已有 mask 直接处理，不再次按默认值阈值化           |
| Blob/轮廓      | mask；可选 source:image                  | labels、regions、metrics       | 表格/标签图可回送分析、测量和筛选                  |
| 模板匹配       | search:image + template:image；可选 roi  | matches、score-map、overlay    | “发送到”明确选择作为搜索图还是模板                 |
| 图像差分       | baseline:image + candidate:image         | diff-map、binary-mask、metrics | 默认明确处理尺寸不一致；对齐/缩放属于可见步骤      |
| 测量           | source:image + regions；可选 calibration | annotations、measurements      | 标定绑定版本；失效时提示重新标定                   |
| 生成编辑       | source/reference:image + 可选 alpha-mask | images、生成参数记录           | 结果入库；按 provider 适配当前文件路径/base64 接口 |

当前 GPT-Image 返回 `b64`，编辑请求使用 `image_paths` 与可选 mask，见 [tauri-commands.ts](D:/PlayGround/lml-tool/src/lib/tauri-commands.ts:134)。建议适配器将生成结果解码入库一次，需要文件路径时物化为受管理的派生文件；不要在每个页面重复传递整段 base64。

**状态与存储。** React 中保留资产 ID、参数、选择和任务状态；像素、编码字节、缩略图由独立缓存管理。可复用仓库已有的 `useSyncExternalStore` 模式，见 [nlp-workspace.ts](D:/PlayGround/lml-tool/src/lib/nlp-workspace.ts)，但图像历史不能照搬文本历史那样反复保存完整内容。

- 路由查询只携带 workspaceId/assetId/inputSlot；不能把像素放进 URL、localStorage 或导航 state 当持久化方案。
- 每个页面记录自己的输入版本和参数草稿；“发送到”绑定接收槽。旧结果可以供比较，但参数已变化时，不得静默把旧结果标成新结果发送。
- 拖动滑块只产生预览任务；点击“应用”或“应用并发送”时登记正式结果。撤销/重做切换版本，不改写原始数据。
- 会话内流转先完成，再做项目文件：manifest、资产哈希/相对引用、配方、结果引用、标定信息。默认项目可自行包含素材；引用外部文件时检测丢失或变更。
- 项目持久化建议位于 `%USERPROFILE%\.lml-tool\visual\`，遵循已有配置根目录；项目数据、可回收预览缓存、模型文件分别管理。本文只设计目录，不创建或清理用户数据。

**坐标与图像质量。** 所有 ROI/控制点采用当前资产版本的像素空间；显示控件另外保存缩放与平移。每步几何变换记录输入→输出映射，mask 使用最近邻重采样，照片按指定插值，连续 alpha 按独立策略处理。非线性变换或无法保持意义的物理标定必须标记失效，不能强行附带旧坐标。

1024 边长预览可以继续用作快速反馈，但核大小、平移、角点、输出尺寸不能盲用原图参数。预览编译器需要逐步跟踪空间变化；阈值、检测和细节判断仍应提供 1:1 原图局部验证。最终流转和导出必须使用对应参数产生的原分辨率结果。

当前前端工作路径以 RGBA8 为主。先明确 sRGB/8-bit 工作限制并保留原始 bytes；需要 16-bit TIFF、广色域、ICC 精确转换等需求时，再选择支持它们的后端。保存原始 ICC 元数据不代表 Canvas 处理自动保留了原始颜色精度。

**后台执行与批处理。** Worker 是实际移出主线程的方案；rAF/debounce 只改变调度时间。传递 ArrayBuffer/ImageBitmap 时要明确所有权，转移后原线程缓冲可能失效。可用独立工作缓冲或缓存句柄，避免转移唯一原图后使其他工具失去输入。[MDN Worker](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Using_web_workers)、[可转移对象](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Transferable_objects)

- 任务状态为 queued/running/succeeded/failed/cancelled；消息携带 jobId 和参数 revision，旧任务结果不能覆盖新任务。
- UI 的取消需要真正中止 Worker/引擎或在步骤间检查，不能只隐藏进度条；计算中的长同步循环未必能即时响应 AbortSignal。
- 批处理按“文件引用 → 解码 → 执行 → 导出 → 释放”运行，限制像素预算和并发；长流程可缓存选定中间结果。
- 单图失败记录具体步骤与原因，允许选择停止或继续；重试失败项，不重做全部成功项。目录输出处理重名、取消与部分文件，采用临时文件完成后提交。
- 配方缓存键包含输入哈希、算子/引擎版本、参数、空间与颜色策略；随机算子记录 seed，模型算子记录模型哈希。不能承诺不同 GPU 后端绝对逐位一致。
- 后续原生引擎通过受控 Tauri 命令或 sidecar 接入；前端使用工具参数，Rust 负责进程、路径和结果登记。Tauri 支持 `bundle.externalBin`，架构后缀、DLL、资源和安装包仍需验证。[Tauri sidecar](https://v2.tauri.app/develop/sidecar/)

**5. 哪些增量功能最有实际价值。**

| 增量能力             | 解决的问题                           | 最小交付                                                                |
| -------------------- | ------------------------------------ | ----------------------------------------------------------------------- |
| 全局资产栏与“发送到” | 重复导入、跨页丢图                   | 原图/派生结果缩略图、来源、兼容目标和输入槽                             |
| ROI/Mask Manager     | 各工具选区不同步、无法修 mask        | 命名、显隐、反选、画笔修订、按对象保存；统一坐标                        |
| 可编辑步骤列表       | 单页调好参数不能复用                 | 添加当前操作到配方、拖动重排、启停、逐步预览、保存/加载                 |
| 对象结果表           | 图像分析结果只能看覆盖图             | 表格与图中对象联动选中；面积/周长/中心/角度/分数；CSV/JSON              |
| 准确比较             | 差异结果难解释、自动缩放可能掩盖问题 | A/B 同步缩放、1:1、尺寸/对齐说明、差异 mask、SSIM 口径                  |
| 统一导出             | 每页导出方式不同，体积与质量不可控   | 格式/尺寸/质量/Alpha 背景/元数据策略、体积预估、命名、批量目录          |
| 参数预设与样例       | 只有算法名，用户不知如何组成任务     | 每条配方附样例图、适用条件、关键参数解释、预期输出                      |
| 可选前景提取         | 背景复杂时手工阈值较难               | 模型输出 alpha 与 cutout；支持手工修 mask、边缘检查；不作为基础安装必需 |

首批建议提供四条能直接演示价值的配方：

1. **目标分割与测量**：导入/冻结帧 → ROI → 光照校正/滤波 → HSV/Otsu → 开闭运算 → Blob 筛选 → 标定测量 → CSV/JSON 与叠加图。
2. **几何归一与匹配**：参考图/待测图 → 透视或仿射矫正 → 搜索 ROI → 模板匹配 → 阈值筛选 → 匹配框、分数和局部图。多目标时增加 NMS。
3. **图像差异定位**：A/B → 明确对齐 → 差异图/SSIM → 差异阈值 → 形态学去噪 → Blob → 缺陷区域与面积表。
4. **批量图像交付**：原图/生图 → 比例裁剪/填充 → 缩放 → 可选锐化/背景合成 → PNG/WebP/JPEG 等导出 → 文件体积及质量对比。抠图模型可作为可选前置步骤。

这些配方分别覆盖分割测量、定位匹配、差异检测和素材输出，复用当前工具即可构成清晰产品价值。

**6. 按依赖关系落地，而不是同时引入全部引擎。**

| 阶段                       | 交付范围                                                                                                              | 验收结果                                                                 |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| A / P0：结果可靠与最小闭环 | 修透明/坐标/导入错误；资产目录；input/output 类型；文件/摄像头 → HSV → 形态学 → Blob；原图与正式结果比较；Worker 基础 | 一次导入完成链路，原图不变，mask 与原图对齐，错误可定位                  |
| B / P0：覆盖当前工具       | 接入几何/滤波/分析/测量/模板/差分/生成与 PDF 页；双图输入槽；统一 ROI、Alpha 和变换策略；结果历史                     | 19 个叶页面支持兼容的共享输入/输出，生成结果可继续处理，切换页面保留草稿 |
| C / P1：可复用工作台       | 共用算子注册表；cv-bench 步骤列表与中间结果；项目持久化；批队列、取消、重试；对象结果表                               | 单图配方可在一批文件上重放，重启能恢复项目，成功项无需重算               |
| D / P1：质量与导出增强     | 算法金标/脚本一致性；OpenCV.js 试点；pixelmatch；按需 jSquash；统一导出与元数据选项                                   | 在固定后端和配置下得到可验证结果，输出格式/透明度/尺寸符合设置           |
| E / P2：扩展               | 依据基准选择 libvips 或其他后端；可选模型抠图、本地 ComfyUI、CVAT 数据交换、外部软件桥接                              | 扩展结果回到同一资产目录；依赖缺失不影响核心流程                         |

P0 的“正式结果”可以先由现有 TS 引擎产生；算法可靠性不足的操作逐个改善。不要同时让单页、调试台、导出脚本各维护一份未校验语义。完整节点编辑器放在分支合流需求得到验证以后；数据模型可提前保留多输入和多输出。

预计涉及的实现位置（尚未创建）为：`src/types/visual.ts` 定义类型，`src/lib/visual/workspace.ts` 管理引用与历史，`src/lib/visual/operations.ts` 统一算子，`src/lib/visual/worker-client.ts` 与 worker 管理执行，`src/components/visual/` 增加资产栏/输入槽/输出操作栏，`src-tauri/src/commands/visual.rs` 按需要承接持久化和原生处理。已有 [image-io.ts](D:/PlayGround/lml-tool/src/lib/visual/image-io.ts)、[export-schema.ts](D:/PlayGround/lml-tool/src/lib/visual/export-schema.ts) 和 [cv-bench](D:/PlayGround/lml-tool/src/lib/cv-bench/ops.ts) 应逐步适配。

**7. 验收应覆盖真实工作流和数据语义。**

| 场景            | 必须验证的行为                                                                                   |
| --------------- | ------------------------------------------------------------------------------------------------ |
| 透明大图        | 超过预览边长后 Alpha 保留；透明背景不被烘焙成黑/白；流转与导出一致                               |
| 几何链          | 非方图连续 crop/resize/warp 后 ROI、mask、测量对象空间正确；原图局部可验证                       |
| 掩码链          | HSV 跨零取红 → morphology → Blob，前景方向、连通性、对象 ID 和面积口径明确                       |
| 双图链          | 明确 baseline/candidate 和 search/template；不兼容尺寸要求显式选择处理方式                       |
| 参数与错误      | 未知 op、负尺寸、缺参数、非法核、reshape 像素数不符均可定位，无静默成功                          |
| 切换与历史      | 页面切换不丢输入；新参数不会发送旧结果；撤销/分支保留原图与来源                                  |
| 批量任务        | 样本集包含透明/高分辨率/重名/损坏文件；个别失败可重试；取消后无伪成功结果                        |
| 项目恢复        | 重启后恢复资产与配方；缺失/改变的外部输入被检测；缓存清理不删除项目原图                          |
| 后端/导出一致性 | 固定引擎、版本和参数；HSV 环绕、负亮度、仿射剪切/旋转、4/8 连通、边界和 Alpha 有金标样本         |
| 性能            | 记录目标 Windows/WebView2/CPU/内存和图像尺寸；测预览延迟、取消延迟、峰值内存及批吞吐，再确定 SLA |

本次实际执行现有测试，结果为 **12 个测试文件、60 项测试全部通过**，Vitest 汇总耗时 16.72 秒。覆盖预览、比较、导出信封、视觉 Hub、基础算子、批处理、缩放/重排、差分、EXIF、分析和像素剖面。该结果不能替代跨工具、透明通道、原图坐标、安装包或 OpenCV 完整一致性验收。

本次另做了透明预览、裁剪坐标、亮度前端输出和管线输入校验的内存执行验证，未写入产品文件。建议将这些例子作为后续修复的回归用例，并以四条完整配方作为专业化改造的主要验收入口。
