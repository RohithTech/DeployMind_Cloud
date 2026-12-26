import { useId, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { AlertCircle, CloudUpload, FolderOpen } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { getUploadConfig } from '@/services/project.service'
import { MAX_UPLOAD_SIZE_LABEL, validateZipFile } from '@/utils/fileFormat'

export const ZipUploadZone = ({
  onFileSelect,
  onFileError,
  error = null,
  inputRef: externalInputRef,
  disabled = false,
  maxUploadSizeLabel: maxUploadSizeLabelProp = null,
}) => {
  const internalInputRef = useRef(null)
  const inputRef = externalInputRef ?? internalInputRef
  const dragDepthRef = useRef(0)
  const [isDragging, setIsDragging] = useState(false)
  const errorId = useId()
  const helperId = useId()

  // Fetch authoritative backend upload limits from GET /api/projects/upload-config
  const uploadConfigQuery = useQuery({
    queryKey: ['upload-config'],
    queryFn: ({ signal }) => getUploadConfig({ signal }),
    staleTime: 5 * 60 * 1000,
    retry: false,
    enabled: !maxUploadSizeLabelProp,
  })

  const serverLimits = uploadConfigQuery.data || null
  const displayMaxSize =
    maxUploadSizeLabelProp ||
    (typeof serverLimits?.maxUploadSizeLabel === 'string' &&
    serverLimits.maxUploadSizeLabel.trim()
      ? serverLimits.maxUploadSizeLabel.trim()
      : MAX_UPLOAD_SIZE_LABEL)

  const processFileList = (fileList) => {
    if (disabled) return
    if (!fileList || fileList.length === 0) return

    if (fileList.length > 1) {
      onFileError?.('Please select only one ZIP archive at a time.')
      return
    }

    const candidate = fileList[0]
    const validation = validateZipFile(candidate, serverLimits || undefined)
    if (!validation.valid) {
      onFileError?.(validation.message)
      return
    }

    onFileError?.(null)
    onFileSelect?.(candidate)
  }

  const handleOpenPicker = () => {
    if (disabled) return
    inputRef.current?.click()
  }

  const handleInputChange = (event) => {
    processFileList(event.target.files)
    event.target.value = ''
  }

  const handleDragEnter = (event) => {
    event.preventDefault()
    event.stopPropagation()
    if (disabled) return
    dragDepthRef.current += 1
    setIsDragging(true)
  }

  const handleDragOver = (event) => {
    event.preventDefault()
    event.stopPropagation()
    if (disabled) return
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'copy'
    }
  }

  const handleDragLeave = (event) => {
    event.preventDefault()
    event.stopPropagation()
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
    if (dragDepthRef.current === 0) {
      setIsDragging(false)
    }
  }

  const handleDrop = (event) => {
    event.preventDefault()
    event.stopPropagation()
    dragDepthRef.current = 0
    setIsDragging(false)
    if (disabled) return
    processFileList(event.dataTransfer?.files)
  }

  const handleZoneKeyDown = (event) => {
    if (disabled) return
    if (event.target !== event.currentTarget) return
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      handleOpenPicker()
    }
  }

  return (
    <div className="space-y-2">
      <input
        ref={inputRef}
        type="file"
        accept=".zip,application/zip,application/x-zip-compressed"
        onChange={handleInputChange}
        tabIndex={-1}
        aria-hidden="true"
        className="sr-only"
      />

      <div
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-disabled={disabled || undefined}
        aria-describedby={error ? `${helperId} ${errorId}` : helperId}
        onClick={handleOpenPicker}
        onKeyDown={handleZoneKeyDown}
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={cn(
          'flex min-h-[210px] w-full flex-col items-center justify-center rounded-xl border-2 border-dashed px-5 py-8 text-center transition-all duration-150 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/40',
          disabled
            ? 'cursor-not-allowed border-border bg-secondary/40 opacity-70'
            : isDragging
              ? 'cursor-copy border-primary bg-accent shadow-[0_0_0_4px_rgba(109,40,217,0.12)]'
              : error
                ? 'cursor-pointer border-destructive/60 bg-destructive/5 hover:border-destructive'
                : 'cursor-pointer border-primary/35 bg-accent/50 hover:border-primary hover:bg-accent/80'
        )}
      >
        <div
          aria-hidden="true"
          className={cn(
            'flex size-12 items-center justify-center rounded-full transition-colors',
            error
              ? 'bg-destructive/10 text-destructive'
              : isDragging
                ? 'bg-primary text-primary-foreground'
                : 'bg-card text-primary shadow-xs ring-1 ring-primary/20'
          )}
        >
          <CloudUpload className="size-6" strokeWidth={1.8} />
        </div>

        <p className="mt-4 text-sm font-semibold text-foreground sm:text-[15px]">
          {isDragging
            ? 'Drop your project ZIP here'
            : 'Drag and drop your project ZIP here'}
        </p>
        <p id={helperId} className="mt-1 text-xs text-muted-foreground sm:text-sm">
          Single .zip archive up to{' '}
          <span className="font-medium text-foreground">{displayMaxSize}</span>
          {uploadConfigQuery.isLoading ? ' (checking server limit...)' : ''}
        </p>

        <Button
          type="button"
          variant="outline"
          size="lg"
          disabled={disabled}
          onClick={(event) => {
            event.stopPropagation()
            handleOpenPicker()
          }}
          className="mt-5 h-9 gap-2 border-primary/30 bg-card px-4 text-primary hover:bg-accent hover:text-primary-hover"
        >
          <FolderOpen className="size-4" aria-hidden="true" />
          <span>Browse Files</span>
        </Button>
      </div>

      {error ? (
        <p
          id={errorId}
          role="alert"
          className="flex items-start gap-1.5 text-xs font-medium text-destructive"
        >
          <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </p>
      ) : null}
    </div>
  )
}
