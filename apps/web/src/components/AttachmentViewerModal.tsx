import type { Attachment, OcrStatus } from "@inventar/shared";
import { useQueryClient } from "@tanstack/react-query";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  FileText,
  HardDriveDownload,
  Share2,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import * as pdfjsLib from "pdfjs-dist";
import { useEffect, useRef, useState } from "react";
import { api, type Perspective } from "../lib/api.js";
import { ATTACHMENT_TYPE_LABELS, formatFileSize } from "../lib/format.js";
import {
  getOfflineAttachment,
  isAttachmentCachedOffline,
  isCacheApiSupported,
  removeOfflineAttachment,
  saveAttachmentOffline,
} from "../lib/offline-cache.js";
import {
  useAttachmentQuery,
  useDeleteAttachmentMutation,
} from "../lib/queries.js";

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url,
).href;

interface AttachmentViewerModalProps {
  attachmentId: string | null;
  perspective: Perspective;
  onClose: () => void;
}

const OCR_STATUS_LABELS: Record<OcrStatus, string> = {
  uploading: "Nahrává se",
  pending: "Čeká na OCR",
  done: "OCR hotovo",
  failed: "OCR selhalo",
  skipped: "Bez OCR",
};

function PdfCanvasViewer({
  blob,
  zoom,
}: {
  blob: Blob;
  zoom: number;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [pageCount, setPageCount] = useState<number>(0);
  const [renderError, setRenderError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;

    async function renderPdf() {
      const container = containerRef.current;
      if (!container) return;
      container.innerHTML = "";
      setRenderError(null);

      try {
        const buffer = await blob.arrayBuffer();
        loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
        const pdf = await loadingTask.promise;
        if (cancelled) return;
        setPageCount(pdf.numPages);

        const maxAvailableWidth = Math.min(900, Math.max(300, window.innerWidth - 48));

        for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
          if (cancelled) return;
          const page = await pdf.getPage(pageNum);
          const unscaledViewport = page.getViewport({ scale: 1 });
          const baseScale = maxAvailableWidth / unscaledViewport.width;
          const viewport = page.getViewport({ scale: baseScale * zoom });
          const dpr = Math.min(window.devicePixelRatio || 1, 2);

          const canvas = document.createElement("canvas");
          canvas.width = Math.floor(viewport.width * dpr);
          canvas.height = Math.floor(viewport.height * dpr);
          canvas.style.width = `${Math.floor(viewport.width)}px`;
          canvas.style.height = `${Math.floor(viewport.height)}px`;
          canvas.className = "rounded bg-white shadow-sm";

          const ctx = canvas.getContext("2d");
          if (!ctx) continue;
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          container.appendChild(canvas);

          await page.render({
            canvasContext: ctx,
            canvas,
            viewport,
          }).promise;
        }
      } catch (err) {
        if (!cancelled) {
          setRenderError(
            err instanceof Error
              ? err.message
              : "Nepodařilo se vykreslit PDF dokument.",
          );
        }
      }
    }

    void renderPdf();

    return () => {
      cancelled = true;
      void loadingTask?.destroy();
    };
  }, [blob, zoom]);

  if (renderError) {
    return (
      <div className="rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-3 text-xs text-red-300">
        {renderError}
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-4 pb-8">
      {pageCount > 0 && (
        <span className="rounded bg-zinc-800 px-2.5 py-0.5 text-[11px] text-zinc-300">
          {pageCount} {pageCount === 1 ? "strana" : pageCount <= 4 ? "strany" : "stran"}
        </span>
      )}
      <div ref={containerRef} className="flex flex-col items-center gap-4" />
    </div>
  );
}

