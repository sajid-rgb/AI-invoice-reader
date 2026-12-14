import { useEffect, useRef, useState, type MouseEvent, type WheelEvent } from 'react';
import {
  FileText,
  Image as ImageIcon,
  Maximize2,
  Minimize2,
  RotateCcw,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { formatFileSize } from '../utils/format.ts';

interface InvoicePreviewProps {
  file: File;
  onRemove: () => void;
}

const MIN_ZOOM = 50;
const MAX_ZOOM = 300;
const ZOOM_STEP = 25;

export function InvoicePreview({ file, onRemove }: InvoicePreviewProps) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [textPreview, setTextPreview] = useState<string | null>(null);
  const [zoom, setZoom] = useState<number>(100);
  const [expanded, setExpanded] = useState<boolean>(false);
  const [isPanning, setIsPanning] = useState<boolean>(false);

  const inlineBodyRef = useRef<HTMLDivElement>(null);
  const modalBodyRef = useRef<HTMLDivElement>(null);
  const panStateRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    scrollLeft: number;
    scrollTop: number;
    container: HTMLDivElement | null;
  }>({
    active: false,
    startX: 0,
    startY: 0,
    scrollLeft: 0,
    scrollTop: 0,
    container: null,
  });

  const isImage = file.type.startsWith('image/');
  const isPdf = file.type === 'application/pdf';
  const isText = file.type === 'text/plain' || file.type === 'text/csv';
  const canZoom = isImage || isPdf || isText;

  useEffect(() => {
    setZoom(100);
    setExpanded(false);

    if (isImage || isPdf) {
      const url = URL.createObjectURL(file);
      setObjectUrl(url);
      setTextPreview(null);
      return () => URL.revokeObjectURL(url);
    }

    if (isText) {
      let active = true;
      file.text().then((content) => {
        if (active) setTextPreview(content);
      });
      setObjectUrl(null);
      return () => {
        active = false;
      };
    }

    setObjectUrl(null);
    setTextPreview(null);
  }, [file, isImage, isPdf, isText]);

  useEffect(() => {
    if (!expanded) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [expanded]);

  const zoomIn = () => setZoom((z) => Math.min(MAX_ZOOM, z + ZOOM_STEP));
  const zoomOut = () => setZoom((z) => Math.max(MIN_ZOOM, z - ZOOM_STEP));
  const resetZoom = () => setZoom(100);

  const handleWheelZoom = (e: WheelEvent<HTMLDivElement>) => {
    if (!canZoom || !(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    setZoom((z) => {
      const delta = e.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP;
      return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z + delta));
    });
  };

  const handleHeaderWheelZoom = (e: WheelEvent<HTMLDivElement>) => {
    if (!canZoom) return;
    e.preventDefault();
    setZoom((z) => {
      const delta = e.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP;
      return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z + delta));
    });
  };

  const handleMouseDown = (
    e: MouseEvent<HTMLDivElement>,
    container: HTMLDivElement | null
  ) => {
    if (isPdf || !container || e.button !== 0) return;
    if (
      container.scrollWidth <= container.clientWidth &&
      container.scrollHeight <= container.clientHeight
    ) {
      return;
    }
    panStateRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      scrollLeft: container.scrollLeft,
      scrollTop: container.scrollTop,
      container,
    };
    setIsPanning(true);
  };

  const handleMouseMove = (e: MouseEvent<HTMLDivElement>) => {
    const pan = panStateRef.current;
    if (!pan.active || !pan.container) return;
    e.preventDefault();
    const dx = e.clientX - pan.startX;
    const dy = e.clientY - pan.startY;
    pan.container.scrollLeft = pan.scrollLeft - dx;
    pan.container.scrollTop = pan.scrollTop - dy;
  };

  const stopPanning = () => {
    if (panStateRef.current.active) {
      panStateRef.current.active = false;
      panStateRef.current.container = null;
      setIsPanning(false);
    }
  };

  const renderPreviewBody = (isModal: boolean) => {
    if (isImage && objectUrl) {
      return (
        <div className="preview-zoom-stage">
          <img
            src={objectUrl}
            alt={`Preview of ${file.name}`}
            draggable={false}
            onDoubleClick={() => setZoom((z) => (z === 100 ? 150 : 100))}
            className="preview-image"
            style={{
              width: `${zoom}%`,
              maxWidth: zoom > 100 ? 'none' : '100%',
              maxHeight: zoom === 100 && !isModal ? '78vh' : 'none',
            }}
          />
        </div>
      );
    }

    if (isPdf && objectUrl) {
      const pdfHash =
        zoom === 100
          ? 'toolbar=0&navpanes=0&view=FitH'
          : `toolbar=0&navpanes=0&zoom=${zoom}`;
      return (
        <iframe
          key={`${objectUrl}-${zoom}`}
          src={`${objectUrl}#${pdfHash}`}
          title={`PDF preview of ${file.name}`}
          className="preview-pdf"
        />
      );
    }

    if (isText && textPreview !== null) {
      return (
        <pre
          className="preview-text"
          style={{ fontSize: `${(0.8 * (zoom / 100)).toFixed(3)}rem` }}
        >
          {textPreview}
        </pre>
      );
    }

    return (
      <div className="preview-fallback">
        Preview unavailable for this format, though it can still be processed on upload.
      </div>
    );
  };

  const renderZoomControls = (isModal: boolean) =>
    canZoom ? (
      <div
        className="zoom-controls"
        aria-label="Preview zoom controls"
        onWheel={handleHeaderWheelZoom}
        title="Scroll or use Ctrl/Cmd + wheel to zoom"
      >
        <button
          type="button"
          className="icon-btn"
          onClick={zoomOut}
          disabled={zoom <= MIN_ZOOM}
          title="Zoom out"
          aria-label="Zoom out"
        >
          <ZoomOut size={15} />
        </button>
        <button
          type="button"
          className="zoom-level-btn"
          onClick={resetZoom}
          title="Reset zoom to 100%"
          aria-label={`Current zoom ${zoom}%, click to reset`}
        >
          {zoom}%
        </button>
        <button
          type="button"
          className="icon-btn"
          onClick={zoomIn}
          disabled={zoom >= MAX_ZOOM}
          title="Zoom in"
          aria-label="Zoom in"
        >
          <ZoomIn size={15} />
        </button>
        {zoom !== 100 && (
          <button
            type="button"
            className="icon-btn"
            onClick={resetZoom}
            title="Reset zoom"
            aria-label="Reset zoom"
          >
            <RotateCcw size={14} />
          </button>
        )}
        <button
          type="button"
          className="icon-btn"
          onClick={() => setExpanded((prev) => !prev)}
          title={isModal ? 'Close expanded preview' : 'Expand preview'}
          aria-label={isModal ? 'Close expanded preview' : 'Expand preview'}
        >
          {isModal ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
        </button>
      </div>
    ) : null;

  const panClass =
    !isPdf && zoom > 100 ? (isPanning ? 'preview-panning' : 'preview-pannable') : '';

  return (
    <>
      <div className="preview-card">
        <div className="preview-header">
          <div className="preview-meta">
            {isImage ? <ImageIcon size={16} /> : <FileText size={16} />}
            <div className="preview-meta-text">
              <div className="preview-filename" title={file.name}>
                {file.name}
              </div>
              <div className="preview-sub">
                {file.type || 'Unknown type'} • {formatFileSize(file.size)}
              </div>
            </div>
          </div>

          <div className="preview-toolbar-actions">
            {renderZoomControls(false)}
            <button
              type="button"
              className="icon-btn"
              onClick={onRemove}
              title="Remove file"
              aria-label="Remove uploaded file"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        <div
          ref={inlineBodyRef}
          className={`preview-body ${isPdf ? 'preview-body-pdf' : ''} ${panClass}`}
          onWheel={handleWheelZoom}
          onMouseDown={(e) => handleMouseDown(e, inlineBodyRef.current)}
          onMouseMove={handleMouseMove}
          onMouseUp={stopPanning}
          onMouseLeave={stopPanning}
        >
          {renderPreviewBody(false)}
        </div>
      </div>

      {expanded && (
        <div
          className="preview-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={`Expanded preview of ${file.name}`}
          onClick={() => setExpanded(false)}
        >
          <div className="preview-modal" onClick={(e) => e.stopPropagation()}>
            <div className="preview-header">
              <div className="preview-meta">
                {isImage ? <ImageIcon size={16} /> : <FileText size={16} />}
                <div className="preview-filename" title={file.name}>
                  {file.name}
                </div>
              </div>
              <div className="preview-toolbar-actions">
                {renderZoomControls(true)}
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => setExpanded(false)}
                  title="Close"
                  aria-label="Close expanded preview"
                >
                  <X size={17} />
                </button>
              </div>
            </div>
            <div
              ref={modalBodyRef}
              className={`preview-modal-body ${isPdf ? 'preview-modal-body-pdf' : ''} ${panClass}`}
              onWheel={handleWheelZoom}
              onMouseDown={(e) => handleMouseDown(e, modalBodyRef.current)}
              onMouseMove={handleMouseMove}
              onMouseUp={stopPanning}
              onMouseLeave={stopPanning}
            >
              {renderPreviewBody(true)}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
