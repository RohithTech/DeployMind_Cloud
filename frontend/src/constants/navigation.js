import {
  CircleHelp,
  FolderKanban,
  Layers3,
  LayoutDashboard,
  Settings,
} from 'lucide-react'

export const SIDEBAR_STORAGE_KEY = 'deploymind-sidebar-collapsed'

export const NAV_GROUPS = [
  {
    id: 'workspace',
    label: 'Workspace',
    items: [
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
      },
    ],
  },
  {
    id: 'management',
    label: 'Management',
    items: [
      {
        id: 'settings',
        label: 'Settings',
        path: '/settings',
        icon: Settings,
        end: false,
      },
      {
        id: 'help',
        label: 'Help & Support',
        path: '/help',
        icon: CircleHelp,
        end: false,
      },
    ],
  },
]

export const NAV_ITEMS = NAV_GROUPS.flatMap((group) => group.items)
