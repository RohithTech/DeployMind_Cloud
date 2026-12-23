import {
  CircleCheck,
  CirclePlay,
  FolderKanban,
  Rocket,
} from 'lucide-react'
import { StatsCard } from '@/components/dashboard/StatsCard'

const formatPercentage = (value) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return `${value}%`
}

export const DashboardStats = ({
  stats = null,
  loading = false,
  error = false,
  totalProjectsError = false,
  showUnavailableMetrics = false,
}) => {
  // Temporarily hide unavailable metric cards until authoritative deployment
  // history exists in MongoDB; preserve full component & prop support.
  if (!showUnavailableMetrics) {
    return null
  }

  const hasTotalProjects =
    typeof stats?.totalProjects === 'number' &&
    Number.isFinite(stats.totalProjects)

  const totalProjectsDescription = hasTotalProjects
    ? stats.totalProjects === 0
      ? 'No projects yet'
      : 'Your projects'
    : 'Loading...'

  const items = [
    {
      key: 'total-projects',
      title: 'Total Projects',
      value: stats?.totalProjects ?? null,
      icon: FolderKanban,
      description: stats?.totalProjectsDescription ?? totalProjectsDescription,
      trend: stats?.totalProjectsTrend ?? null,
      loading,
      error: error || totalProjectsError,
    },
    {
      key: 'live-projects',
      title: 'Live Projects',
      value: stats?.liveProjects ?? null,
      icon: CirclePlay,
      description: stats?.liveProjectsDescription ?? 'Coming soon',
      trend: stats?.liveProjectsTrend ?? null,
      loading: false,
      error: false,
    },
    {
      key: 'total-deployments',
      title: 'Total Deployments',
      value: stats?.totalDeployments ?? null,
      icon: Rocket,
      description: stats?.totalDeploymentsDescription ?? 'Coming soon',
      trend: stats?.totalDeploymentsTrend ?? null,
      loading: false,
      error: false,
    },
    {
      key: 'build-success',
      title: 'Build Success',
      value: formatPercentage(stats?.buildSuccessRate),
      icon: CircleCheck,
      description: stats?.buildSuccessDescription ?? 'Coming soon',
      trend: stats?.buildSuccessTrend ?? null,
      loading: false,
      error: false,
    },
  ]

  return (
    <section
      aria-label="Workspace statistics"
      className="grid grid-cols-1 gap-4 min-[420px]:grid-cols-2 xl:grid-cols-4"
    >
      {items.map((item, index) => (
        <StatsCard
          key={item.key}
          title={item.title}
          value={item.value}
          icon={item.icon}
          description={item.description}
          trend={item.trend}
          loading={item.loading}
          error={item.error}
          delay={index * 0.04}
        />
      ))}
    </section>
  )
}
