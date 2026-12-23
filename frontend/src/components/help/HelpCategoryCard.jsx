import { ChevronRight } from 'lucide-react'

export const HelpCategoryCard = ({ category, onSelect }) => (
  <button
    type="button"
    onClick={() => onSelect(category.id)}
    className="group flex min-h-24 w-full items-center gap-3 rounded-xl border border-border bg-card px-4 py-3.5 text-left shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-all hover:-translate-y-0.5 hover:border-primary/30 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transform-none motion-reduce:transition-none sm:min-h-24 sm:px-5"
  >
    <img
      src={category.illustration}
      alt=""
      aria-hidden="true"
      className="size-14 shrink-0 object-contain sm:size-16"
    />
    <span className="min-w-0 flex-1 text-sm font-semibold text-foreground sm:text-base">
      {category.title}
    </span>
    <ChevronRight
      className="size-5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none"
      aria-hidden="true"
    />
  </button>
)
