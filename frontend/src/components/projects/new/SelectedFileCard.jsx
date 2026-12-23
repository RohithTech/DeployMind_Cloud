import { FileArchive, RefreshCw, Trash2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { formatFileSize } from '@/utils/fileFormat'

export const SelectedFileCard = ({
  file,
  onReplace,
  onRemove,
  disabled = false,
}) => {
  if (!file) return null

  return (
    <div className="flex flex-col gap-4 rounded-xl border border-violet-200/80 bg-accent/40 p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-start gap-3">
        <div
          aria-hidden="true"
          className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-white text-primary shadow-xs ring-1 ring-violet-200/80"
        >
          <FileArchive className="size-5" strokeWidth={1.9} />
        </div>

        <div className="min-w-0 flex-1">
          <p className="break-all text-sm font-semibold text-foreground">
            {file.name}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span className="tabular-nums">{formatFileSize(file.size)}</span>
            <Badge
              variant="outline"
              className="h-5 rounded-full border-violet-200 bg-white px-2 text-[11px] font-medium text-primary"
            >
              Ready for analysis
            </Badge>
          </div>
          <p className="mt-1.5 text-[11px] text-muted-foreground">
            Selected locally in your browser. Not uploaded yet.
          </p>
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-2 sm:flex-nowrap">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={onReplace}
          className="h-11 flex-1 gap-1.5 bg-white sm:h-8 sm:flex-initial"
        >
          <RefreshCw className="size-3.5" aria-hidden="true" />
          <span>Replace file</span>
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={disabled}
          onClick={onRemove}
          className="h-11 flex-1 gap-1.5 text-destructive hover:bg-red-50 hover:text-destructive sm:h-8 sm:flex-initial"
        >
          <Trash2 className="size-3.5" aria-hidden="true" />
          <span>Remove file</span>
        </Button>
      </div>
    </div>
  )
}
