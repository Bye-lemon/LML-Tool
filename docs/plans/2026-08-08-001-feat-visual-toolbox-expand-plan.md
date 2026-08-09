---
title: "feat: 视觉工具箱扩展（P0–P2 + 横切能力）"
date: 2026-08-08
artifact_contract: ce-unified-plan/v1
artifact_readiness: implementation-ready
product_contract_source: ce-plan-bootstrap
execution: code
---

# feat: 视觉工具箱扩展（P0–P2 + 横切能力）

## Goal Capsule

在现有「OpenCV 风格前端 ImageData 实验室」上，补齐形态学/几何/取色/测量/滤波/Blob/Hough/摄像头等调试页，并落地 EXIF 查看、统一参数 JSON + OpenCV 片段导出、cv-bench 批处理、前后对比滑杆/叠加模式。保持纯前端（可选 `getUserMedia`），不引入本地深度学习栈。

**Authority：** 本对话已确认范围；实现对齐现有视觉页模式（`PageShell` + `ToolPageHead` + `VisualImageDropzone` + `VisualCanvasPreview`）。

**Stop when：** 下列 R 全部落地、新 lib 有 vitest、`npm test` / `typecheck` / `lint:ci` 通过；look-scanned 不强制接入统一导出/compare。

## Product Contract

### Requirements

| ID | Requirement |
|----|-------------|
| R1 | **形态学实验室**：erode/dilate/open/close/gradient/tophat/blackhat；核形状/大小/迭代；掩码预览与参数导出 |
| R2 | **仿射变换**：旋转、缩放、平移、翻转、可选 shear；交互预览；导出 2×3 矩阵与参数 JSON |
| R3 | **取色 → HSV**：在 HSV 页（或等价入口）点击取色，生成/扩展 `inRange` 范围并写入现有 JSON |
| R4 | **像素放大镜/剖面**：悬停读 RGB/HSV；可沿线灰度剖面；可挂直方图页或独立页 |
| R5 | **Hough 直线/圆**：参数可调；叠加检测结果；导出参数/结果 JSON |
| R6 | **测量标注**：两点测距、角度、矩形 ROI；可选像素比例标定；导出标注 JSON |
| R7 | **滤波实验室**：box/Gaussian/median/bilateral/unsharp 等对比预览；参数 JSON |
| R8 | **连通域/Blob**：阈值后按面积/圆度等过滤；表格列出 blob；导出 JSON |
| R9 | **摄像头实况**：`getUserMedia` 实时帧喂给 HSV/Canny 或独立预览页；权限失败有清晰文案 |
| R10 | **EXIF/元数据**：分辨率、色彩空间/类型等；优先附在直方图页；解码路径保留或旁路 raw bytes |
| R11 | **统一导出**：共享 `{ toolId, version, params }` 信封；各调试页可导出参数 JSON + 可选 OpenCV/JS 片段 |
| R12 | **cv-bench 批处理**：对已加载多图跑同一管线，批量导出结果图（逐张或 zip）；保留单图路径 |
| R13 | **对比预览**：可复用组件支持 side-by-side / wipe-slider / overlay；至少接入 HSV、Canny、阈值轮廓、色彩增强、cv-bench |

### Actors / Flows

- **A1** 调参用户：丢图 → 调滑条 → 即时预览 → 导出 JSON/PNG/代码片段
- **F1** 单工具调试闭环（现有模式）
- **F2** 取色写入 HSV 范围后继续调参
- **F3** cv-bench：多图 → 固定管线 → 批量导出
- **F4** 摄像头：授权 → 实时预览 → 冻结一帧进下游工具（若实现）

### Product scope

**In：** 上表 R1–R13；纯 TS/`ImageData`；新工具注册进 `TOOLS` + 侧栏「视觉工具箱」；功能开关沿用现有机制。

**Out：** YOLO/SAM/超分/本地 OCR 大模型；BERTopic 类科研流水线；强制改 look-scanned 架构；Rust OpenCV 绑定。

### Acceptance Examples

- **AE1** 形态学页对二值图 open 去噪后可导出 PNG 与参数 JSON。
- **AE2** 仿射页旋转 15°+缩放后导出矩阵，JSON 可再导入还原。
- **AE3** HSV 页取色后 range 更新，掩码随之变化。
- **AE4** 直方图页显示 JPEG EXIF（有则展示，无则说明缺失）。
- **AE5** cv-bench 3 张图一点「导出全部」得到 3 张结果（或 zip）。
- **AE6** wipe-slider 在 HSV/Canny 等页可拖动对比原图与结果。

