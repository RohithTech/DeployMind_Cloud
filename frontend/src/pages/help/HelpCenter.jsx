import { useEffect, useState } from 'react'
import { ArrowRight, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import { HelpCategoryCard } from '@/components/help/HelpCategoryCard'
import { HelpSearch } from '@/components/help/HelpSearch'
import { FrequentlyAskedQuestions } from '@/components/help/FrequentlyAskedQuestions'
import { FrameworkCompatibility } from '@/components/help/FrameworkCompatibility'
import { GettingStartedGuide } from '@/components/help/GettingStartedGuide'
import { TroubleshootingGuide } from '@/components/help/TroubleshootingGuide'
import { ZipPreparationGuide } from '@/components/help/ZipPreparationGuide'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import {
  ACCOUNT_SECURITY_GUIDE,
  HELP_CATEGORIES,
  HELP_FAQ_ITEMS,
  HELP_SEARCH_ITEMS,
} from '@/constants/helpContent'
import helpBannerIllustration from '@/assets/illustrations/help/help-banner.svg'

const GUIDE_TITLES = {
  'getting-started': 'Publish my first site',
  'preparing-project': 'Prepare a ZIP',
  'supported-technologies': 'Supported projects',
  'hosting-deployment': 'Choose a host',
  troubleshooting: 'Fix an error',
  'account-security': 'Account & security',
  questions: 'All questions',
}

const getGuideForTarget = (targetId) => {
  if (HELP_CATEGORIES.some((category) => category.id === targetId)) {
    return targetId
  }
  if (targetId.startsWith('framework-')) return 'supported-technologies'
  if (targetId.startsWith('troubleshooting-')) return 'troubleshooting'
  if (targetId.startsWith('faq-')) return 'questions'

  const searchItem = HELP_SEARCH_ITEMS.find((item) => item.targetId === targetId)
  if (!searchItem) return null
  if (searchItem.category === 'Getting Started') return 'getting-started'
  if (searchItem.category === 'Preparing Your Project') return 'preparing-project'
  if (searchItem.category === 'Supported Technologies') {
    return 'supported-technologies'
  }
  if (searchItem.category === 'Hosting and Deployment') {
    return 'hosting-deployment'
  }
  if (searchItem.category === 'Troubleshooting') return 'troubleshooting'
  if (searchItem.category === 'Account and Security') return 'account-security'
  return null
}

const GUIDE_TARGETS = {
  'getting-started': 'getting-started-step-1',
  'preparing-project': 'zip-example-heading',
  'hosting-deployment': 'host-details',
  'account-security': 'account-sign-in',
  'guide-getting-started': 'getting-started-step-1',
  'guide-zip-preparation': 'zip-example-heading',
  'guide-hosting': 'host-details',
  'guide-account-security': 'account-sign-in',
}

const AccountSecurityGuide = () => (
  <div className="grid gap-3 sm:grid-cols-2">
    {ACCOUNT_SECURITY_GUIDE.map((item, index) => (
      <article
        key={item.title}
        id={index === 0 ? 'account-sign-in' : undefined}
        className="min-w-0 rounded-xl border border-border bg-card p-4"
      >
        <h3 className="font-semibold text-foreground">{item.title}</h3>
        <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
          {item.text}
        </p>
        {item.links.length > 0 ? (
          <div className="mt-3 flex flex-wrap gap-2">
            {item.links.map((link) => (
              <Button
                key={`${item.title}-${link.to}`}
                asChild
                variant="outline"
                size="sm"
                className="min-h-10 gap-1.5"
              >
                <Link to={link.to}>
                  <span>{link.label}</span>
                  <ArrowRight className="size-3.5" aria-hidden="true" />
                </Link>
              </Button>
            ))}
          </div>
        ) : null}
      </article>
    ))}
  </div>
)

export const HelpCenter = () => {
  const [activeGuide, setActiveGuide] = useState(null)
  const [focusTargetId, setFocusTargetId] = useState(null)

  const openGuide = (targetId) => {
    const guide = getGuideForTarget(targetId)
    if (!guide) return
    setFocusTargetId(GUIDE_TARGETS[targetId] || targetId)
    setActiveGuide(guide)
  }

  useEffect(() => {
    if (!activeGuide || !focusTargetId) return
    const target = document.getElementById(focusTargetId)
    if (!target) return
    if (target instanceof HTMLDetailsElement) target.open = true
    target.scrollIntoView({ block: 'center' })
  }, [activeGuide, focusTargetId])

  const handleOpenChange = (isOpen) => {
    if (isOpen) return
    setActiveGuide(null)
    setFocusTargetId(null)
  }

  const activeTitle = GUIDE_TITLES[activeGuide] || 'Help'

  return (
    <div className="mx-auto w-full max-w-[1440px] space-y-5 pb-3 sm:space-y-6">
      <section
        aria-labelledby="help-center-heading"
        className="relative z-20 isolate flex min-h-40 items-center rounded-2xl border border-primary/20 bg-accent/60 px-5 py-6 sm:min-h-44 sm:px-8 lg:px-9"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-0 hidden w-[44%] items-center justify-center opacity-90 xl:flex"
        >
          <img
            src={helpBannerIllustration}
            alt=""
            className="h-full max-h-44 w-full object-contain object-right"
          />
        </div>
        <div className="relative z-10 w-full max-w-[560px]">
          <h1
            id="help-center-heading"
            className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl"
          >
            How can we help?
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Guides for uploading projects, configuring builds, and deploying to the cloud.
          </p>
          <div className="mt-4 max-w-[540px]">
            <HelpSearch onSelectResult={openGuide} />
          </div>
        </div>
      </section>

      <section aria-labelledby="help-categories-heading">
        <div className="mb-3">
          <h2
            id="help-categories-heading"
            className="text-xl font-bold tracking-tight text-foreground"
          >
            Browse topics
          </h2>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {HELP_CATEGORIES.map((category) => (
            <HelpCategoryCard
              key={category.id}
              category={category}
              onSelect={openGuide}
            />
          ))}
        </div>
      </section>

      <section aria-labelledby="popular-questions-heading">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2
            id="popular-questions-heading"
            className="text-xl font-bold tracking-tight text-foreground"
          >
            Quick answers
          </h2>
          <button
            type="button"
            onClick={() => {
              setFocusTargetId(null)
              setActiveGuide('questions')
            }}
            className="inline-flex min-h-10 items-center gap-1 rounded-md px-2 text-sm font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            All {HELP_FAQ_ITEMS.length} questions
            <ArrowRight className="size-4" aria-hidden="true" />
          </button>
        </div>
        <FrequentlyAskedQuestions popularOnly />
      </section>

      <Sheet open={Boolean(activeGuide)} onOpenChange={handleOpenChange}>
        <SheetContent
          side="right"
          showCloseButton={false}
          className="!inset-y-0 !right-0 !h-dvh !w-full !max-w-none gap-0 border-l border-border bg-background p-0 data-[side=right]:sm:!max-w-[640px]"
        >
          <SheetHeader className="sticky top-0 z-10 flex min-h-16 shrink-0 flex-row items-center justify-between gap-3 border-b border-border bg-card px-4 py-3 sm:px-6">
            <div className="min-w-0">
              <SheetTitle className="truncate text-lg font-semibold">
                {activeTitle}
              </SheetTitle>
              <SheetDescription className="sr-only">
                Help guide and related information
              </SheetDescription>
            </div>
            <SheetClose asChild>
              <Button
                type="button"
                variant="outline"
                className="min-h-11 shrink-0 gap-2 px-3"
              >
                <X className="size-4" aria-hidden="true" />
                <span>Close</span>
              </Button>
            </SheetClose>
          </SheetHeader>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-5 sm:px-6 sm:py-6">
            {activeGuide === 'getting-started' ? <GettingStartedGuide /> : null}
            {activeGuide === 'preparing-project' ? <ZipPreparationGuide /> : null}
            {activeGuide === 'supported-technologies' ? (
              <FrameworkCompatibility focusTargetId={focusTargetId} />
            ) : null}
            {activeGuide === 'hosting-deployment' ? (
              <FrameworkCompatibility
                focusTargetId={focusTargetId}
                showCompatibility={false}
              />
            ) : null}
            {activeGuide === 'troubleshooting' ? (
              <TroubleshootingGuide focusTargetId={focusTargetId} />
            ) : null}
            {activeGuide === 'account-security' ? <AccountSecurityGuide /> : null}
            {activeGuide === 'questions' ? (
              <FrequentlyAskedQuestions focusTargetId={focusTargetId} />
            ) : null}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  )
}
