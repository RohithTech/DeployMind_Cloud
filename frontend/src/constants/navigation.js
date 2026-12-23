import {
  CircleHelp,
  FolderKanban,
  Layers3,
  LayoutDashboard,
  Settings,
} from 'lucide-react'

export const SIDEBAR_STORAGE_KEY = 'deploymind-sidebar-collapsed'

export const NAV_ITEMS = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    path: '/dashboard',
    icon: LayoutDashboard,
    end: true,
  },
  {
    id: 'projects',
    label: 'Projects',
    path: '/projects',
    icon: FolderKanban,
    end: false,
  },
  {
    id: 'deployments',
    label: 'Deployments',
    path: '/deployments',
    icon: Layers3,
    end: false,
    comingSoon: true,
  },
  {
    id: 'settings',
    label: 'Settings',
    path: '/settings',
    icon: Settings,
    end: false,
  },
  {
    id: 'help',
    label: 'Help',
    path: '/help',
    icon: CircleHelp,
    end: false,
  },
]
