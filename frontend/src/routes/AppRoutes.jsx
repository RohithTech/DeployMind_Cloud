import { lazy, Suspense } from 'react'
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router-dom'
import { AuthLoader } from '@/components/auth/AuthLoader'
import { RouteErrorBoundary } from '@/components/common/RouteErrorBoundary'
import { useAuth } from '@/hooks/useAuth'
import { DashboardLayout } from '@/layouts/DashboardLayout'
import { GuestRoute } from '@/routes/GuestRoute'
import { ProtectedRoute } from '@/routes/ProtectedRoute'
import { initializeSession } from '@/services/session.service'

const AuthLayout = lazy(() =>
  import('@/layouts/AuthLayout').then((mod) => ({ default: mod.AuthLayout }))
)
const Login = lazy(() =>
  import('@/pages/auth/Login').then((mod) => ({ default: mod.Login }))
)
const GoogleCallback = lazy(() =>
  import('@/pages/auth/GoogleCallback').then((mod) => ({
    default: mod.GoogleCallback,
  }))
)
const Register = lazy(() =>
  import('@/pages/auth/Register').then((mod) => ({ default: mod.Register }))
)
const ForgotPassword = lazy(() =>
  import('@/pages/auth/ForgotPassword').then((mod) => ({
    default: mod.ForgotPassword,
  }))
)
const VerifyOtp = lazy(() =>
  import('@/pages/auth/VerifyOtp').then((mod) => ({ default: mod.VerifyOtp }))
)
const ResetPassword = lazy(() =>
  import('@/pages/auth/ResetPassword').then((mod) => ({
    default: mod.ResetPassword,
  }))
)
const Dashboard = lazy(() =>
  import('@/pages/dashboard/Dashboard').then((mod) => ({
    default: mod.Dashboard,
  }))
)
const Projects = lazy(() =>
  import('@/pages/projects/Projects').then((mod) => ({
    default: mod.Projects,
  }))
)
const NewProject = lazy(() =>
  import('@/pages/projects/NewProject').then((mod) => ({
    default: mod.NewProject,
  }))
)
const DeployProject = lazy(() =>
  import('@/pages/projects/DeployProject').then((mod) => ({
    default: mod.DeployProject,
  }))
)
const ProjectDetails = lazy(() =>
  import('@/pages/projects/ProjectDetails').then((mod) => ({
    default: mod.ProjectDetails,
  }))
)
const HelpCenter = lazy(() =>
  import('@/pages/help/HelpCenter').then((mod) => ({
    default: mod.HelpCenter,
  }))
)
const Deployments = lazy(() =>
  import('@/pages/deployments/Deployments').then((mod) => ({
    default: mod.Deployments,
  }))
)
const Settings = lazy(() =>
  import('@/pages/settings/Settings').then((mod) => ({
    default: mod.Settings,
  }))
)

const ComingSoonNotice = () => {
  return (
    <p className="text-sm text-muted-foreground">
      This section is coming soon.
    </p>
  )
}

const AuthRouteFallback = () => (
  <div
    role="status"
    aria-live="polite"
    className="min-h-dvh w-full bg-[#050918]"
  >
    <span className="sr-only">Loading authentication page</span>
  </div>
)

const RootRedirect = () => {
  const { isInitializing, isAuthenticated, isUnavailable, sessionError } = useAuth()

  if (isInitializing) {
    return <AuthLoader message="Restoring your session..." />
  }

  if (isUnavailable) {
    return (
      <AuthLoader
        state="unavailable"
        errorMessage={sessionError}
        onRetry={() => {
          initializeSession({ force: true })
        }}
      />
    )
  }

  return (
    <Navigate to={isAuthenticated ? '/dashboard' : '/login'} replace />
  )
}

/**
 * Application routing with session restoration, guest-only login/register
 * redirects, and protected dashboard routes.
 * Auth routes are code-split so dashboard routes never load auth UI or imagery.
 */