export function AttachmentViewerModal({
  attachmentId,
  perspective,
  onClose,
}: AttachmentViewerModalProps) {
  const qc = useQueryClient();
  const { data: liveAttachment, isLoading } = useAttachmentQuery(
    attachmentId,
    perspective,
  );
  const deleteMutation = useDeleteAttachmentMutation(perspective);

  const [offlineMeta, setOfflineMeta] = useState<Attachment | null>(null);
  const [fileBlob, setFileBlob] = useState<Blob | null>(null);
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [binaryUnavailable, setBinaryUnavailable] = useState(false);
  const [loadingBinary, setLoadingBinary] = useState(false);

  const [zoom, setZoom] = useState(1);
  const [showOcrPanel, setShowOcrPanel] = useState(false);
  const [copiedText, setCopiedText] = useState(false);
  const [isCachedOffline, setIsCachedOffline] = useState(false);
  const [savingOffline, setSavingOffline] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const attachment = liveAttachment ?? offlineMeta;

  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    if (attachmentId) {
      window.addEventListener("keydown", handleKey);
    }
    return () => window.removeEventListener("keydown", handleKey);
  }, [attachmentId, onClose]);

  useEffect(() => {
    let activeUrl: string | null = null;
    let cancelled = false;

    async function loadContent() {
      if (!attachmentId) return;
      setZoom(1);
      setConfirmDelete(false);
      setBinaryUnavailable(false);
      setFileBlob(null);
      setObjectUrl(null);
      setDownloadUrl(null);
      setLoadingBinary(true);

      const cached = await getOfflineAttachment(attachmentId);
      if (cancelled) return;
      setIsCachedOffline(Boolean(cached));
      if (cached?.meta) {
        setOfflineMeta(cached.meta);
      }

      if (cached?.blob) {
        activeUrl = URL.createObjectURL(cached.blob);
        setFileBlob(cached.blob);
        setObjectUrl(activeUrl);
        setLoadingBinary(false);
        return;
      }

      try {
        const urls = await api.getAttachmentUrls(attachmentId, perspective);
        if (cancelled) return;
        setDownloadUrl(urls.downloadUrl);

        const res = await fetch(urls.downloadUrl);
        if (!res.ok) {
          setBinaryUnavailable(true);
          setLoadingBinary(false);
          return;
        }
        const blob = await res.blob();
        if (cancelled) return;
        activeUrl = URL.createObjectURL(blob);
        setFileBlob(blob);
        setObjectUrl(activeUrl);
      } catch {
        if (!cancelled) {
          setBinaryUnavailable(true);
        }
      } finally {
        if (!cancelled) {
          setLoadingBinary(false);
        }
      }
    }

    void loadContent();

    return () => {
      cancelled = true;
      if (activeUrl) {
        URL.revokeObjectURL(activeUrl);
      }
    };
  }, [attachmentId, perspective]);

  useEffect(() => {
    if (binaryUnavailable && attachment?.extracted_text) {
      setShowOcrPanel(true);
    } else {
      setShowOcrPanel(false);
    }
  }, [binaryUnavailable, attachment?.id, attachment?.extracted_text]);

  if (!attachmentId) return null;

  const isPdf = attachment?.mime_type === "application/pdf";
  const isImage = attachment?.mime_type.startsWith("image/") ?? false;
  const canWebShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  async function handleDownload() {
    if (!attachment) return;
    if (objectUrl) {
      const a = document.createElement("a");
      a.href = objectUrl;
      a.download = attachment.filename;
      a.click();
      return;
    }
    if (downloadUrl) {
      window.open(downloadUrl, "_blank", "noopener,noreferrer");
    }
  }

  async function handleShare() {
    if (!attachment || !canWebShare) return;
    try {
      if (fileBlob && typeof navigator.canShare === "function") {
        const file = new File([fileBlob], attachment.filename, {
          type: attachment.mime_type,
        });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({
            title: attachment.filename,
            text: `Doklad: ${attachment.filename}`,
            files: [file],
          });
          return;
        }
      }
      await navigator.share({
        title: attachment.filename,
        text: attachment.extracted_text ?? attachment.filename,
        url: downloadUrl ?? window.location.href,
      });
    } catch {
      // User dismissed share sheet
    }
  }

  async function handleToggleOffline() {
    if (!attachment || !isCacheApiSupported()) return;
    setSavingOffline(true);
    try {
      const currentlyCached = await isAttachmentCachedOffline(attachment.id);
      if (currentlyCached) {
        await removeOfflineAttachment(attachment.id);
        setIsCachedOffline(false);
      } else if (fileBlob) {
        await saveAttachmentOffline(attachment, fileBlob);
        setIsCachedOffline(true);
      }
    } finally {
      setSavingOffline(false);
    }
  }

  async function handleCopyText(text: string) {
    await navigator.clipboard.writeText(text);
    setCopiedText(true);
    setTimeout(() => setCopiedText(false), 1500);
  }

  async function handleDelete() {
    if (!attachment) return;
    await deleteMutation.mutateAsync(attachment.id);
    if (isCachedOffline) {
      await removeOfflineAttachment(attachment.id);
    }
    void qc.invalidateQueries({ queryKey: ["item"] });
    onClose();
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Prohlížeč dokladu"
      className="fixed inset-0 z-50 flex flex-col bg-zinc-950 text-zinc-100"
    >
      {/* Top Toolbar */}
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 bg-zinc-900/95 px-3 py-2.5 sm:px-5">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={onClose}
            aria-label="Zavřít prohlížeč"
            className="rounded-md p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <h2 className="truncate text-sm font-semibold text-white">
                {attachment?.filename ?? "Načítám doklad..."}
              </h2>
              {attachment && (
                <>
                  <span className="rounded border border-zinc-700 bg-zinc-800 px-1.5 py-0.5 text-[10px] font-medium text-zinc-200">
                    {ATTACHMENT_TYPE_LABELS[attachment.type]}
                  </span>
                  <span className="rounded border border-zinc-700 px-1.5 py-0.5 text-[10px] text-zinc-300">
                    {OCR_STATUS_LABELS[attachment.ocr_status]}
                  </span>
                </>
              )}
            </div>
            {attachment && (
              <p className="text-[11px] text-zinc-400">
                {formatFileSize(attachment.size_bytes)} · {attachment.mime_type}
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(isImage || isPdf) && fileBlob && (
            <div className="flex items-center rounded-md border border-zinc-700 bg-zinc-800">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                aria-label="Oddálit"
                className="p-1.5 text-zinc-300 hover:text-white"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setZoom(1)}
                className="px-2 text-xs font-medium text-zinc-200"
              >
                {Math.round(zoom * 100)} %
              </button>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(3, Number((z + 0.25).toFixed(2))))}
                aria-label="Přiblížit"
                className="p-1.5 text-zinc-300 hover:text-white"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {attachment && fileBlob && isCacheApiSupported() && (
            <button
              type="button"
              disabled={savingOffline}
              onClick={() => void handleToggleOffline()}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition ${
                isCachedOffline
                  ? "border-emerald-700 bg-emerald-950/60 text-emerald-300"
                  : "border-zinc-700 bg-zinc-800 text-zinc-200 hover:bg-zinc-700"
              }`}
            >
              <HardDriveDownload className="h-3.5 w-3.5" />
              {isCachedOffline ? "Uloženo offline" : "Uložit offline"}
            </button>
          )}

          {attachment && (fileBlob || downloadUrl) && (
            <button
              type="button"
              onClick={() => void handleDownload()}
              className="inline-flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-800 px-2.5 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-700"
            >
              <Download className="h-3.5 w-3.5" />
              Stáhnout
            </button>
          )}

          {attachment && canWebShare && (
            <button
              type="button"
              onClick={() => void handleShare()}
              className="inline-flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-800 px-2.5 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-700"
            >
              <Share2 className="h-3.5 w-3.5" />
              Sdílet
            </button>
          )}

          {attachment && (
            <button
              type="button"
              onClick={() => setShowOcrPanel((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-xs font-medium ${
                showOcrPanel
                  ? "border-zinc-500 bg-zinc-700 text-white"
                  : "border-zinc-700 bg-zinc-800 text-zinc-200 hover:bg-zinc-700"
              }`}
            >
              <FileText className="h-3.5 w-3.5" />
              Text
              {showOcrPanel ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronUp className="h-3.5 w-3.5" />
              )}
            </button>
          )}

          {attachment &&
            (confirmDelete ? (
              <button
                type="button"
                onClick={() => void handleDelete()}
                className="rounded-md bg-red-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-red-700"
              >
                Potvrdit smazání
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                aria-label="Smazat doklad"
                className="rounded-md border border-zinc-700 bg-zinc-800 p-1.5 text-zinc-300 hover:bg-zinc-700 hover:text-red-400"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            ))}
        </div>
      </header>

      {/* Main Viewer Canvas */}
      <div className="relative flex-1 overflow-auto p-4 sm:p-6">
        {(isLoading || loadingBinary) && !fileBlob && (
          <div className="flex h-full items-center justify-center text-xs text-zinc-400">
            Načítám dokument...
          </div>
        )}

        {isImage && objectUrl && (
          <div className="flex min-h-full items-center justify-center">
            <img
              src={objectUrl}
              alt={attachment?.filename ?? "Náhled"}
              onDoubleClick={() => setZoom((z) => (z === 1 ? 2 : 1))}
              style={{
                width: `${zoom * 100}%`,
                maxWidth: zoom === 1 ? "100%" : "none",
              }}
              className="max-h-[82vh] rounded bg-white object-contain transition-[width] duration-150"
            />
          </div>
        )}

        {isPdf && fileBlob && <PdfCanvasViewer blob={fileBlob} zoom={zoom} />}

        {binaryUnavailable && (
          <div className="mx-auto flex max-w-lg flex-col items-center justify-center rounded-xl border border-zinc-800 bg-zinc-900 p-6 text-center">
            <FileText className="h-8 w-8 text-zinc-500" />
            <p className="mt-3 text-sm font-medium text-zinc-200">
              Binární soubor není v úložišti dostupný
            </p>
            <p className="mt-1 text-xs text-zinc-400">
              U ukázkových položek ze seedu jsou připravena OCR data a metadata níže.
              Nově nahrané obrázky a PDF se zobrazují v plném rozlišení.
            </p>
          </div>
        )}
      </div>

      {/* Expandable OCR & Extracted Metadata Drawer */}
      {showOcrPanel && attachment && (
        <div className="max-h-[42vh] overflow-y-auto border-t border-zinc-800 bg-zinc-900 px-4 py-3 sm:px-6">
          <div className="mx-auto max-w-4xl space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold tracking-wide text-zinc-400 uppercase">
                Rozpoznaný text ({OCR_STATUS_LABELS[attachment.ocr_status]})
              </span>
              {attachment.extracted_text && (
                <button
                  type="button"
                  onClick={() => void handleCopyText(attachment.extracted_text!)}
                  className="inline-flex items-center gap-1 rounded border border-zinc-700 bg-zinc-800 px-2 py-1 text-xs text-zinc-200 hover:bg-zinc-700"
                >
                  {copiedText ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-400" />
                      Zkopírováno
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      Kopírovat text
                    </>
                  )}
                </button>
              )}
            </div>

            {attachment.extracted_text ? (
              <pre className="rounded-lg border border-zinc-800 bg-zinc-950 p-3 font-mono text-xs leading-relaxed text-zinc-200 whitespace-pre-wrap">
                {attachment.extracted_text}
              </pre>
            ) : (
              <p className="text-xs text-zinc-400">
                Dokument zatím čeká na extrakci textu nebo neobsahuje text.
              </p>
            )}

            {attachment.ai_extraction &&
              Object.keys(attachment.ai_extraction).length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {Object.entries(attachment.ai_extraction).map(([k, v]) => (
                    <span
                      key={k}
                      className="rounded border border-zinc-800 bg-zinc-950 px-2 py-1 text-xs text-zinc-300"
                    >
                      <span className="text-zinc-500">{k}:</span>{" "}
                      {Array.isArray(v) ? v.join(", ") : String(v)}
                    </span>
                  ))}
                </div>
              )}
          </div>
        </div>
      )}
    </div>
  );
}
