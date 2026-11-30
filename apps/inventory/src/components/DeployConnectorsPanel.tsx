import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  ExternalLink,
  GitBranch,
  GitCommitHorizontal,
  Globe,
  Play,
  RefreshCw,
  Rocket,
  ShieldCheck,
  UploadCloud,
  AlertCircle,
  Clock,
} from 'lucide-react';
import {
  CloudflareDeployResult,
  CloudflareOverviewResponse,
  ConnectorsRuntimeStatus,
  deployConnectorService,
  GitHubOverviewResponse,
  GitHubPushResult,
} from '../services/deployConnectorService';

interface DeployConnectorsPanelProps {
  onToast: (tone: 'success' | 'error', text: string) => void;
}

function isSafeHttpsLink(url: string | null | undefined, allowedHosts: string[]): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return null;
    if (!allowedHosts.includes(parsed.hostname.toLowerCase())) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function formatShortTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function workflowStatusTone(status: string, conclusion: string | null): string {
  if (conclusion === 'success') {
    return 'text-emerald-700 dark:text-emerald-400';
  }
  if (conclusion === 'failure' || conclusion === 'timed_out' || conclusion === 'cancelled') {
    return 'text-red-700 dark:text-red-400';
  }
  if (status === 'in_progress' || status === 'queued') {
    return 'text-amber-700 dark:text-amber-400';
  }
  return 'text-slate-600 dark:text-slate-400';
}