## Planning Contract

### Key Technical Decisions

| KTD | Decision | Rationale |
|-----|----------|-----------|
| KTD-1 | 新算法继续纯前端 `ImageData`，与 `src/lib/visual/image-io.ts` 对齐 | 与现有视觉组一致，避免原生依赖 |
| KTD-2 | 共享导出信封 `src/lib/visual/export-schema.ts`；OpenCV 片段生成器同目录 | 结束各页 ad-hoc JSON；cv-bench 的 `version:1` pipeline 作特例嵌套 |
| KTD-3 | 新组件 `VisualComparePreview`：`side-by-side \| wipe \| overlay` | 无现成滑杆；色板页仅有静态 before/after |
| KTD-4 | EXIF 用轻量依赖（如 `exifr`）在 **decode 前**读 raw bytes；直方图页嵌入面板 | 现 decode 丢 EXIF；独立页过重 |
| KTD-5 | 取色增强挂在 `hsv-threshold` 页，不单开 ToolId | 直接服务 R3 与现有 JSON |
| KTD-6 | 像素剖面可增强 `image-hist`；测量/Hough/滤波/形态学/仿射/Blob/摄像头各自 ToolId | 侧栏可发现；直方图保持「检查」心智 |
| KTD-7 | 新算子稳定后回灌 `cv-bench` whitelist（形态学扩展、滤波） | 调试台成为批处理入口 |
| KTD-8 | 并行实现按**文件所有权**扇出：各 agent 只写自己的 `src/lib/<tool>/`、`src/pages/<Page>.tsx`、`tests/<tool>.test.ts`；共享注册文件由协调提交统一接线 | 避免 `tools-constants`/`routes`/`main.tsx` 冲突 |
| KTD-9 | 摄像头隔离为独立页；失败降级文案，不阻断其他工具 | 权限/环境差异大 |

### Technical Design

```mermaid
flowchart TB
  subgraph wave0 [Wave 0 Foundations]
    EXP[export-schema + snippet helpers]
    CMP[VisualComparePreview]
  end
  subgraph wave1 [Wave 1 P0 tools]
    MOR[morphology]
    AFF[affine]
    EYE[HSV eyedropper]
  end
  subgraph wave2 [Wave 2 Cross-cut]
    EXIF[EXIF on image-hist]
    BAT[cv-bench batch]
    ADOPT[compare + export adopt]
  end
  subgraph wave3 [Wave 3 P1/P2]
    FIL[filter-lab]
    PIX[pixel profiler]
    MEA[measure]
    BLO[blob-lab]
    HOU[hough]
    CAM[webcam]
  end
  wave0 --> wave1
  wave0 --> wave2
  wave1 --> wave3
  MOR --> BAT
  FIL --> BAT
```

**Clone pattern（每个新工具）：**

1. `src/lib/<id>/{params.ts, <algo>.ts, index.ts}`
2. `src/pages/<Name>Page.tsx` — PageShell + ToolPageHead + Card + Dropzone + Canvas
3. `tests/<id>.test.ts` — synthetic `ImageData`
4. 注册（协调提交）：`tools-constants` → `nav-groups` → `routes` → `main.tsx` → `icons` + AppSidebar + HomePage

**参考实现：** `src/pages/HsvThresholdPage.tsx`、`src/pages/EdgeCannyPage.tsx`、`src/pages/PerspectiveWarpPage.tsx`、`src/lib/cv-bench/ops.ts`、`src/lib/visual/image-io.ts`。

### Assumptions

- 目标环境为 Windows 桌面 WebView2；`getUserMedia` 可用但非保证。
- 不要求像素级复刻 OpenCV，行为「足够像」用于调参即可。
- 大批量 zip 可先用前端打包（已有依赖则复用；否则逐张下载可接受为 MVP）。

### Sequencing

1. **Wave 0** — export schema + VisualComparePreview（无路由冲突）
2. **Wave 1** — morphology / affine / HSV eyedropper（P0）
3. **Wave 2** — EXIF、cv-bench batch、既有页接入 compare+export
4. **Wave 3** — filter / pixel profiler / measure / blob / Hough / webcam
5. **Wave 4** — 统一注册接线、cv-bench 新 op、全量测试与 lint

## Implementation Units

