import { html, action } from "./data.js";
interface Viewport {
  width: number;
  height: number;
}
interface PdfPage {
  getViewport(o: { scale: number }): Viewport;
  render(o: {
    canvas: HTMLCanvasElement;
    canvasContext: CanvasRenderingContext2D;
    viewport: Viewport;
  }): { promise: Promise<unknown> };
}
export interface PdfLoader {
  (options: {
    data: Uint8Array;
    isEvalSupported: false;
    enableXfa: false;
    maxImageSize: number;
  }): {
    promise: Promise<{
      numPages: number;
      getPage(n: number): Promise<PdfPage>;
    }>;
    destroy: () => Promise<unknown> | void;
  };
}
/** PDF.js is supplied by the application with a version-matched local worker. */
export async function renderPdf(
  root: HTMLElement,
  file: Blob,
  getDocument: PdfLoader,
  signal: AbortSignal,
) {
  const data = new Uint8Array(await file.arrayBuffer());
  signal.throwIfAborted();
  const task = getDocument({
    data,
    isEvalSupported: false,
    enableXfa: false,
    maxImageSize: 16000000,
  });
  signal.addEventListener(
    "abort",
    () => {
      void Promise.resolve(task.destroy()).catch(() => {});
    },
    { once: true },
  );
  const doc = await task.promise;
  signal.throwIfAborted();
  const controls = html(root, "div", "", "dw-tools"),
    page = html(root, "div");
  let index = 1;
  const prev = action(controls, "上一页", () => void show(index - 1)),
    status = html(controls, "span"),
    next = action(controls, "下一页", () => void show(index + 1));
  async function show(n: number) {
    prev.disabled = next.disabled = true;
    index = n;
    status.textContent = n + " / " + doc.numPages;
    try {
      const pdf = await doc.getPage(n);
      signal.throwIfAborted();
      const base = pdf.getViewport({ scale: 1 });
      const scale = Math.min(2, 3000 / Math.max(base.width, base.height));
      if (!Number.isFinite(scale) || scale <= 0) throw RangeError();
      const vp = pdf.getViewport({ scale });
      const canvas = root.ownerDocument.createElement("canvas");
      canvas.width = vp.width;
      canvas.height = vp.height;
      canvas.style.maxWidth = "100%";
      canvas.setAttribute("aria-label", "PDF 第 " + n + " 页");
      await pdf.render({
        canvas,
        canvasContext: canvas.getContext("2d")!,
        viewport: vp,
      }).promise;
      if (!signal.aborted) page.replaceChildren(canvas);
    } catch {
      if (!signal.aborted) page.textContent = "此页暂时无法显示";
    } finally {
      prev.disabled = n === 1;
      next.disabled = n === doc.numPages;
    }
  }
  await show(1);
}
