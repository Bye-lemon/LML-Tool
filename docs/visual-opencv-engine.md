# 图像调试台 OpenCV 引擎

更新：2026-09-05。

图像调试台（cv-bench）的 18 类管线算子统一调用 OpenCV 官方算法，经固定版本 `@techstark/opencv-js@5.0.0-release.1` 的 WASM 构建执行。这里的原生算法指 OpenCV 的实际实现；运行环境仍是浏览器 Worker 中的 WebAssembly，尚未增加 Windows C++/Rust OpenCV 后端。

## 迁移范围

| 类别 | 管线类型 | 实现 |
| --- | --- | --- |
| 几何与布局 | crop、resize、reshape、affineWarp、perspectiveWarp | Mat ROI/copyTo、resize、copyMakeBorder、warpAffine、getPerspectiveTransform、warpPerspective；reinterpret 使用官方 matFromArray 重排相同像素序列 |
| 灰度与色调 | grayscale、equalize、clahe、gamma | cvtColor、Lab L 通道 equalizeHist/CLAHE、LUT |
| 滤波与边缘 | blur、filter、canny | blur、GaussianBlur、medianBlur、bilateralFilter、addWeighted/absdiff/compare、Canny |
| 分割与距离 | hsvInRange、threshold、distanceTransform | RGB→HSV/inRange/bitwise_or、threshold/adaptiveThreshold、distanceTransform/normalize |
| 形态学 | morphOpen、morphClose、morphology | getStructuringElement/morphologyEx |

`filter` 包含均值、高斯、中值、双边、反锐化；`morphology` 包含腐蚀、膨胀、开闭、梯度、顶帽、黑帽。表中 18 类覆盖严格管线 schema 的所有类型，dispatch 使用 TypeScript 穷尽检查，没有 JavaScript 算法回退。

已经使用统一处理管线的页面同步采用新引擎。阈值与轮廓页的阈值和形态学阶段也改为 Worker 管线；轮廓分析本身仍是既有独立模块。Blob、Hough、模板匹配、图像差分、统计分析及颜色实验室中未接入该管线的独立算法没有在本次全部迁移。

## 执行与资源管理

- Worker 收到输入后只调用一次 `matFromImageData`；步骤间持有 RGBA Mat，完成后输出独立的 ImageData，再生成显示缩略图。
- 每步独立持有临时 Mat、MatVector 和 CLAHE。结果所有权转交管线，及时释放上一步和临时资源。异常、取消与结果输出后均释放存活资源。
- 本构建的 `Mat.clone()` 是 Embind 句柄复制，可能共享像素；需要深复制时使用 `copyTo(new Mat())`。类型声明中存在但运行时缺失的 `extractChannel`、`insertChannel`、`Mat.reshape` 不作为可用接口，分别采用 split/merge 和官方数据工厂。
- 输入、输出尺寸和 recipe 继续使用严格校验；执行错误包含失败步骤。预览和正式输出保持原始坐标语义。旧 `version: 1` JSON 可以导入，未知算子仍拒绝执行。
- `runOp`、`runPipeline` 和兼容快捷函数现返回 Promise，产品页面使用 Worker 异步处理。批处理逐图执行和保存，取消会终止当前 Worker。
- 引擎仍从应用内本地资源懒加载，不请求 CDN。当前每个任务使用独立 Worker；首次初始化和反复创建 Worker 的成本尚未优化为常驻 Worker 池。

## 输出语义

1. 灰度转换采用 OpenCV 的 RGB→GRAY 定义。均衡和 CLAHE 在 Lab 的 L 通道处理后恢复颜色；它们替代早期近似的 RGB 亮度缩放。
2. Gamma 使用 `1/gamma` 幂，构造 256 项四舍五入的 LUT。颜色、滤波和灰度算子保留输入 Alpha；阈值、HSV、形态学、Canny 和距离图输出不透明灰度 RGBA。
3. 均值、高斯、双边滤波显式使用 `BORDER_REPLICATE`；中值使用 OpenCV 内置的同类边界规则。高斯 sigma=0，由 OpenCV 按核大小决定。反锐化用 addWeighted 饱和舍入，以每通道绝对差控制阈值。
4. Canny 使用真实 OpenCV 非极大值抑制和双阈值连接，aperture=3，保留 L1/L2 梯度选项；输出可与早期手写版本不同。
5. 距离变换以灰度零值为背景、任意非零值为前景，使用 `DIST_L2 + DIST_MASK_PRECISE`，再规范化至 0–255。需要二值阈值时应显式添加 threshold 步骤，不隐式执行 Otsu。该输出是显示用归一化距离图，不是保留实际像素距离的浮点测量数据。
6. 形态学显式零填充边界，旧 morphOpen/morphClose 参数继续映射到官方实现。HSV 允许跨红色的 H 环绕。
7. 缩放使用 OpenCV `INTER_NEAREST` 或 `INTER_LINEAR`。最近邻遵循 OpenCV floor 映射，可能与旧半像素中心取样不同。仿射和透视的恒等变换正确保留最后一行与最后一列。
8. 二值资源页面继续派生最近邻和不透明黑色边界；图像共享仍通过 Ctrl+Shift+Space 模态框。普通图像的透明边界、布局填色和中心裁切参数继续支持。

