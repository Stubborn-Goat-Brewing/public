"use client"

import { useEffect, useRef, useState } from "react"
import { Document, Page, pdfjs } from "react-pdf"
import "react-pdf/dist/Page/TextLayer.css"
import { Loader2, ZoomIn, ZoomOut } from "lucide-react"
import { Button } from "@/components/ui/button"

// Must be set in the same module that renders <Document>; see react-pdf docs.
pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString()

const ZOOM_STEPS = [0.75, 1, 1.25, 1.5, 2]

export default function InvoicePdfViewer({ url, fileName }: { url: string; fileName: string }) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [pageCount, setPageCount] = useState(0)
  const [zoomIndex, setZoomIndex] = useState(1)

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const pageWidth = width > 0 ? Math.max(Math.floor((width - 24) * ZOOM_STEPS[zoomIndex]), 200) : undefined

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
        <span>{pageCount > 0 ? `${pageCount} ${pageCount === 1 ? "page" : "pages"}` : "\u00a0"}</span>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="h-8 w-8"
            onClick={() => setZoomIndex((i) => Math.max(i - 1, 0))}
            disabled={zoomIndex === 0}
            aria-label="Zoom out"
          >
            <ZoomOut className="h-4 w-4" aria-hidden="true" />
          </Button>
          <span className="w-12 text-center tabular-nums" aria-live="polite">
            {Math.round(ZOOM_STEPS[zoomIndex] * 100)}%
          </span>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="h-8 w-8"
            onClick={() => setZoomIndex((i) => Math.min(i + 1, ZOOM_STEPS.length - 1))}
            disabled={zoomIndex === ZOOM_STEPS.length - 1}
            aria-label="Zoom in"
          >
            <ZoomIn className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </div>
      <div
        ref={containerRef}
        role="document"
        aria-label={`Invoice PDF: ${fileName}`}
        className="h-[60vh] overflow-auto rounded-lg border border-border bg-muted p-3 xl:h-[80vh]"
      >
        <Document
          file={url}
          onLoadSuccess={({ numPages }) => setPageCount(numPages)}
          loading={
            <p className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              Loading PDF...
            </p>
          }
          error={
            <p className="p-4 text-sm text-muted-foreground">
              The PDF couldn&apos;t be displayed here. Use Open PDF to view it in a new tab.
            </p>
          }
          className="flex flex-col items-center gap-3"
        >
          {pageWidth
            ? Array.from({ length: pageCount }, (_, i) => (
                <Page
                  key={i}
                  pageNumber={i + 1}
                  width={pageWidth}
                  renderAnnotationLayer={false}
                  className="overflow-hidden rounded shadow-sm"
                />
              ))
            : null}
        </Document>
      </div>
    </div>
  )
}
