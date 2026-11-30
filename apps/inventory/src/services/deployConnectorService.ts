export interface GitHubConnectorStatus {
  configured: boolean;
  hasToken: boolean;
  repoSlug: string | null;
  branch: string;
  repoUrl: string | null;
}

export interface CloudflareConnectorStatus {
  configured: boolean;
  hasToken: boolean;
  accountIdMasked: string | null;
  workerName: string;
  customDomain: string;
}

export interface ConnectorsRuntimeStatus {
  github: GitHubConnectorStatus;
  cloudflare: CloudflareConnectorStatus;
  checkedAt: string;
}

export interface GitHubCommitSummary {
  sha: string;
  shortSha: string;
  message: string;
  author: string;
  date: string;
  url: string;
}

export interface GitHubWorkflowRunSummary {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  branch: string;
  event: string;
  commitSha: string;
  createdAt: string;
  updatedAt: string;
  url: string;
}

export interface GitHubOverviewResponse {
  repoSlug: string;
  defaultBranch: string;
  branch: string;
  private: boolean;
  repoUrl: string;
  commits: GitHubCommitSummary[];
  workflowRuns: GitHubWorkflowRunSummary[];
  checkedAt: string;
}

export interface GitHubPushResult {
  ok: boolean;
  repoSlug: string;
  branch: string;
  commitSha: string | null;
  pushedChanges: boolean;
  message: string;
}

export interface CloudflareDomainSummary {
  id: string;
  hostname: string;
  service: string;
  zoneName: string;
}

export interface CloudflareDeploymentSummary {
  id: string;
  createdOn: string;
  source: string;
  authorEmail: string | null;
}

export interface CloudflareOverviewResponse {
  accountIdMasked: string;
  workerName: string;
  tokenStatus: string;
  workerDeployed: boolean;
  workerModifiedOn: string | null;
  customDomains: CloudflareDomainSummary[];
  recentDeployments: CloudflareDeploymentSummary[];
  dashboardUrl: string;
  checkedAt: string;
}

export interface CloudflareDeployResult {
  ok: boolean;
  workerName: string;
  customDomain: string;
  summary: string;
  deployedAt: string;
}

async function requestConnector<T>(
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
  timeoutMs = 20_000
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(path, {
      method,
      credentials: 'include',
      headers: {
        Accept: 'application/json',
        ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
      },
      body: method === 'POST' && body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });

    if (!res.ok) {
      let message = `Connector request failed (${res.status})`;
      try {
        const errBody = (await res.json()) as { message?: string; error?: string };
        message = errBody.message || errBody.error || message;
      } catch {
        // Keep HTTP fallback
      }
      throw new Error(message);
    }

    return (await res.json()) as T;
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Connector request timed out. Please try again.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export const deployConnectorService = {
  getStatus(): Promise<ConnectorsRuntimeStatus> {
    return requestConnector<ConnectorsRuntimeStatus>('GET', '/api/connectors/status');
  },

  getGitHubOverview(): Promise<GitHubOverviewResponse> {
    return requestConnector<GitHubOverviewResponse>('GET', '/api/connectors/github/overview');
  },

  pushToGitHub(commitMessage?: string): Promise<GitHubPushResult> {
    return requestConnector<GitHubPushResult>(
      'POST',
      '/api/connectors/github/push',
      { commitMessage },
      60_000
    );
  },

  dispatchGitHubWorkflow(): Promise<{
    ok: true;
    repoSlug: string;
    branch: string;
    workflow: string;
  }> {
    return requestConnector('POST', '/api/connectors/github/dispatch-workflow', {});
  },

  getCloudflareOverview(): Promise<CloudflareOverviewResponse> {
    return requestConnector<CloudflareOverviewResponse>(
      'GET',
      '/api/connectors/cloudflare/overview'
    );
  },

  deployToCloudflare(): Promise<CloudflareDeployResult> {
    return requestConnector<CloudflareDeployResult>(
      'POST',
      '/api/connectors/cloudflare/deploy',
      {},
      150_000
    );
  },
};