### U0. 共享导出信封与 OpenCV 片段

- **Goal：** R11 基础
- **Files：** `src/lib/visual/export-schema.ts`, `src/lib/visual/opencv-snippets.ts`, `tests/visual-export-schema.test.ts`
- **Approach：** `VisualExportEnvelope = { toolId, version, params }`；`downloadJson`/`writeJson` 封装复用 `pickSavePath`；snippet 按 toolId 生成可读 Python `cv2` 片段（HSV/Canny/morph/affine 优先）
- **Tests：** round-trip parse；未知 tool 不抛；snippet 含关键 API 名
- **Depends：** none

### U1. VisualComparePreview

- **Goal：** R13 基础
- **Files：** `src/components/visual/VisualComparePreview.tsx`, `tests/visual-compare-preview.test.ts`（逻辑可抽纯函数测 wipe 合成）
- **Approach：** modes: `side-by-side` | `wipe` | `overlay`；wipe 用 canvas 或 clip-path；overlay 复用 `overlayMaskOnImage` 语义（结果可非掩码时 alpha 混合）
- **Tests：** wipe 分界左右像素来源正确（纯函数级）
- **Depends：** none

### U2. 形态学实验室（P0）

- **Goal：** R1
- **Files：** `src/lib/morphology/*`, `src/pages/MorphologyPage.tsx`, `tests/morphology.test.ts`
- **Registration ids：** `morphology` → `/morphology`
- **Depends：** U0（导出）；可先本地 JSON 后接信封

### U3. 仿射变换（P0）

- **Goal：** R2
- **Files：** `src/lib/affine-warp/*`, `src/pages/AffineWarpPage.tsx`, `tests/affine-warp.test.ts`
- **Reuse：** perspective-warp 矩阵/交互经验
- **Depends：** U0

### U4. HSV 取色（P0）

- **Goal：** R3
- **Files：** `src/pages/HsvThresholdPage.tsx`（主改）, 必要时 `src/lib/hsv-threshold/*` 小助手
- **Approach：** 预览 canvas 点击 → `rgbToHsvOpenCvInt` → 扩展 range（含容差滑条）→ 可选「应用到预设」
- **Depends：** none（可与 U0 并行）

### U5. EXIF 面板（直方图）

- **Goal：** R10
- **Files：** `src/lib/image-exif/*` 或 `src/lib/image-hist/exif.ts`, `src/pages/ImageHistPage.tsx`, `tests/image-exif.test.ts`, `package.json`（`exifr`）
- **Approach：** drop/load 保留 `Uint8Array`；并行 decode 预览 + parse EXIF；展示宽高、类型、Orientation、色彩相关字段
- **Depends：** none

### U6. 统一导出接入既有页

- **Goal：** R11 铺开
- **Files：** `HsvThresholdPage`, `EdgeCannyPage`, `ThresholdContourPage`, `ColorLabPage`, `PerspectiveWarpPage`, `TemplateMatchPage`, `ImageDiffPage`（导入/导出按钮对齐信封）；可选 look-scanned 不做
- **Depends：** U0

### U7. 对比模式接入既有页

- **Goal：** R13 铺开
- **Files：** 同上优先 HSV/Canny/Threshold/ColorLab/CvBench；替换或增强现有 overlay toggle
- **Depends：** U1

### U8. cv-bench 批处理

- **Goal：** R12
- **Files：** `src/pages/CvBenchPage.tsx`, 必要时 `src/lib/cv-bench/*`, `tests/cv-bench-batch.test.ts`
- **Approach：** 「对全部图片运行并导出」；逐张 PNG；若易加则 zip
- **Depends：** U0 保存助手（弱依赖）

### U9. 滤波实验室（P1）

- **Goal：** R7
- **Files：** `src/lib/filter-lab/*`, `src/pages/FilterLabPage.tsx`, `tests/filter-lab.test.ts`
- **Depends：** U0, U1（对比预览）

### U10. 像素放大镜/剖面（P1）

- **Goal：** R4
- **Files：** 增强 `ImageHistPage` + `src/lib/image-hist/profiler.ts` **或** 独立 `pixel-profiler` ToolId
- **Decision default：** 增强直方图页，避免侧栏过载；若 UI 过挤再拆页
- **Depends：** U5 可同页协作

### U11. 测量标注（P1）

- **Goal：** R6
- **Files：** `src/lib/measure-annotate/*`, `src/pages/MeasureAnnotatePage.tsx`, `tests/measure-annotate.test.ts`
- **Depends：** U0