export function DeployConnectorsPanel({ onToast }: DeployConnectorsPanelProps) {
  const [status, setStatus] = useState<ConnectorsRuntimeStatus | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [statusError, setStatusError] = useState<string | null>(null);

  const [githubOverview, setGithubOverview] = useState<GitHubOverviewResponse | null>(null);
  const [loadingGitHub, setLoadingGitHub] = useState(false);
  const [githubError, setGithubError] = useState<string | null>(null);
  const [commitMessage, setCommitMessage] = useState('');
  const [pushingGitHub, setPushingGitHub] = useState(false);
  const [lastPushResult, setLastPushResult] = useState<GitHubPushResult | null>(null);
  const [dispatchingWorkflow, setDispatchingWorkflow] = useState(false);

  const [cloudflareOverview, setCloudflareOverview] = useState<CloudflareOverviewResponse | null>(
    null
  );
  const [loadingCloudflare, setLoadingCloudflare] = useState(false);
  const [cloudflareError, setCloudflareError] = useState<string | null>(null);
  const [deployingCloudflare, setDeployingCloudflare] = useState(false);
  const [lastDeployResult, setLastDeployResult] = useState<CloudflareDeployResult | null>(null);

  const loadStatus = useCallback(
    async (silent = false) => {
      setLoadingStatus(true);
      setStatusError(null);
      try {
        const nextStatus = await deployConnectorService.getStatus();
        setStatus(nextStatus);

        if (nextStatus.github.configured) {
          setLoadingGitHub(true);
          setGithubError(null);
          deployConnectorService
            .getGitHubOverview()
            .then(setGithubOverview)
            .catch((err) => {
              setGithubError(
                err instanceof Error ? err.message : 'Unable to load GitHub repository status.'
              );
            })
            .finally(() => setLoadingGitHub(false));
        } else {
          setGithubOverview(null);
          setGithubError(null);
        }

        if (nextStatus.cloudflare.configured) {
          setLoadingCloudflare(true);
          setCloudflareError(null);
          deployConnectorService
            .getCloudflareOverview()
            .then(setCloudflareOverview)
            .catch((err) => {
              setCloudflareError(
                err instanceof Error ? err.message : 'Unable to load Cloudflare Worker status.'
              );
            })
            .finally(() => setLoadingCloudflare(false));
        } else {
          setCloudflareOverview(null);
          setCloudflareError(null);
        }

        if (!silent) {
          onToast('success', 'Connector status refreshed.');
        }
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Unable to check GitHub and Cloudflare connectors.';
        setStatusError(message);
        if (!silent) {
          onToast('error', message);
        }
      } finally {
        setLoadingStatus(false);
      }
    },
    [onToast]
  );

  useEffect(() => {
    void loadStatus(true);
  }, [loadStatus]);

  const handleRefreshGitHub = async () => {
    setLoadingGitHub(true);
    setGithubError(null);
    try {
      const overview = await deployConnectorService.getGitHubOverview();
      setGithubOverview(overview);
      onToast('success', `Checked ${overview.repoSlug} (${overview.commits.length} recent commits).`);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to inspect GitHub repository and Actions.';
      setGithubError(message);
      onToast('error', message);
    } finally {
      setLoadingGitHub(false);
    }
  };

  const handlePushToGitHub = async () => {
    setPushingGitHub(true);
    setGithubError(null);
    try {
      const result = await deployConnectorService.pushToGitHub(commitMessage.trim() || undefined);
      setLastPushResult(result);
      setCommitMessage('');
      onToast('success', result.message);
      void handleRefreshGitHub();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to push workspace to GitHub.';
      setGithubError(message);
      onToast('error', message);
    } finally {
      setPushingGitHub(false);
    }
  };

  const handleDispatchWorkflow = async () => {
    setDispatchingWorkflow(true);
    setGithubError(null);
    try {
      const result = await deployConnectorService.dispatchGitHubWorkflow();
      onToast(
        'success',
        `Started ${result.workflow} on ${result.repoSlug} (${result.branch}). Refresh in a few seconds to view progress.`
      );
      setTimeout(() => {
        void deployConnectorService
          .getGitHubOverview()
          .then(setGithubOverview)
          .catch(() => {});
      }, 2500);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to start the GitHub Actions deploy workflow.';
      setGithubError(message);
      onToast('error', message);
    } finally {
      setDispatchingWorkflow(false);
    }
  };

  const handleRefreshCloudflare = async () => {
    setLoadingCloudflare(true);
    setCloudflareError(null);
    try {
      const overview = await deployConnectorService.getCloudflareOverview();
      setCloudflareOverview(overview);
      onToast('success', `Verified Cloudflare Worker ${overview.workerName}.`);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to inspect Cloudflare Worker status.';
      setCloudflareError(message);
      onToast('error', message);
    } finally {
      setLoadingCloudflare(false);
    }
  };

  const handleDeployCloudflare = async () => {
    setDeployingCloudflare(true);
    setCloudflareError(null);
    try {
      const result = await deployConnectorService.deployToCloudflare();
      setLastDeployResult(result);
      onToast('success', `Deployed ${result.workerName} to ${result.customDomain}.`);
      void handleRefreshCloudflare();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to deploy to Cloudflare Workers.';
      setCloudflareError(message);
      onToast('error', message);
    } finally {
      setDeployingCloudflare(false);
    }
  };

  const githubRepoHref = isSafeHttpsLink(githubOverview?.repoUrl ?? status?.github.repoUrl, [
    'github.com',
  ]);
  const cloudflareDashboardHref = isSafeHttpsLink(cloudflareOverview?.dashboardUrl, [
    'dash.cloudflare.com',
  ]);

  return (
    <section
      data-testid="connectors-panel"
      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-200 dark:divide-slate-800"
    >
      <div className="px-6 py-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex-1 min-w-[260px]">
          <h2 className="text-base font-display font-bold text-slate-900 dark:text-slate-100">
            GitHub &amp; Cloudflare Connectors
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Connect your GitHub repository and Cloudflare account through server-side secrets to push code, check workflows, and publish <span className="font-mono">inventory.777liquor.com</span>.
          </p>
        </div>
        <button
          type="button"
          data-testid="connectors-refresh-btn"
          disabled={loadingStatus}
          onClick={() => void loadStatus(false)}
          className="h-9 px-3.5 shrink-0 inline-flex items-center gap-2 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${loadingStatus ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>{loadingStatus ? 'Checking…' : 'Refresh Connectors'}</span>
        </button>
      </div>

      {statusError && (
        <div className="px-6 py-3 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{statusError}</span>
        </div>
      )}

      {/* GitHub Repository & Actions Connector */}
      <div className="px-6 py-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 p-2 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200">
              <GitBranch className="w-4 h-4" aria-hidden="true" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  GitHub Repository &amp; Actions
                </h3>
                <span
                  data-testid="github-connector-status"
                  className={`text-xs font-semibold ${
                    status?.github.configured
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-amber-700 dark:text-amber-400'
                  }`}
                >
                  {loadingStatus && !status
                    ? 'Checking…'
                    : status?.github.configured
                      ? `Connected (${status.github.repoSlug} · ${status.github.branch})`
                      : 'Awaiting Server Secrets'}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Attach your main website repository to push updates directly and monitor GitHub Actions deploys.
              </p>
            </div>
          </div>

          {githubRepoHref && (
            <a
              href={githubRepoHref}
              target="_blank"
              rel="noopener noreferrer"
              className="h-8 px-3 inline-flex items-center gap-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <span>Open Repo</span>
              <ExternalLink className="w-3 h-3" aria-hidden="true" />
            </a>
          )}
        </div>

        {!status?.github.configured ? (
          <div className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-4 space-y-2.5 text-xs">
            <div className="flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-200">
              <ShieldCheck className="w-4 h-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
              <span>3-Step Setup (Stored Safely in Server Secrets)</span>
            </div>
            <ol className="list-decimal pl-5 space-y-1.5 text-slate-600 dark:text-slate-400">
              <li>
                Open <span className="font-semibold text-slate-800 dark:text-slate-200">Settings → Secrets</span> in your workspace panel.
              </li>
              <li>
                Add <span className="font-mono text-slate-900 dark:text-slate-100">GITHUB_REPO</span> (for example <span className="font-mono">your-org/777liquor</span>) and{' '}
                <span className="font-mono text-slate-900 dark:text-slate-100">GITHUB_TOKEN</span> (GitHub Personal Access Token with Contents + Actions + Workflows write access).
              </li>
              <li>
                Optional: set <span className="font-mono text-slate-900 dark:text-slate-100">GITHUB_BRANCH</span> (defaults to <span className="font-mono">main</span>), then click <span className="font-semibold text-slate-800 dark:text-slate-200">Refresh Connectors</span> above.
              </li>
            </ol>
            {status?.github.repoSlug && !status.github.hasToken && (
              <p className="text-[11px] text-amber-700 dark:text-amber-400">
                Repository <span className="font-mono">{status.github.repoSlug}</span> is set, but <span className="font-mono">GITHUB_TOKEN</span> is still missing.
              </p>
            )}
            {!status?.github.repoSlug && status?.github.hasToken && (
              <p className="text-[11px] text-amber-700 dark:text-amber-400">
                <span className="font-mono">GITHUB_TOKEN</span> is set, but <span className="font-mono">GITHUB_REPO</span> is still missing.
              </p>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2.5">
              <input
                type="text"
                value={commitMessage}
                onChange={(e) => setCommitMessage(e.target.value)}
                maxLength={140}
                placeholder="Commit message (optional, e.g. Update inventory labels)"
                aria-label="GitHub commit message"
                className="flex-1 min-w-[220px] h-9 px-3 text-xs rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/40"
              />
              <button
                type="button"
                disabled={pushingGitHub}
                onClick={() => void handlePushToGitHub()}
                className="h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-semibold rounded-md bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-white disabled:opacity-50 transition-colors cursor-pointer"
              >
                <UploadCloud className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{pushingGitHub ? 'Pushing…' : 'Push Workspace to GitHub'}</span>
              </button>
              <button
                type="button"
                disabled={dispatchingWorkflow}
                onClick={() => void handleDispatchWorkflow()}
                className="h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{dispatchingWorkflow ? 'Starting…' : 'Run Deploy Workflow'}</span>
              </button>
              <button
                type="button"
                disabled={loadingGitHub}
                onClick={() => void handleRefreshGitHub()}
                className="h-9 px-3 inline-flex items-center gap-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${loadingGitHub ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>Check Repo &amp; Actions</span>
              </button>
            </div>

            {lastPushResult && (
              <div className="px-3.5 py-2.5 rounded-md bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>
                  {lastPushResult.message}
                  {lastPushResult.commitSha ? ` (${lastPushResult.commitSha})` : ''}
                </span>
              </div>
            )}

            {githubError && (
              <div className="px-3.5 py-2.5 rounded-md bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{githubError}</span>
              </div>
            )}

            {githubOverview && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
                <div className="rounded-md border border-slate-200 dark:border-slate-800 overflow-hidden">
                  <div className="px-3.5 py-2 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 font-semibold text-slate-700 dark:text-slate-300 flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5">
                      <GitCommitHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                      Recent Commits ({githubOverview.branch})
                    </span>
                    <span className="font-mono text-[11px] font-normal text-slate-500">
                      {githubOverview.private ? 'Private' : 'Public'}
                    </span>
                  </div>
                  <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-52 overflow-y-auto">
                    {githubOverview.commits.length === 0 ? (
                      <div className="px-3.5 py-4 text-slate-500 dark:text-slate-400">
                        No commits found on this branch yet.
                      </div>
                    ) : (
                      githubOverview.commits.map((commit) => {
                        const commitHref = isSafeHttpsLink(commit.url, ['github.com']);
                        return (
                          <div key={commit.sha} className="px-3.5 py-2 flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-slate-900 dark:text-slate-100 font-medium truncate">
                                {commit.message}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                {commit.author} · {formatShortTime(commit.date)}
                              </div>
                            </div>
                            {commitHref ? (
                              <a
                                href={commitHref}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="font-mono text-[11px] text-blue-700 dark:text-blue-400 hover:underline shrink-0"
                              >
                                {commit.shortSha}
                              </a>
                            ) : (
                              <span className="font-mono text-[11px] text-slate-500 shrink-0">
                                {commit.shortSha}
                              </span>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>

                <div className="rounded-md border border-slate-200 dark:border-slate-800 overflow-hidden">
                  <div className="px-3.5 py-2 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 font-semibold text-slate-700 dark:text-slate-300 flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                      GitHub Actions Runs
                    </span>
                    <span className="text-[11px] font-normal text-slate-500">
                      Updated {formatShortTime(githubOverview.checkedAt)}
                    </span>
                  </div>
                  <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-52 overflow-y-auto">
                    {githubOverview.workflowRuns.length === 0 ? (
                      <div className="px-3.5 py-4 text-slate-500 dark:text-slate-400">
                        No Actions runs recorded yet.
                      </div>
                    ) : (
                      githubOverview.workflowRuns.map((run) => {
                        const runHref = isSafeHttpsLink(run.url, ['github.com']);
                        return (
                          <div key={run.id} className="px-3.5 py-2 flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-slate-900 dark:text-slate-100 font-medium truncate">
                                {run.name}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                {run.branch} · {run.commitSha || '—'} · {formatShortTime(run.updatedAt)}
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span
                                className={`text-[11px] font-semibold capitalize ${workflowStatusTone(
                                  run.status,
                                  run.conclusion
                                )}`}
                              >
                                {run.conclusion || run.status}
                              </span>
                              {runHref && (
                                <a
                                  href={runHref}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  aria-label={`Open ${run.name} run on GitHub`}
                                  className="text-slate-500 hover:text-blue-600 dark:hover:text-blue-400"
                                >
                                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                                </a>
                              )}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Cloudflare Workers Connector */}
      <div className="px-6 py-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 p-2 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200">
              <Cloud className="w-4 h-4" aria-hidden="true" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Cloudflare Workers Hosting
                </h3>
                <span
                  data-testid="cloudflare-connector-status"
                  className={`text-xs font-semibold ${
                    status?.cloudflare.configured
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-amber-700 dark:text-amber-400'
                  }`}
                >
                  {loadingStatus && !status
                    ? 'Checking…'
                    : status?.cloudflare.configured
                      ? `Connected (${status.cloudflare.workerName} · ${status.cloudflare.accountIdMasked})`
                      : 'Awaiting Server Secrets'}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Verify your Cloudflare Worker, custom domain <span className="font-mono">{status?.cloudflare.customDomain ?? 'inventory.777liquor.com'}</span>, and deploy live builds with one click.
              </p>
            </div>
          </div>

          {cloudflareDashboardHref && (
            <a
              href={cloudflareDashboardHref}
              target="_blank"
              rel="noopener noreferrer"
              className="h-8 px-3 inline-flex items-center gap-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <span>Cloudflare Dashboard</span>
              <ExternalLink className="w-3 h-3" aria-hidden="true" />
            </a>
          )}
        </div>

        {!status?.cloudflare.configured ? (
          <div className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-4 space-y-2.5 text-xs">
            <div className="flex items-center gap-2 font-semibold text-slate-800 dark:text-slate-200">
              <ShieldCheck className="w-4 h-4 text-blue-600 dark:text-blue-400" aria-hidden="true" />
              <span>3-Step Setup (Stored Safely in Server Secrets)</span>
            </div>
            <ol className="list-decimal pl-5 space-y-1.5 text-slate-600 dark:text-slate-400">
              <li>
                Open <span className="font-semibold text-slate-800 dark:text-slate-200">Settings → Secrets</span> in your workspace panel.
              </li>
              <li>
                Add <span className="font-mono text-slate-900 dark:text-slate-100">CLOUDFLARE_ACCOUNT_ID</span> and{' '}
                <span className="font-mono text-slate-900 dark:text-slate-100">CLOUDFLARE_API_TOKEN</span> (Cloudflare API token with Workers Scripts Edit + Workers Routes/Domains permissions).
              </li>
              <li>
                Optional: set <span className="font-mono text-slate-900 dark:text-slate-100">CLOUDFLARE_WORKER_NAME</span> (defaults to <span className="font-mono">777-inventory-app</span>), then click <span className="font-semibold text-slate-800 dark:text-slate-200">Refresh Connectors</span> above.
              </li>
            </ol>
            {status?.cloudflare.accountIdMasked && !status.cloudflare.hasToken && (
              <p className="text-[11px] text-amber-700 dark:text-amber-400">
                Account <span className="font-mono">{status.cloudflare.accountIdMasked}</span> is set, but <span className="font-mono">CLOUDFLARE_API_TOKEN</span> is still missing.
              </p>
            )}
            {!status?.cloudflare.accountIdMasked && status?.cloudflare.hasToken && (
              <p className="text-[11px] text-amber-700 dark:text-amber-400">
                <span className="font-mono">CLOUDFLARE_API_TOKEN</span> is set, but <span className="font-mono">CLOUDFLARE_ACCOUNT_ID</span> is still missing.
              </p>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={deployingCloudflare}
                onClick={() => void handleDeployCloudflare()}
                className="h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-semibold rounded-md bg-blue-700 hover:bg-blue-800 dark:bg-blue-600 dark:hover:bg-blue-500 text-white disabled:opacity-50 transition-colors cursor-pointer"
              >
                <Rocket className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {deployingCloudflare ? 'Building & Deploying…' : 'Build & Deploy to Cloudflare'}
                </span>
              </button>
              <button
                type="button"
                disabled={loadingCloudflare}
                onClick={() => void handleRefreshCloudflare()}
                className="h-9 px-3 inline-flex items-center gap-1.5 text-xs font-medium rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${loadingCloudflare ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>Check Worker &amp; Domains</span>
              </button>
            </div>

            {lastDeployResult && (
              <div className="px-3.5 py-2.5 rounded-md bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>
                  Deployed <span className="font-mono">{lastDeployResult.workerName}</span> to{' '}
                  <span className="font-mono">{lastDeployResult.customDomain}</span> ({formatShortTime(lastDeployResult.deployedAt)}).
                </span>
              </div>
            )}

            {cloudflareError && (
              <div className="px-3.5 py-2.5 rounded-md bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{cloudflareError}</span>
              </div>
            )}

            {cloudflareOverview && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
                <div className="rounded-md border border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5">
                  <div className="font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                    <Globe className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Worker &amp; Custom Domains</span>
                  </div>
                  <dl className="grid grid-cols-2 gap-2 text-[11px]">
                    <div>
                      <dt className="text-slate-500 dark:text-slate-400">API Token</dt>
                      <dd className="font-semibold text-emerald-700 dark:text-emerald-400 capitalize">
                        {cloudflareOverview.tokenStatus}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-slate-500 dark:text-slate-400">Worker Script</dt>
                      <dd className="font-semibold text-slate-900 dark:text-slate-100">
                        {cloudflareOverview.workerDeployed
                          ? `Live (${formatShortTime(cloudflareOverview.workerModifiedOn)})`
                          : 'Not deployed yet'}
                      </dd>
                    </div>
                  </dl>
                  <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1">
                    <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Attached Custom Domains
                    </div>
                    {cloudflareOverview.customDomains.length === 0 ? (
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        No custom domain attached yet. Deploy once to bind <span className="font-mono">inventory.777liquor.com</span>.
                      </div>
                    ) : (
                      cloudflareOverview.customDomains.map((domain) => (
                        <div
                          key={domain.id || domain.hostname}
                          className="flex items-center justify-between text-[11px]"
                        >
                          <span className="font-mono text-slate-900 dark:text-slate-100">
                            {domain.hostname}
                          </span>
                          <span className="text-slate-500 dark:text-slate-400">
                            {domain.zoneName || domain.service}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <div className="rounded-md border border-slate-200 dark:border-slate-800 overflow-hidden">
                  <div className="px-3.5 py-2 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 font-semibold text-slate-700 dark:text-slate-300 flex items-center justify-between">
                    <span>Recent Deployments</span>
                    <span className="text-[11px] font-normal text-slate-500">
                      {cloudflareOverview.accountIdMasked}
                    </span>
                  </div>
                  <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-44 overflow-y-auto">
                    {cloudflareOverview.recentDeployments.length === 0 ? (
                      <div className="px-3.5 py-4 text-slate-500 dark:text-slate-400">
                        No Worker deployments recorded yet.
                      </div>
                    ) : (
                      cloudflareOverview.recentDeployments.map((dep) => (
                        <div key={dep.id} className="px-3.5 py-2 flex items-center justify-between gap-2">
                          <div>
                            <div className="font-mono text-[11px] text-slate-900 dark:text-slate-100">
                              {dep.id.slice(0, 12)}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {dep.source}
                              {dep.authorEmail ? ` · ${dep.authorEmail}` : ''}
                            </div>
                          </div>
                          <span className="text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                            {formatShortTime(dep.createdOn)}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
