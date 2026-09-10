# 前端清理 Dry run（2026-09-09）

此清单仅列出拟删除范围，尚未删除文件或撤销旧地址。依据 TypeScript 导入图（含 lazy import、Worker URL）和全仓引用搜索核对。

## 文件删除

| 文件 | 依据 | 影响 |
| --- | --- | --- |
| src/components/home/ToolCarousel.tsx | 生产不可达、无调用者 | 删除旧首页轮播实现 |
| src/components/image-gen/ImageGenTaskStatus.tsx | 生产不可达、无调用者 | 删除已被队列 UI 替代的单任务状态组件 |
| src/hooks/useImageGenTask.ts | 生产不可达、无调用者 | 删除旧单任务订阅 Hook |
| src/lib/image-gen-task.ts | 仅旧 Hook、旧状态组件、专用测试引用 | 删除旧单任务 store；当前 image-gen-queue 保留 |
| tests/image-gen-task.test.ts | 仅覆盖旧单任务 store | 删除旧实现的测试，队列测试保留 |
| src/hooks/useDocumentTitle.ts | 生产不可达，仅专用测试引用 | 删除已由 RouteAccessibility 接管的标题 Hook |
| tests/useDocumentTitle.test.tsx | 仅覆盖旧标题 Hook | 删除旧实现的测试 |
| src/components/ui/navigation-menu.tsx | 生产不可达、无调用者 | 删除未使用的组件副本 |

不删除用户数据、配置、缓存或 Git 历史。均为 Git 已跟踪源码/测试，可从版本记录恢复。

## 旧地址撤销

从 src/main.tsx 删除以下兼容重定向，并同步移除 src/lib/routes.ts 的废弃别名/标题映射/工具 ID 映射；项目内真实调用改为当前地址。

- NLP：/nlp/chunks、/nlp/corpus、/nlp/chat-template、/nlp/cleaning。
- 旧工具链独立页面：/toolchains/node、/toolchains/python、/toolchains/bun、/toolchains/git、/toolchains/rust、/toolchains/go。
- 旧视觉平铺页面：/hsv-threshold、/image-hist、/threshold-contour、/edge-canny、/hough-detect、/perspective-warp、/affine-warp、/resize、/reshape、/blob-lab、/measure-annotate。

影响：外部收藏或手写上述旧 hash 地址将不再到达原工具，而按现有未知路径规则回到首页。当前侧栏和当前地址继续可用。旧版本配置中可能保存的旧工具 ID 不再通过前端映射恢复到对应工具；不修改配置文件本身。

执行状态：用户已明确确认清单中的清理；上述 8 个文件及 21 个旧路由已清理。