### U12. Blob 实验室（P1）

- **Goal：** R8
- **Files：** `src/lib/blob-lab/*`, `src/pages/BlobLabPage.tsx`, `tests/blob-lab.test.ts`
- **Reuse：** `threshold-contour` 连通域逻辑
- **Depends：** U0

### U13. Hough（P2）

- **Goal：** R5
- **Files：** `src/lib/hough-detect/*`, `src/pages/HoughDetectPage.tsx`, `tests/hough-detect.test.ts`
- **Depends：** U0；边缘可内置简易 Sobel/Canny 或复用 edge-canny

### U14. 摄像头实况（P2）

- **Goal：** R9
- **Files：** `src/lib/webcam-capture/*`, `src/pages/WebcamCapturePage.tsx`, `tests/webcam-capture.test.ts`（mock / 纯工具函数）
- **Depends：** none 强依赖；可「冻结帧」下载或跳转提示

### U15. 注册接线与 cv-bench op 回灌

- **Goal：** 可发现性 + R12 增强
- **Files：** `src/lib/tools-constants.ts`, `src/lib/nav-groups.ts`, `src/lib/routes.ts`, `src/main.tsx`, `src/lib/icons.ts`, `src/components/layout/AppSidebar.tsx`, `src/pages/HomePage.tsx`, `src/lib/cv-bench/ops.ts`
- **Approach：** 单次协调提交写入全部新 ToolId；形态学扩展 op、滤波 op 进 whitelist
- **Depends：** U2–U14 页面文件存在

## Verification Contract

```powershell
npm test
npm run typecheck
npm run lint:ci
npm run format:check
```

新/改 lib 必须有 vitest；页面以手工/类型检查为主（与现仓一致）。

## Definition of Done

- [ ] R1–R13 均有对应用户入口或明确挂靠页
- [ ] 新工具完成注册并可在功能开关中关闭
- [ ] 共享导出信封被 ≥5 个视觉页使用；OpenCV 片段至少覆盖 HSV/Canny/morph/affine
- [ ] VisualComparePreview 接入 ≥4 个页面
- [ ] cv-bench 支持多图批量导出
- [ ] EXIF 在直方图页可见（有数据时）
- [ ] `npm test` / `typecheck` / `lint:ci` 绿
- [ ] 计划路径保持本文件；实现不扩 scope 到深度学习

## Parallel Fan-out Map（执行用）

| Agent | Owns (exclusive paths) | Units |
|-------|------------------------|-------|
| F0a | `src/lib/visual/export-schema.ts`, `opencv-snippets.ts`, related tests | U0 |
| F0b | `src/components/visual/VisualComparePreview.tsx`, compare helpers/tests | U1 |
| P0a | `src/lib/morphology/**`, `MorphologyPage.tsx`, `tests/morphology.test.ts` | U2 |
| P0b | `src/lib/affine-warp/**`, `AffineWarpPage.tsx`, `tests/affine-warp.test.ts` | U3 |
| P0c | `HsvThresholdPage.tsx` eyedropper + hsv-threshold helpers | U4 |
| X1 | `src/lib/image-exif/**` or hist exif, `ImageHistPage` EXIF panel, dep | U5 |
| X2 | CvBenchPage batch export | U8 |
| X3 | Adopt export envelope on existing pages（可与 X4 分文件） | U6 |
| X4 | Adopt VisualComparePreview on existing pages | U7 |
| P1a | filter-lab | U9 |
| P1b | image-hist profiler（协调 X1 同页分区） | U10 |
| P1c | measure-annotate | U11 |
| P1d | blob-lab | U12 |
| P2a | hough-detect | U13 |
| P2b | webcam-capture | U14 |
| Wire | 全部共享注册文件 + cv-bench ops | U15 |

**Conflict rule：** 除 Wire/X3/X4/P0c/X1 外，禁止改 `tools-constants.ts` / `nav-groups.ts` / `routes.ts` / `main.tsx` / icons / sidebar / HomePage。

## Appendix — Current baseline

已有视觉工具：look-scanned, hsv-threshold, image-hist, threshold-contour, edge-canny, perspective-warp, color-lab, template-match, image-diff, cv-bench。  
无 EXIF、无 wipe slider、无批处理导出、JSON 形状不一致。  
分支基线：`cursor/look-scanned-visual-tool-bde0`。
