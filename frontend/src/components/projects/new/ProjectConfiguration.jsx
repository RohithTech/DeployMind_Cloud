import { Link } from 'react-router-dom'
import { motion, useReducedMotion } from 'motion/react'
import {
  AlertCircle,
  ArrowLeft,
  FolderKanban,
  RefreshCw,
  Rocket,
} from 'lucide-react'
import { AdvancedBuildSettings } from '@/components/projects/new/AdvancedBuildSettings'
import { ProjectSummary } from '@/components/projects/new/ProjectSummary'
import { RepositorySettings } from '@/components/projects/new/RepositorySettings'
import { Button } from '@/components/ui/button'

export const ProjectConfiguration = ({
  file,
  analysisResult,
  projectName,
  onProjectNameChange,
  description,
  onDescriptionChange,
  visibility,
  onVisibilityChange,
  publicAcknowledged,
  onPublicAcknowledgedChange,
  buildConfigValues,
  buildConfigErrors,
  isBuildConfigModified,
  onBuildConfigChange,
  onResetBuildConfig,
  validationErrors,
  uploadError,
  isSubmitting = false,
  isCheckingExisting = false,
  reconciliationNote = null,
  onBackToAnalysis,
  onCreateProject,
  onRetryPreservedUpload,
  onCheckExistingProjects,
  onSelectZipAgain,
}) => {
  const prefersReducedMotion = useReducedMotion()
  const isStaticNoBuild =
    analysisResult?.projectType === 'static' &&
    (!analysisResult?.configuration?.buildCommand ||
      /^none(?:\s+required)?$/i.test(
        String(analysisResult.configuration.buildCommand).trim()
      ))

  const hasPreservedRetry = Boolean(
    uploadError?.repositoryPreserved && uploadError?.retryToken
  )

  return (
    <motion.div
      initial={prefersReducedMotion ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={
        prefersReducedMotion
          ? { duration: 0 }
          : { duration: 0.25, ease: [0.22, 1, 0.36, 1] }
      }
      className="space-y-5"
    >
      {/* Upload error / partial failure / uncertain outcome banner */}
      {uploadError ? (
        <section
          role="alert"
          className="rounded-xl border border-destructive/30 bg-red-50/60 p-4 sm:p-5"
        >
          <div className="flex items-start gap-3">
            <AlertCircle
              className="mt-0.5 size-5 shrink-0 text-destructive"
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1 space-y-2">
              <p className="text-sm font-semibold text-foreground">
                {uploadError.repositoryPreserved
                  ? 'Repository preserved — source upload did not complete'
                  : uploadError.uncertainOutcome
                    ? 'Project creation status could not be confirmed'
                    : 'Could not create project'}
              </p>
              <p className="break-words text-xs leading-relaxed text-muted-foreground">
                {uploadError.message}
              </p>

              {reconciliationNote ? (
                <p className="break-words rounded-lg border border-border bg-white px-3 py-2 text-xs text-foreground">
                  {reconciliationNote}
                </p>
              ) : null}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                {hasPreservedRetry && onRetryPreservedUpload ? (
                  <Button
                    type="button"
                    size="sm"
                    disabled={isSubmitting}
                    onClick={onRetryPreservedUpload}
                    className="h-8 gap-1.5 bg-primary text-primary-foreground hover:bg-primary-hover"
                  >
                    <RefreshCw className="size-3.5" aria-hidden="true" />
                    <span>Retry Upload to Preserved Repository</span>
                  </Button>
                ) : null}

                {uploadError.uncertainOutcome && onCheckExistingProjects ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={isCheckingExisting}
                    onClick={onCheckExistingProjects}
                    className="h-8 gap-1.5 bg-white"
                  >
                    <RefreshCw
                      className={
                        isCheckingExisting
                          ? 'size-3.5 animate-spin'
                          : 'size-3.5'
                      }
                      aria-hidden="true"
                    />
                    <span>Check Existing Projects</span>
                  </Button>
                ) : null}

                {uploadError.code === 'STAGED_UPLOAD_EXPIRED' &&
                onSelectZipAgain ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={onSelectZipAgain}
                    className="h-8 gap-1.5 bg-white"
                  >
                    <RefreshCw className="size-3.5" aria-hidden="true" />
                    <span>Select ZIP Again</span>
                  </Button>
                ) : null}

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  asChild
                  className="h-8 gap-1.5 bg-white"
                >
                  <Link to="/projects">
                    <FolderKanban className="size-3.5" aria-hidden="true" />
                    <span>View Projects</span>
                  </Link>
                </Button>
              </div>
            </div>
          </div>
        </section>
      ) : null}

      <ProjectSummary
        file={file}
        analysisResult={analysisResult}
        projectName={projectName}
        onProjectNameChange={onProjectNameChange}
        description={description}
        onDescriptionChange={onDescriptionChange}
        nameError={validationErrors?.name}
        descriptionError={validationErrors?.description}
        disabled={isSubmitting}
      />

      <RepositorySettings
        visibility={visibility}
        onVisibilityChange={onVisibilityChange}
        publicAcknowledged={publicAcknowledged}
        onPublicAcknowledgedChange={onPublicAcknowledgedChange}
        publicAckError={validationErrors?.publicAck}
        disabled={isSubmitting}
      />

      <AdvancedBuildSettings
        projectType={analysisResult?.projectType}
        isStaticNoBuild={isStaticNoBuild}
        values={buildConfigValues}
        errors={buildConfigErrors}
        isModified={isBuildConfigModified}
        onChange={onBuildConfigChange}
        onReset={onResetBuildConfig}
        disabled={isSubmitting}
      />

      {/* Action bar */}
      <div className="flex flex-col-reverse gap-3 rounded-xl border border-border bg-card p-4 shadow-[0_1px_2px_rgba(15,23,42,0.04)] sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <Button
          type="button"
          variant="outline"
          size="lg"
          disabled={isSubmitting}
          onClick={onBackToAnalysis}
          className="h-10 w-full gap-1.5 sm:w-auto sm:px-5"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          <span>Back to Review</span>
        </Button>

        <Button
          type="button"
          size="lg"
          disabled={isSubmitting || Boolean(uploadError?.uncertainOutcome)}
          onClick={onCreateProject}
          className="h-10 w-full gap-2 bg-primary px-6 text-primary-foreground hover:bg-primary-hover sm:w-auto"
        >
          <Rocket className="size-4" aria-hidden="true" />
          <span>Create Project</span>
        </Button>
      </div>
    </motion.div>
  )
}
