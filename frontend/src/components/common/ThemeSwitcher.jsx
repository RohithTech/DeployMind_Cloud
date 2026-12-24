import { Check, Monitor, Moon, Sun } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { useTheme } from '@/hooks/useTheme'
import { cn } from '@/lib/utils'

const THEME_OPTIONS = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
]

export const ThemeSwitcher = ({ variant = 'navbar', className }) => {
  const { theme, resolvedTheme, setTheme } = useTheme()

  const TriggerIcon =
    theme === 'system'
      ? resolvedTheme === 'dark'
        ? Moon
        : Sun
      : theme === 'dark'
        ? Moon
        : Sun

  const isAuth = variant === 'auth'

  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={`Theme: ${theme} (currently ${resolvedTheme})`}
              className={cn(
                isAuth
                  ? 'size-9 rounded-lg border border-white/20 bg-slate-950/45 text-white backdrop-blur-md hover:bg-slate-900/70 hover:text-white focus-visible:ring-2 focus-visible:ring-violet-400/70'
                  : 'size-10 rounded-lg text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40 sm:size-9',
                className
              )}
            >
              <TriggerIcon className="size-4" aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom">Theme</TooltipContent>
      </Tooltip>

      <DropdownMenuContent
        align="end"
        sideOffset={8}
        className="w-40 rounded-xl border border-border bg-popover p-1.5 shadow-sm"
      >
        {THEME_OPTIONS.map((option) => {
          const Icon = option.icon
          const isSelected = theme === option.value

          return (
            <DropdownMenuItem
              key={option.value}
              onSelect={() => setTheme(option.value)}
              className="min-h-10 cursor-pointer justify-between rounded-lg px-2.5 py-2 text-sm sm:min-h-8"
            >
              <span className="flex items-center gap-2">
                <Icon className="size-4 text-muted-foreground" aria-hidden="true" />
                <span>{option.label}</span>
              </span>
              {isSelected ? (
                <Check className="size-4 text-primary" aria-hidden="true" />
              ) : null}
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
