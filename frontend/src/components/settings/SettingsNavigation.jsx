import { MonitorSmartphone, Palette, ShieldCheck, UserRound } from 'lucide-react'
import { cn } from '@/lib/utils'

const SETTINGS_TABS = [
  { id: 'profile', label: 'My Profile', icon: UserRound },
  { id: 'appearance', label: 'Appearance', icon: Palette },
  { id: 'security', label: 'Security', icon: ShieldCheck },
  {
    id: 'sessions',
    label: 'Sessions',
    icon: MonitorSmartphone,
  },
]

export const SettingsNavigation = ({ activeTab, onTabChange }) => (
  <nav aria-label="Settings sections" className="min-w-0">
    <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:flex lg:flex-col lg:gap-1.5">
      {SETTINGS_TABS.map((tab) => {
        const Icon = tab.icon
        const isActive = activeTab === tab.id

        return (
          <li key={tab.id} className="min-w-0">
            <button
              type="button"
              aria-current={isActive ? 'page' : undefined}
              onClick={() => onTabChange(tab.id)}
              className={cn(
                'flex min-h-12 w-full min-w-0 items-center gap-2 rounded-xl border px-2.5 py-2 text-left text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:gap-2.5 sm:px-3 sm:text-sm lg:min-h-11 lg:border-transparent',
                isActive
                  ? 'border-violet-200 bg-accent text-primary lg:border-violet-200'
                  : 'border-border bg-card text-muted-foreground'
              )}
            >
              <Icon className="size-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{tab.label}</span>
            </button>
          </li>
        )
      })}
    </ul>
  </nav>
)
