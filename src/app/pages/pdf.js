import { invoke } from "@tauri-apps/api/core";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import * as pdfjsLib from "pdfjs-dist";
import pdfjsWorker from "pdfjs-dist/build/pdf.worker.mjs?url";
import { escapeHtml, isTauriRuntime, renderToolPageHead } from "../meta.js";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorker;

export function base64ToUint8Array(base64) {
  const bin = atob(base64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return arr;
}

export async function renderPdfViewer(container, modals = {}) {
  const { showAlert } = modals;
  container.innerHTML = `
    ${renderToolPageHead({
      kicker: "PDF",
      title: "PDF 注释查看器",
      lead: "拖拽或点击选择 PDF 文件，查看其中的注释与批注详情。",
    })}
    <div id="pdf-dropzone" class="pdf-dropzone" tabindex="0" role="button" aria-label="拖拽或点击选择 PDF">
      <div class="pdf-dropzone-inner">
        <strong>拖拽或点击选择 PDF</strong>
        <span>支持拖拽文件到此处，或点击本区域打开文件选择</span>
      </div>
    </div>
    <div id="pdf-viewer-wrap" class="pdf-viewer-wrap" hidden>
      <div class="pdf-viewer-main">
        <div class="pdf-viewer-canvas-area">
          <div class="pdf-viewer-toolbar">
            <button type="button" class="btn" id="pdf-close-file" title="关闭当前 PDF" hidden>关闭文件</button>
            <button type="button" class="btn btn-link" id="pdf-prev-page">上一页</button>
            <span id="pdf-page-info" class="pdf-page-info">1 / 1</span>
            <button type="button" class="btn btn-link" id="pdf-next-page">下一页</button>
            <span class="pdf-zoom-wrap">
              <button type="button" class="btn btn-link" id="pdf-zoom-out">−</button>
              <span id="pdf-zoom-value">100%</span>
              <button type="button" class="btn btn-link" id="pdf-zoom-in">+</button>
            </span>
          </div>
          <div class="pdf-viewer-canvas-wrap">
            <canvas id="pdf-canvas"></canvas>
            <div id="pdf-annotation-overlay" class="pdf-annotation-overlay"></div>
          </div>
        </div>
        <aside class="pdf-viewer-sidebar">
          <h3 class="pdf-sidebar-title">注释列表</h3>
          <div id="pdf-annotation-list" class="pdf-annotation-list"></div>
          <div id="pdf-annotation-detail" class="pdf-annotation-detail">
            <p class="empty">选中注释可查看详情</p>
          </div>
        </aside>
      </div>
    </div>
  `;

  const wrap = container.querySelector("#pdf-viewer-wrap");
  const closeBtn = container.querySelector("#pdf-close-file");
  const canvas = container.querySelector("#pdf-canvas");
  const overlay = container.querySelector("#pdf-annotation-overlay");
  const dropzone = container.querySelector("#pdf-dropzone");
  const pageInfo = container.querySelector("#pdf-page-info");
  const zoomValue = container.querySelector("#pdf-zoom-value");
  const listEl = container.querySelector("#pdf-annotation-list");
  const detailEl = container.querySelector("#pdf-annotation-detail");

  let pdfDoc = null;
  let totalPages = 0;
  let currentPage = 1;
  let scale = 1.2;
  let allAnnotations = [];
  let currentAnnotationIndex = -1;

  async function openPdfFile() {
    try {
      if (!isTauriRuntime()) {
        showAlert?.("无法打开系统文件对话框", "当前不在桌面端运行环境（Tauri）。请使用拖拽加载，或用 `npm run tauri dev` 启动桌面端。");
        return;
      }
      let file = null;
      try {
        file = await openDialog({
          multiple: false,
          directory: false,
          filters: [{ name: "PDF", extensions: ["pdf"] }],
        });
      } catch (_) {
        file = null;
      }
      if (!file) file = await invoke("pick_pdf_file");
      if (file) await loadPdfFromPath(file);
    } catch (e) {
      const msg = `选择文件失败：${String(e)}`;
      showAlert?.("选择文件失败", msg);
    }
  }

  async function loadPdfFromBytes(bytes) {
    if (dropzone) dropzone.innerHTML = `<div class="pdf-dropzone-inner"><span class="loading"><span class="spinner"></span>加载中…</span></div>`;
    try {
      const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
      pdfDoc = await pdfjsLib.getDocument({ data }).promise;
      totalPages = pdfDoc.numPages;
      allAnnotations = [];
      for (let i = 1; i <= totalPages; i++) {
        const page = await pdfDoc.getPage(i);
        const anns = await page.getAnnotations();
        anns.forEach((a) => {
          allAnnotations.push({
            pageNum: i,
            subtype: a.subtype || "",
            contents: a.contents || a.title || "",
            rect: a.rect,
            id: a.id,
            annotation: a,
            pageProxy: page,
          });
        });
      }
      if (dropzone) {
        dropzone.hidden = true;
        dropzone.innerHTML = `<div class="pdf-dropzone-inner"><strong>拖拽或点击选择 PDF</strong><span>支持拖拽文件到此处，或点击本区域打开文件选择</span></div>`;
      }
      wrap.hidden = false;
      if (closeBtn) closeBtn.hidden = false;
      currentPage = 1;
      currentAnnotationIndex = -1;
      renderAnnotationList();
      renderPage();
      updateAnnotationDetail(null);
    } catch (e) {
      const msg = `加载失败：${String(e)}`;
      showAlert?.("加载失败", msg);
      if (dropzone) {
        dropzone.hidden = false;
        dropzone.innerHTML = `<div class="pdf-dropzone-inner"><strong>拖拽或点击选择 PDF</strong><span>支持拖拽文件到此处，或点击本区域打开文件选择</span></div>`;
      }
    }
  }

  function closePdfFile() {
    if (pdfDoc?.destroy) pdfDoc.destroy();
    pdfDoc = null;
    totalPages = 0;
    currentPage = 1;
    allAnnotations = [];
    currentAnnotationIndex = -1;
    // 清空 UI（列表/详情/画布/高亮/状态）
    if (listEl) listEl.innerHTML = "";
    updateAnnotationDetail(null);
    if (overlay) overlay.innerHTML = "";
    if (canvas) {
      const ctx = canvas.getContext("2d");
      if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    if (pageInfo) pageInfo.textContent = "1 / 1";
    if (zoomValue) zoomValue.textContent = "100%";
    if (closeBtn) closeBtn.hidden = true;
    if (dropzone) {
      dropzone.hidden = false;
      dropzone.innerHTML = `<div class="pdf-dropzone-inner"><strong>拖拽或点击选择 PDF</strong><span>支持拖拽文件到此处，或点击本区域打开文件选择</span></div>`;
    }
    wrap.hidden = true;
  }

  async function loadPdfFromPath(pathOrRef) {
    const path =
      typeof pathOrRef === "string"
        ? pathOrRef
        : pathOrRef && typeof pathOrRef === "object" && pathOrRef.path != null
          ? String(pathOrRef.path)
          : String(pathOrRef ?? "");
    if (!path.trim()) {
      showAlert?.("路径无效", "未获得有效的文件路径。");
      return;
    }
    await invoke("sync_pdf_read_allowlist", { path });
    const base64 = await invoke("read_file_as_base64", { path });
    return loadPdfFromBytes(base64ToUint8Array(base64));
  }

  function renderAnnotationList() {
    if (allAnnotations.length === 0) {
      listEl.innerHTML = `<p class="empty">本 PDF 暂无注释</p>`;
      return;
    }
    listEl.innerHTML = allAnnotations
      .map(
        (a, i) => `
      <button type="button" class="pdf-annot-item ${i === currentAnnotationIndex ? "active" : ""}" data-index="${i}">
        <span class="pdf-annot-page">第 ${a.pageNum} 页</span>
        <span class="pdf-annot-type">${escapeHtml(a.subtype)}</span>
        <span class="pdf-annot-preview">${escapeHtml((a.contents || "").slice(0, 40))}${(a.contents || "").length > 40 ? "…" : ""}</span>
      </button>
    `
      )
      .join("");
    listEl.querySelectorAll(".pdf-annot-item").forEach((btn) => {
      btn.addEventListener("click", () => {
        currentAnnotationIndex = Number(btn.dataset.index);
        const a = allAnnotations[currentAnnotationIndex];
        currentPage = a.pageNum;
        renderPage();
        renderAnnotationList();
        updateAnnotationDetail(a);
      });
    });
  }

  function getAnnotationProperties(annotation) {
    const o = {};
    if (!annotation || typeof annotation !== "object") return o;
    const skip = new Set(["pageProxy", "parent", "ref"]);
    for (const key of Object.keys(annotation)) {
      if (skip.has(key)) continue;
      const v = annotation[key];
      if (typeof v === "function") continue;
      try {
        if (v !== null && typeof v === "object" && (Array.isArray(v) || (v.constructor && v.constructor.name === "Object"))) {
          o[key] = JSON.parse(JSON.stringify(v));
        } else if (v !== null && typeof v === "object") {
          o[key] = String(v);
        } else {
          o[key] = v;
        }
      } catch (_) {
        o[key] = String(v);
      }
    }
    return o;
  }

  function updateAnnotationDetail(annot) {
    if (!annot) {
      detailEl.innerHTML = `<p class="empty">选中注释可查看详情</p>`;
      return;
    }
    const rectStr = annot.rect ? `[${annot.rect.map((n) => Math.round(n)).join(", ")}]` : "";
    const props = getAnnotationProperties(annot.annotation);
    const propsJson = JSON.stringify(props, null, 2);
    detailEl.innerHTML = `
      <div class="pdf-detail-block">
        <h4 class="pdf-detail-heading">注释基本信息</h4>
        <p><strong>页码</strong> ${annot.pageNum}</p>
        <p><strong>类型</strong> ${escapeHtml(annot.subtype)}</p>
        ${rectStr ? `<p><strong>区域</strong> ${rectStr}</p>` : ""}
        ${annot.contents ? `<p><strong>内容</strong></p><pre class="pdf-detail-content">${escapeHtml(annot.contents)}</pre>` : ""}
        <h4 class="pdf-detail-heading">完整属性</h4>
        <pre class="pdf-detail-props">${escapeHtml(propsJson)}</pre>
      </div>
    `;
  }

  async function renderPage() {
    if (!pdfDoc) return;
    const page = await pdfDoc.getPage(currentPage);
    const viewport = page.getViewport({ scale });
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    const ctx = canvas.getContext("2d");
    await page.render({
      canvasContext: ctx,
      viewport,
    }).promise;

    overlay.innerHTML = "";
    overlay.style.width = viewport.width + "px";
    overlay.style.height = viewport.height + "px";
    const pageAnnots = allAnnotations.filter((a) => a.pageNum === currentPage);
    pageAnnots.forEach((ann, i) => {
      const rect = ann.rect;
      if (!rect || rect.length < 4) return;
      const div = document.createElement("div");
      div.className = "pdf-annot-highlight" + (allAnnotations[currentAnnotationIndex] === ann ? " current" : "");
      const [x1, y1, x2, y2] = rect;
      const x = Math.min(x1, x2);
      const w = Math.abs(x2 - x1);
      const y = viewport.height - Math.max(y1, y2);
      const h = Math.abs(y2 - y1);
      // rect 为 PDF 坐标系（左下角原点），需要映射到 canvas（左上角原点）
      div.style.left = x * viewport.scale + "px";
      div.style.top = y * viewport.scale + "px";
      div.style.width = w * viewport.scale + "px";
      div.style.height = h * viewport.scale + "px";
      overlay.appendChild(div);
    });

    pageInfo.textContent = `${currentPage} / ${totalPages}`;
    zoomValue.textContent = Math.round(scale * 100) + "%";
  }

  dropzone?.addEventListener("click", () => {
    if (wrap.hidden) openPdfFile();
  });

  container.querySelector("#pdf-close-file")?.addEventListener("click", closePdfFile);

  container.querySelector("#pdf-prev-page")?.addEventListener("click", () => {
    if (currentPage > 1) {
      currentPage--;
      renderPage();
    }
  });
  container.querySelector("#pdf-next-page")?.addEventListener("click", () => {
    if (currentPage < totalPages) {
      currentPage++;
      renderPage();
    }
  });
  container.querySelector("#pdf-zoom-in")?.addEventListener("click", () => {
    scale = Math.min(3, scale + 0.2);
    renderPage();
  });
  container.querySelector("#pdf-zoom-out")?.addEventListener("click", () => {
    scale = Math.max(0.5, scale - 0.2);
    renderPage();
  });

  // HTML5 拖拽兜底（在浏览器环境通常拿不到真实路径，但能读取 File 字节）
  function setDropzoneActive(active) {
    if (!dropzone) return;
    dropzone.classList.toggle("active", active);
  }
  const prevent = (e) => {
    e.preventDefault();
    e.stopPropagation();
  };
  ["dragenter", "dragover"].forEach((name) => {
    dropzone?.addEventListener(name, (e) => {
      prevent(e);
      setDropzoneActive(true);
    });
  });
  ["dragleave", "dragend", "drop"].forEach((name) => {
    dropzone?.addEventListener(name, (e) => {
      prevent(e);
      setDropzoneActive(false);
    });
  });
  dropzone?.addEventListener("drop", async (e) => {
    const files = e.dataTransfer?.files;
    const f = files && files[0];
    if (!f) return;
    try {
      // 在部分 WebView/环境里 file 可能带 path
      const anyFile = /** @type {any} */ (f);
      if (anyFile.path && isTauriRuntime()) {
        await loadPdfFromPath(anyFile.path);
        return;
      }
      const buf = await f.arrayBuffer();
      await loadPdfFromBytes(new Uint8Array(buf));
    } catch (err) {
      showAlert?.("拖拽加载失败", String(err));
    }
  });

  // Tauri 原生拖拽：可直接拿到文件路径（更可靠）
  if (isTauriRuntime()) {
    try {
      const mod = await import("@tauri-apps/api/window");
      const win = mod.getCurrentWindow?.();
      if (win?.onDragDropEvent) {
        await win.onDragDropEvent(async (event) => {
          const payload = event?.payload || event;
          const paths = payload?.paths || payload?.files || payload?.payload?.paths;
          const type = payload?.type || payload?.event || payload?.payload?.type;
          if (type === "drop" && Array.isArray(paths) && paths[0]) {
            const p = String(paths[0]);
            if (p.toLowerCase().endsWith(".pdf")) await loadPdfFromPath(p);
          }
        });
      } else if (win?.listen) {
        // 兼容：部分版本可能通过事件名派发
        await win.listen("tauri://drop", async (e) => {
          const paths = e?.payload?.paths || e?.payload;
          if (Array.isArray(paths) && paths[0]) {
            const p = String(paths[0]);
            if (p.toLowerCase().endsWith(".pdf")) await loadPdfFromPath(p);
          }
        });
      }
    } catch (_) {}
  }
}