const router = createBrowserRouter([
  {
    path: '/',
    element: <RootRedirect />,
    errorElement: <RouteErrorBoundary />,
  },
  {
    path: '/auth/google/callback',
    element: (
      <Suspense fallback={<AuthRouteFallback />}>
        <GoogleCallback />
      </Suspense>
    ),
    errorElement: <RouteErrorBoundary />,
  },
  {
    element: (
      <Suspense fallback={<AuthRouteFallback />}>
        <AuthLayout />
      </Suspense>
    ),
    errorElement: <RouteErrorBoundary />,
    children: [
      {
        element: <GuestRoute />,
        children: [
          {
            path: '/login',
            element: (
              <Suspense fallback={null}>
                <Login />
              </Suspense>
            ),
          },
          {
            path: '/register',
            element: (
              <Suspense fallback={null}>
                <Register />
              </Suspense>
            ),
          },
        ],
      },
      {
        path: '/forgot-password',
        element: (
          <Suspense fallback={null}>
            <ForgotPassword />
          </Suspense>
        ),
      },
      {
        path: '/verify-otp',
        element: (
          <Suspense fallback={null}>
            <VerifyOtp />
          </Suspense>
        ),
      },
      {
        path: '/reset-password',
        element: (
          <Suspense fallback={null}>
            <ResetPassword />
          </Suspense>
        ),
      },
    ],
  },
  {
    element: <ProtectedRoute />,
    errorElement: <RouteErrorBoundary />,
    children: [
      {
        element: <DashboardLayout />,
        children: [
          {
            path: '/dashboard',
            handle: {
              title: 'Dashboard',
            },
            element: (
              <Suspense
                fallback={
                  <div
                    role="status"
                    aria-live="polite"
                    className="mx-auto w-full max-w-[1440px] space-y-5 lg:space-y-6"
                  >
                    <span className="sr-only">Loading dashboard</span>
                    <div className="h-36 w-full animate-pulse rounded-xl bg-secondary" />
                    <div className="grid grid-cols-1 gap-4 min-[420px]:grid-cols-2 xl:grid-cols-4">
                      <div className="h-32 animate-pulse rounded-xl bg-secondary" />
                      <div className="h-32 animate-pulse rounded-xl bg-secondary" />
                      <div className="h-32 animate-pulse rounded-xl bg-secondary" />
                      <div className="h-32 animate-pulse rounded-xl bg-secondary" />
                    </div>
                  </div>
                }
              >
                <Dashboard />
              </Suspense>
            ),
          },
          {
            path: '/projects/new',
            handle: {
              title: 'New Project',
              backTo: '/projects',
              breadcrumbs: [
                { label: 'Projects', to: '/projects' },
                { label: 'New Project' },
              ],
            },
            element: (
              <Suspense
                fallback={
                  <div
                    role="status"
                    aria-live="polite"
                    className="mx-auto w-full max-w-[1440px] space-y-5"
                  >
                    <span className="sr-only">Loading new project page</span>
                    <div className="h-14 w-64 animate-pulse rounded-lg bg-secondary" />
                    <div className="h-16 w-full animate-pulse rounded-xl bg-secondary" />
                    <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                      <div className="h-72 animate-pulse rounded-xl bg-secondary lg:col-span-7 xl:col-span-8" />
                      <div className="h-72 animate-pulse rounded-xl bg-secondary lg:col-span-5 xl:col-span-4" />
                    </div>
                  </div>
                }
              >
                <NewProject />
              </Suspense>
            ),
          },
          {
            path: '/projects/:id/deploy',
            handle: {
              title: 'Deploy Project',
              backTo: '/projects',
              breadcrumbs: [
                { label: 'Projects', to: '/projects' },
                { label: 'Project' },
                { label: 'Deploy' },
              ],
            },
            element: (
              <Suspense
                fallback={
                  <div
                    role="status"
                    aria-live="polite"
                    className="mx-auto w-full max-w-[1440px] space-y-5"
                  >
                    <span className="sr-only">Loading deployment page</span>
                    <div className="h-5 w-56 animate-pulse rounded bg-secondary" />
                    <div className="h-14 w-72 animate-pulse rounded-lg bg-secondary" />
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                      <div className="h-52 animate-pulse rounded-xl bg-secondary" />
                      <div className="h-52 animate-pulse rounded-xl bg-secondary" />
                    </div>
                  </div>
                }
              >
                <DeployProject />
              </Suspense>
            ),
          },
          {
            path: '/projects/:id',
            handle: {
              title: 'Project Details',
              backTo: '/projects',
              breadcrumbs: [
                { label: 'Projects', to: '/projects' },
                { label: 'Project Details' },
              ],
            },
            element: (
              <Suspense
                fallback={
                  <div
                    role="status"
                    aria-live="polite"
                    className="mx-auto w-full max-w-[1440px] space-y-5"
                  >
                    <span className="sr-only">Loading project details</span>
                    <div className="h-32 animate-pulse rounded-xl bg-secondary" />
                    <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                      <div className="h-64 animate-pulse rounded-xl bg-secondary lg:col-span-7" />
                      <div className="h-52 animate-pulse rounded-xl bg-secondary lg:col-span-5" />
                    </div>
                  </div>
                }
              >
                <ProjectDetails />
              </Suspense>
            ),
          },
          {
            path: '/projects',
            handle: {
              title: 'Projects',
            },
            element: (
              <Suspense
                fallback={
                  <div
                    role="status"
                    aria-live="polite"
                    className="mx-auto w-full max-w-[1440px] space-y-5"
                  >
                    <span className="sr-only">Loading projects page</span>
                    <div className="h-14 w-64 animate-pulse rounded-lg bg-secondary" />
                    <div className="h-24 w-full animate-pulse rounded-xl bg-secondary" />
                    <div className="h-64 w-full animate-pulse rounded-xl bg-secondary" />
                  </div>
                }
              >
                <Projects />
              </Suspense>
            ),
          },
          {
            path: '/deployments',
            handle: {
              title: 'Deployments',
            },
            element: <Deployments />,
          },
          {
            path: '/settings',
            handle: {
              title: 'Settings',
            },
            element: (
              <Suspense
                fallback={
                  <div
                    role="status"
                    aria-live="polite"
                    className="mx-auto w-full max-w-6xl space-y-5"
                  >
                    <span className="sr-only">Loading settings</span>
                    <div className="h-14 w-52 animate-pulse rounded-lg bg-secondary" />
                    <div className="grid gap-5 lg:grid-cols-[210px_minmax(0,1fr)]">
                      <div className="h-52 animate-pulse rounded-xl bg-secondary" />
                      <div className="h-80 animate-pulse rounded-xl bg-secondary" />
                    </div>
                  </div>
                }
              >
                <Settings />
              </Suspense>
            ),
          },
          {
            path: '/help',
            handle: {
              title: 'Help & Support',
            },
            element: (
              <Suspense
                fallback={
                  <div
                    role="status"
                    aria-live="polite"
                    className="mx-auto w-full max-w-[1440px] space-y-5"
                  >
                    <span className="sr-only">Loading Help Center</span>
                    <div className="h-48 animate-pulse rounded-2xl bg-accent" />
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                      <div className="h-36 animate-pulse rounded-xl bg-secondary" />
                      <div className="h-36 animate-pulse rounded-xl bg-secondary" />
                      <div className="h-36 animate-pulse rounded-xl bg-secondary" />
                    </div>
                  </div>
                }
              >
                <HelpCenter />
              </Suspense>
            ),
          },
        ],
      },
    ],
  },
  {
    path: '*',
    element: <RootRedirect />,
    errorElement: <RouteErrorBoundary />,
  },
])

export const AppRoutes = () => {
  return <RouterProvider router={router} />
}
