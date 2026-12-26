import { useSearchParams } from 'react-router-dom'
import { AppearanceSettings } from '@/components/settings/AppearanceSettings'
import { ProfileSettings } from '@/components/settings/ProfileSettings'
import { SecuritySettings } from '@/components/settings/SecuritySettings'
import { SessionSettings } from '@/components/settings/SessionSettings'
import { SettingsNavigation } from '@/components/settings/SettingsNavigation'

export const Settings = () => {
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedTab = searchParams.get('tab')
  const activeTab = ['profile', 'appearance', 'security', 'sessions'].includes(requestedTab)
    ? requestedTab
    : 'profile'

  const handleTabChange = (tab) => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current)
      next.set('tab', tab)
      return next
    })
  }

  return (
    <div className="mx-auto w-full max-w-6xl space-y-5 pb-4 sm:space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">
          Settings
        </h1>
        <p className="mt-0.5 text-sm leading-relaxed text-muted-foreground">
          Manage your profile, appearance, security, and active sessions.
        </p>
      </header>

      <div className="grid min-w-0 gap-4 lg:grid-cols-[210px_minmax(0,1fr)] lg:gap-6">
        <SettingsNavigation
          activeTab={activeTab}
          onTabChange={handleTabChange}
        />
        {activeTab === 'profile' ? (
          <section aria-label="My Profile settings" className="min-w-0">
            <ProfileSettings />
          </section>
        ) : null}
        {activeTab === 'appearance' ? (
          <section aria-label="Appearance settings" className="min-w-0">
            <AppearanceSettings />
          </section>
        ) : null}
        {activeTab === 'security' ? (
          <section aria-label="Security settings" className="min-w-0">
            <SecuritySettings />
          </section>
        ) : null}
        {activeTab === 'sessions' ? (
          <section aria-label="Session settings" className="min-w-0">
            <SessionSettings />
          </section>
        ) : null}
      </div>
    </div>
  )
}
