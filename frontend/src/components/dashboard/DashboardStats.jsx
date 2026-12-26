import {
  CircleCheck,
  FolderKanban,
  Rocket,
  XCircle,
} from 'lucide-react'
import { StatsCard } from '@/components/dashboard/StatsCard'

export const DashboardStats = ({
  totalProjects = null,
  projectsLoading = false,
  projectsError = false,
  deploymentStats = null,
  deploymentsLoading = false,
  deploymentsError = false,
}) => {
  const items = [
    {
      key: 'total-projects',
      title: 'Total Projects',
      value: totalProjects,
      icon: FolderKanban,
      description: 'Active workspace projects',
      loading: projectsLoading,
      error: projectsError,
    },
    {
      key: 'total-deployments',
      title: 'Total Deployments',
      value: deploymentStats?.total ?? null,
      icon: Rocket,
      description: 'All recorded deployments',
      loading: deploymentsLoading,
      error: deploymentsError,
    },
    {
      key: 'live-deployments',
      title: 'Live Deployments',
      value: deploymentStats?.live ?? null,
      icon: CircleCheck,
      description: 'Confirmed live by provider',
      loading: deploymentsLoading,
      error: deploymentsError,
    },
    {
      key: 'failed-deployments',
      title: 'Failed Deployments',
      value: deploymentStats?.failed ?? null,
      icon: XCircle,
      description: 'Review logs for details',
      loading: deploymentsLoading,
      error: deploymentsError,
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
          loading={item.loading}
          error={item.error}
          delay={index * 0.04}
        />
      ))}
    </section>
  )
}
