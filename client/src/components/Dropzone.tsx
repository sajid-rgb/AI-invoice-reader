import { useRef, useState, type DragEvent } from 'react';
import { FileUp, FolderOpen } from 'lucide-react';

interface DropzoneProps {
  onFilesSelected: (files: File[]) => void;
  disabled?: boolean;
  compact?: boolean;
}

const ACCEPT_ATTR =
  '.pdf,.png,.jpg,.jpeg,.webp,.gif,.heic,.heif,application/pdf,image/*';

const SUPPORTED_EXTENSIONS = new Set([
  '.pdf',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.heic',
  '.heif',
]);

function isSupportedInvoiceFile(file: File): boolean {
  const dot = file.name.lastIndexOf('.');
  if (dot !== -1 && SUPPORTED_EXTENSIONS.has(file.name.slice(dot).toLowerCase())) {
    return true;
  }
  return file.type === 'application/pdf' || file.type.startsWith('image/');
}

export function Dropzone({ onFilesSelected, disabled, compact }: DropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!disabled) setIsDragging(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (disabled) return;
    const files = Array.from(e.dataTransfer.files || []).filter(isSupportedInvoiceFile);
    if (files.length > 0) onFilesSelected(files);
  };

  return (
    <div className="dropzone-wrapper">
      <div
        role="button"
        tabIndex={0}
        aria-label="Upload invoice files"
        className={`dropzone ${compact ? 'dropzone-compact' : ''} ${isDragging ? 'dropzone-active' : ''} ${disabled ? 'dropzone-disabled' : ''}`}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onClick={() => !disabled && inputRef.current?.click()}
        onKeyDown={(e) => {
          if ((e.key === 'Enter' || e.key === ' ') && !disabled) {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
      >
        <input
          ref={inputRef}
          type="file"
          multiple
          accept={ACCEPT_ATTR}
          className="hidden-input"
          onChange={(e) => {
            const files = Array.from(e.target.files || []).filter(isSupportedInvoiceFile);
            if (files.length > 0) onFilesSelected(files);
            e.target.value = '';
          }}
        />
        <input
          ref={folderInputRef}
          type="file"
          multiple
          webkitdirectory=""
          className="hidden-input"
          onChange={(e) => {
            const files = Array.from(e.target.files || [])
              .filter(isSupportedInvoiceFile)
              .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
            if (files.length > 0) onFilesSelected(files);
            e.target.value = '';
          }}
        />
        <div className="dropzone-icon">
          <FileUp size={compact ? 20 : 26} />
        </div>
        <div className="dropzone-title">
          {compact ? 'Drop more invoices here or click to add' : 'Drop invoice(s) here or click to browse'}
        </div>
        <div className="dropzone-subtitle">
          Single or batch upload • PDF, PNG, JPG, WEBP, HEIC (up to 20 MB each)
        </div>
      </div>
      <div className="dropzone-extra-actions">
        <button
          type="button"
          className="btn-outline"
          disabled={disabled}
          onClick={() => !disabled && folderInputRef.current?.click()}
        >
          <FolderOpen size={14} />
          Select Folder
        </button>
      </div>
    </div>
  );
}