Python 管线导出同步上述算法、边界和 Alpha 规则。不同 OpenCV 版本、编译选项和硬件之间仍不能承诺逐字节相同；旧近似结果也不应作为新后端的数值基准。

## 本轮验证

相关 19 个测试文件合计 155 项通过，包括真实 WASM 数值金标、Mat 数据隔离/释放、管线单次导入像素、失败步骤、取消、旧结果屏蔽、批处理、快捷键模态及完整分辨率跨页流转。全仓 `npm run typecheck` 通过，修改范围 ESLint 零警告与 Prettier 检查通过。

生产构建通过。`tests/smoke/visual-opencv.mjs` 对实际产出的 Worker 逐一执行全部 18 类操作，检查 OpenCV 后端、逐像素 Alpha、尺寸、原分辨率结果、独立缩略预览和多步掩码几何管线。本地 WASM 懒加载在禁用网络访问的测试条件下成功。

最终生产页面实际载入 2048×256 测试图，运行五步距离变换预设后，通过 Ctrl+Shift+Space 把管线结果发送至 Canny 工作台。目标成功接收原始尺寸输入，生成可继续共享的二值边缘资源。

Python 导出验证包含实际 AST 解析 38 份脚本、NumPy LUT 舍入和布局规则，以及原有导出回归。当前环境未安装 Python cv2，尚未做 Python 与 WASM 的全算子逐像素差分。

## 本机硬件与可行加速路径

2026-09-05 只读检测结果：Intel Core Ultra 5 125H，Intel Arc Graphics，Intel AI Boost NPU 状态正常，约 32 GB 内存。通过系统 OpenCL.dll 实际枚举到 Arc GPU，OpenCL 3.0 NEO，驱动 32.0.101.6790。这证明系统可见设备和 OpenCL 驱动，不等于已经测得图像管线加速。

当前 WASM 构建未提供 UMat、ocl、cuda 接口；构建报告为 USE_PTHREADS=0、Parallel framework none。替换为 OpenCV 算法本身不会启用 GPU/NPU。

| 路径 | 适用工作 | 接入和验证 |
| --- | --- | --- |
| CPU/WASM | 当前全部 18 类管线算子 | 已接入；下一步可测常驻 Worker、SIMD/线程定制构建，但需保持取消与部署兼容 |
| Intel Arc + 原生 OpenCV/OpenCL | 部分传统 CV 滤波、几何等长管线 | 增加 Tauri 原生桥或本地 sidecar，使用 UMat，保持中间数据在设备；逐算子检查 OpenCL 覆盖与 CPU 回退，实测传输成本 |
| Intel AI Boost + OpenVINO | 分割、抠图、去噪、超分等神经网络模型 | 额外引入模型和推理运行时，校验模型支持、编译/缓存、驱动和实际 NPU 执行；不能直接把任意 threshold/Canny 算子调度到 NPU |
| WebGPU / WebNN | 浏览器内模型推理或另外实现的 GPU 运算 | 与 OpenCV.js 是不同后端；依赖 WebView2 能力、运行时和模型算子覆盖，不能当作本次已经获得的加速 |

原生 GPU 路径应先比较典型 1080p/4K 图像和实际多步管线的端到端耗时，包括预热、CPU↔GPU 传输和导出。小图、单算子可能因这些成本得不到收益。NPU 的收益应按具体模型分别测量。

依据：[OpenCV OpenCL T-API 与回退规则](https://github.com/opencv/opencv/wiki/OpenCL-optimizations)、[OpenCV.js 构建选项](https://docs.opencv.org/4.13.0/d4/da1/tutorial_js_setup.html)、[OpenVINO NPU 支持](https://docs.openvino.ai/2025/openvino-workflow/running-inference/inference-devices-and-modes/npu-device.html)、[ONNX Runtime OpenVINO EP](https://onnxruntime.ai/docs/execution-providers/OpenVINO-ExecutionProvider.html)、[Windows ML 执行提供程序](https://learn.microsoft.com/en-us/windows/ai/new-windows-ml/supported-execution-providers)。
