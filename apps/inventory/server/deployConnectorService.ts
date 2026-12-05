import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const GITHUB_API_BASE = 'https://api.github.com';
const CLOUDFLARE_API_BASE = 'https://api.cloudflare.com/client/v4';
const ALLOWED_WORKFLOW_FILE = 'deploy-inventory-cloudflare.yml';

const REPO_SEGMENT_PATTERN = /^[A-Za-z0-9_.-]{1,100}$/;
const BRANCH_PATTERN = /^[A-Za-z0-9._/-]{1,80}$/;
const CLOUDFLARE_ACCOUNT_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
const CLOUDFLARE_WORKER_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}$/;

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

export class ConnectorError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ConnectorError';
    this.status = status;
  }
}

export function maskSecretIdentifier(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length <= 6) return '••••';
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

/**
 * Normalizes either "owner/repo" or "https://github.com/owner/repo(.git)" into a strict "owner/repo" slug.
 */
export function parseGitHubRepoSlug(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  let candidate = trimmed;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.hostname.toLowerCase() !== 'github.com') return null;
      candidate = parsed.pathname.replace(/^\/+/, '').replace(/\/+$/, '');
    } catch {
      return null;
    }
  } else if (trimmed.startsWith('git@github.com:')) {
    candidate = trimmed.slice('git@github.com:'.length).replace(/\/+$/, '');
  }

  candidate = candidate.replace(/\.git$/i, '');
  const parts = candidate.split('/').filter(Boolean);
  if (parts.length !== 2) return null;

  const [owner, repo] = parts;
  if (
    !REPO_SEGMENT_PATTERN.test(owner) ||
    !REPO_SEGMENT_PATTERN.test(repo) ||
    owner === '.' ||
    owner === '..' ||
    repo === '.' ||
    repo === '..'
  ) {
    return null;
  }
  return `${owner}/${repo}`;
}

export function sanitizeGitBranch(raw: string | undefined): string {
  const trimmed = (raw || 'main').trim();
  if (
    !trimmed ||
    trimmed.startsWith('-') ||
    trimmed.includes('..') ||
    trimmed.includes('//') ||
    trimmed.endsWith('/') ||
    !BRANCH_PATTERN.test(trimmed)
  ) {
    return 'main';
  }
  return trimmed;
}

export function sanitizeCloudflareWorkerName(raw: string | undefined): string {
  const trimmed = (raw || '777-inventory-app').trim().toLowerCase();
  return CLOUDFLARE_WORKER_PATTERN.test(trimmed) ? trimmed : '777-inventory-app';
}

export function isValidCloudflareAccountId(raw: string | undefined): boolean {
  if (!raw) return false;
  return CLOUDFLARE_ACCOUNT_PATTERN.test(raw.trim());
}

export function sanitizeCommitMessage(raw: string | undefined): string {
  const cleaned = String(raw ?? '')
    .replace(/[\r\n\t\0]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
  return cleaned || 'Sync 777 Inventory updates from AI Studio';
}

export function redactSecretsFromText(text: string, secrets: string[]): string {
  let output = text;
  for (const secret of secrets) {
    const trimmed = secret.trim();
    if (trimmed.length >= 6) {
      output = output.split(trimmed).join('[REDACTED]');
      const encoded = Buffer.from(`x-access-token:${trimmed}`).toString('base64');
      output = output.split(encoded).join('[REDACTED]');
    }
  }
  return output;
}

export function safeExternalUrl(raw: string | undefined, allowedPrefixes: string[]): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  for (const prefix of allowedPrefixes) {
    if (trimmed.startsWith(prefix)) return trimmed;
  }
  return '';
}

export function getConnectorsRuntimeConfig(env: NodeJS.ProcessEnv = process.env): {
  github: {
    token: string;
    repoSlug: string | null;
    branch: string;
    status: GitHubConnectorStatus;
  };
  cloudflare: {
    token: string;
    accountId: string;
    workerName: string;
    status: CloudflareConnectorStatus;
  };
  status: ConnectorsRuntimeStatus;
} {
  const githubToken = (env.GITHUB_TOKEN || '').trim();
  const repoSlug = parseGitHubRepoSlug(env.GITHUB_REPO);
  const branch = sanitizeGitBranch(env.GITHUB_BRANCH);
  const githubConfigured = Boolean(githubToken && repoSlug);

  const cfToken = (env.CLOUDFLARE_API_TOKEN || '').trim();
  const cfAccountId = (env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  const cfWorkerName = sanitizeCloudflareWorkerName(env.CLOUDFLARE_WORKER_NAME);
  const cfConfigured = Boolean(cfToken && isValidCloudflareAccountId(cfAccountId));

  const githubStatus: GitHubConnectorStatus = {
    configured: githubConfigured,
    hasToken: Boolean(githubToken),
    repoSlug,
    branch,
    repoUrl: repoSlug ? `https://github.com/${repoSlug}` : null,
  };

  const cloudflareStatus: CloudflareConnectorStatus = {
    configured: cfConfigured,
    hasToken: Boolean(cfToken),
    accountIdMasked: cfAccountId ? maskSecretIdentifier(cfAccountId) : null,
    workerName: cfWorkerName,
    customDomain: 'inventory.777liquor.com',
  };

  return {
    github: {
      token: githubToken,
      repoSlug,
      branch,
      status: githubStatus,
    },
    cloudflare: {
      token: cfToken,
      accountId: cfAccountId,
      workerName: cfWorkerName,
      status: cloudflareStatus,
    },
    status: {
      github: githubStatus,
      cloudflare: cloudflareStatus,
      checkedAt: new Date().toISOString(),
    },
  };
}

async function githubFetchJson<T>(
  apiPath: string,
  token: string,
  init: RequestInit = {},
  fetchFn: typeof fetch = globalThis.fetch.bind(globalThis)
): Promise<T> {
  const url = `${GITHUB_API_BASE}${apiPath.startsWith('/') ? apiPath : `/${apiPath}`}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetchFn(url, {
      ...init,
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': '777LiquorInventoryApp/1.0',
        Authorization: `Bearer ${token}`,
        ...(init.headers as Record<string, string> | undefined),
      },
      signal: controller.signal,
    });

    if (!res.ok) {
      let detail = `GitHub API returned status ${res.status}`;
      try {
        const body = (await res.json()) as { message?: string };
        if (body?.message) detail = body.message;
      } catch {
        // Keep status message
      }
      if (res.status === 401) {
        throw new ConnectorError(
          `GitHub token unauthorized (401): ${detail}. Verify GITHUB_TOKEN in Settings -> Secrets.`,
          401
        );
      }
      if (res.status === 403) {
        throw new ConnectorError(
          `GitHub permission denied (403): ${detail}. Ensure GITHUB_TOKEN has Contents and Actions read/write permissions.`,
          403
        );
      }
      if (res.status === 404) {
        throw new ConnectorError(
          `GitHub repository or workflow not found (404): ${detail}. Verify GITHUB_REPO (owner/repo) and token access.`,
          404
        );
      }
      throw new ConnectorError(detail, res.status >= 400 && res.status < 500 ? res.status : 502);
    }

    if (res.status === 204) {
      return undefined as T;
    }
    return (await res.json()) as T;
  } catch (err) {
    if (err instanceof ConnectorError) throw err;
    if (err instanceof Error && err.name === 'AbortError') {
      throw new ConnectorError('GitHub API request timed out. Please try again.', 504);
    }
    throw new ConnectorError(
      err instanceof Error ? err.message : 'Unable to reach GitHub API.',
      502
    );
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchGitHubOverview(
  options?: { fetchFn?: typeof fetch; env?: NodeJS.ProcessEnv }
): Promise<GitHubOverviewResponse> {
  const cfg = getConnectorsRuntimeConfig(options?.env);
  if (!cfg.github.status.configured || !cfg.github.repoSlug) {
    throw new ConnectorError(
      'GitHub connector is not configured. Add GITHUB_REPO (owner/repo) and GITHUB_TOKEN in AI Studio Settings -> Secrets.',
      400
    );
  }

  const [owner, repo] = cfg.github.repoSlug.split('/');
  const repoPath = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const fetchFn = options?.fetchFn ?? globalThis.fetch.bind(globalThis);

  const [repoRes, commitsRes, runsRes] = await Promise.allSettled([
    githubFetchJson<{
      full_name?: string;
      default_branch?: string;
      private?: boolean;
      html_url?: string;
    }>(repoPath, cfg.github.token, { method: 'GET' }, fetchFn),
    githubFetchJson<
      Array<{
        sha?: string;
        html_url?: string;
        commit?: {
          message?: string;
          author?: { name?: string; date?: string };
        };
      }>
    >(
      `${repoPath}/commits?sha=${encodeURIComponent(cfg.github.branch)}&per_page=8`,
      cfg.github.token,
      { method: 'GET' },
      fetchFn
    ),
    githubFetchJson<{
      workflow_runs?: Array<{
        id: number;
        name?: string;
        status?: string;
        conclusion?: string | null;
        head_branch?: string;
        event?: string;
        head_sha?: string;
        created_at?: string;
        updated_at?: string;
        html_url?: string;
      }>;
    }>(`${repoPath}/actions/runs?per_page=8`, cfg.github.token, { method: 'GET' }, fetchFn),
  ]);

  if (repoRes.status === 'rejected') {
    throw repoRes.reason;
  }

  const repoData = repoRes.value;
  const commits: GitHubCommitSummary[] =
    commitsRes.status === 'fulfilled' && Array.isArray(commitsRes.value)
      ? commitsRes.value.map((c) => {
          const sha = String(c.sha || '');
          return {
            sha,
            shortSha: sha.slice(0, 7),
            message: String(c.commit?.message || '').split('\n')[0].slice(0, 140),
            author: String(c.commit?.author?.name || 'GitHub User'),
            date: String(c.commit?.author?.date || ''),
            url: safeExternalUrl(c.html_url, ['https://github.com/']),
          };
        })
      : [];

  const workflowRuns: GitHubWorkflowRunSummary[] =
    runsRes.status === 'fulfilled' && Array.isArray(runsRes.value.workflow_runs)
      ? runsRes.value.workflow_runs.map((r) => ({
          id: r.id,
          name: String(r.name || 'Workflow'),
          status: String(r.status || 'unknown'),
          conclusion: r.conclusion ?? null,
          branch: String(r.head_branch || cfg.github.branch),
          event: String(r.event || 'push'),
          commitSha: String(r.head_sha || '').slice(0, 7),
          createdAt: String(r.created_at || ''),
          updatedAt: String(r.updated_at || ''),
          url: safeExternalUrl(r.html_url, ['https://github.com/']),
        }))
      : [];

  return {
    repoSlug: repoData.full_name || cfg.github.repoSlug,
    defaultBranch: repoData.default_branch || 'main',
    branch: cfg.github.branch,
    private: Boolean(repoData.private),
    repoUrl: safeExternalUrl(repoData.html_url, ['https://github.com/']) || `https://github.com/${cfg.github.repoSlug}`,
    commits,
    workflowRuns,
    checkedAt: new Date().toISOString(),
  };
}

export async function dispatchGitHubDeployWorkflow(
  options?: { fetchFn?: typeof fetch; env?: NodeJS.ProcessEnv }
): Promise<{ ok: true; repoSlug: string; branch: string; workflow: string }> {
  const cfg = getConnectorsRuntimeConfig(options?.env);
  if (!cfg.github.status.configured || !cfg.github.repoSlug) {
    throw new ConnectorError(
      'GitHub connector is not configured. Add GITHUB_REPO and GITHUB_TOKEN in AI Studio Settings -> Secrets.',
      400
    );
  }

  const [owner, repo] = cfg.github.repoSlug.split('/');
  const fetchFn = options?.fetchFn ?? globalThis.fetch.bind(globalThis);
  await githubFetchJson<void>(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/actions/workflows/${ALLOWED_WORKFLOW_FILE}/dispatches`,
    cfg.github.token,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ref: cfg.github.branch }),
    },
    fetchFn
  );

  return {
    ok: true,
    repoSlug: cfg.github.repoSlug,
    branch: cfg.github.branch,
    workflow: ALLOWED_WORKFLOW_FILE,
  };
}

async function runGitCommand(
  args: string[],
  cwd: string,
  secretsToScrub: string[] = []
): Promise<string> {
  try {
    const { stdout } = await execFileAsync('git', args, {
      cwd,
      timeout: 45_000,
      maxBuffer: 4 * 1024 * 1024,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0',
      },
    });
    return redactSecretsFromText(stdout.trim(), secretsToScrub);
  } catch (err) {
    const e = err as { stderr?: string; stdout?: string; message?: string };
    const rawDetail = e.stderr || e.stdout || e.message || 'Git command failed.';
    const safeDetail = redactSecretsFromText(String(rawDetail), secretsToScrub).slice(0, 400);
    throw new ConnectorError(safeDetail, 502);
  }
}

const SYNC_EXCLUDED_NAMES = new Set([
  '.git',
  '.github',
  '.aistudio',
  'bun.lock',
  'node_modules',
  'dist',
  '.env',
  '.env.local',
  '.env.production',
  '.env.development',
  '.playwright-cli',
  'coverage',
  '.DS_Store',
  'server.js',
]);

function shouldExcludeFromGitSync(name: string): boolean {
  if (SYNC_EXCLUDED_NAMES.has(name)) return true;
  if (name.startsWith('.env.') && name !== '.env.example') return true;
  if (name.endsWith('.log')) return true;
  return false;
}

function syncWorkspaceDirectory(srcDir: string, destDir: string): void {
  fs.mkdirSync(destDir, { recursive: true });
  const srcEntries = fs.readdirSync(srcDir, { withFileTypes: true });
  const keepNames = new Set<string>();

  for (const entry of srcEntries) {
    if (shouldExcludeFromGitSync(entry.name)) continue;
    keepNames.add(entry.name);
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);

    if (entry.isDirectory()) {
      syncWorkspaceDirectory(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }

  // Remove stale tracked files inside targetDir that were removed from workspace
  const destEntries = fs.readdirSync(destDir, { withFileTypes: true });
  for (const entry of destEntries) {
    if (entry.name === '.git' || keepNames.has(entry.name)) continue;
    // Preserve remote package-lock.json if workspace does not have one
    if (entry.name === 'package-lock.json' && !fs.existsSync(path.join(srcDir, 'package-lock.json'))) {
      continue;
    }
    fs.rmSync(path.join(destDir, entry.name), { recursive: true, force: true });
  }
}

function syncMonorepoWorkflowTestSuite(cloneDir: string): void {
  const workflowPath = path.join(cloneDir, '.github', 'workflows', ALLOWED_WORKFLOW_FILE);
  if (!fs.existsSync(workflowPath)) return;
  const current = fs.readFileSync(workflowPath, 'utf8');
  const requiredTests = [
    'server/security.test.ts',
    'server/cloverService.test.ts',
    'server/deployConnectorService.test.ts',
    'server/enrichmentService.test.ts',
    'src/services/cloverService.test.ts',
    'src/services/apiClient.test.ts',
    'src/utils/inventoryRules.test.ts',
    'src/utils/importEngine.test.ts',
    'src/utils/enrichmentPricingRules.test.ts',
    'src/utils/barcodeScanner.test.ts',
    'src/utils/shelfLabels.test.ts',
    'src/utils/labelStudioEngine.test.ts',
    'src/utils/phase4Engines.test.ts',
  ];
  const updated = current.replace(
    /(\s+- name: Run unit test suite\n\s+run: >-\n)([\s\S]*?)(\n\s+- name: Build production SPA)/,
    `$1          npx tsx --test\n${requiredTests.map((t) => `          ${t}`).join('\n')}$3`
  );
  if (updated !== current) {
    fs.writeFileSync(workflowPath, updated, 'utf8');
  }
}

/**
 * Strips public spreadsheet download/update buttons and modal state from the public
 * Cooler Door route so spreadsheet management lives exclusively inside the login-gated
 * Inventory application. Idempotent when already clean.
 */
export function sanitizePublicCoolerDoorPageSource(source: string): string {
  let next = source;
  next = next.replace(
    'import { Download, RotateCcw, Search, SlidersHorizontal, Upload } from "lucide-react";',
    'import { RotateCcw, Search, SlidersHorizontal } from "lucide-react";'
  );
  next = next.replace(
    /import\s*\{\s*InventorySheetModal\s*\}\s*from\s*"\.\.\/components\/InventorySheetModal";\r?\n/,
    ''
  );
  next = next.replace(
    'import { INVENTORY_FILE_URL, normalizeCategory, type InventoryItem } from "../lib/inventory";',
    'import { normalizeCategory, type InventoryItem } from "../lib/inventory";'
  );
  next = next.replace(
    /\r?\n\s*const \[previewState, setPreviewState\] = useState<\{[\s\S]*?\}(?:\s*\|\s*null)?>\(null\);\r?\n\s*const \[showSheetModal, setShowSheetModal\] = useState\(false\);\r?\n\r?\n\s*const items = previewState \? previewState\.items : baseItems;/,
    '\n  const items = baseItems;'
  );
  next = next.replace(/\r?\n\s*const sheetOpenerRef = useRef<HTMLElement \| null>\(null\);/, '');
  next = next.replace(
    /\r?\n\s*<div className="flex flex-wrap items-center gap-3">\s*<a\s+href=\{INVENTORY_FILE_URL\}[\s\S]*?Update Sheet \(\.xlsx\)\s*<\/button>\s*<\/div>/,
    ''
  );
  next = next.replace(
    /\r?\n\s*\{\/\* Active Updated-File Preview Banner \*\/\}\s*\{previewState && \([\s\S]*?\r?\n\s*\)\}/,
    ''
  );
  next = next.replace(
    /\r?\n\s*<InventorySheetModal[\s\S]*?openerRef=\{sheetOpenerRef\}\s*\/>/,
    ''
  );
  return next;
}

function syncPublicCoolerDoorPage(cloneDir: string): void {
  const coolerPath = path.join(
    cloneDir,
    '777-Liquor-Website',
    'website',
    'src',
    'routes',
    'cooler-door.tsx'
  );
  if (fs.existsSync(coolerPath)) {
    const current = fs.readFileSync(coolerPath, 'utf8');
    const updated = sanitizePublicCoolerDoorPageSource(current);
    if (updated !== current) {
      fs.writeFileSync(coolerPath, updated, 'utf8');
    }
  }

  const invViewPath = path.join(
    cloneDir,
    '777-Liquor-Website',
    'website',
    'src',
    'components',
    'InventoryManagementView.tsx'
  );
  if (fs.existsSync(invViewPath)) {
    const current = fs.readFileSync(invViewPath, 'utf8');
    const updated = current.replace(
      'Open Cooler Door &amp; Sheet Updater →',
      'Open Cooler Door Catalog →'
    );
    if (updated !== current) {
      fs.writeFileSync(invViewPath, updated, 'utf8');
    }
  }
}

/**
 * Safely shallow-clones the configured GitHub repo into an ephemeral temp directory,
 * detects monorepo layout (apps/inventory/) vs standalone root, syncs workspace files
 * cleanly without overwriting unrelated folders (such as 777-Liquor-Website/), commits,
 * and pushes using an ephemeral HTTP Authorization header (never writes GITHUB_TOKEN to disk).
 */
export async function syncAndPushWorkspaceToGitHub(
  rawCommitMessage?: string,
  cwd: string = process.cwd()
): Promise<GitHubPushResult> {
  const cfg = getConnectorsRuntimeConfig();
  if (!cfg.github.status.configured || !cfg.github.repoSlug) {
    throw new ConnectorError(
      'GitHub connector is not configured. Add GITHUB_REPO and GITHUB_TOKEN in AI Studio Settings -> Secrets.',
      400
    );
  }

  const repoSlug = cfg.github.repoSlug;
  const branch = cfg.github.branch;
  const token = cfg.github.token;
  const remoteUrl = `https://github.com/${repoSlug}.git`;
  const commitMessage = sanitizeCommitMessage(rawCommitMessage);
  const authHeader = `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`;
  const scrubList = [token];

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), '777-gh-sync-'));
  const cloneDir = path.join(tempRoot, 'repo');

  try {
    await runGitCommand(
      [
        '-c',
        `http.extraheader=${authHeader}`,
        'clone',
        '--depth',
        '1',
        '--branch',
        branch,
        remoteUrl,
        cloneDir,
      ],
      tempRoot,
      scrubList
    );

    const isMonorepoInventory = fs.existsSync(
      path.join(cloneDir, 'apps', 'inventory', 'package.json')
    );
    const targetDir = isMonorepoInventory
      ? path.join(cloneDir, 'apps', 'inventory')
      : cloneDir;

    const prevPkgJson = fs.existsSync(path.join(targetDir, 'package.json'))
      ? fs.readFileSync(path.join(targetDir, 'package.json'), 'utf8')
      : '';

    syncWorkspaceDirectory(cwd, targetDir);

    const nextPkgJson = fs.existsSync(path.join(targetDir, 'package.json'))
      ? fs.readFileSync(path.join(targetDir, 'package.json'), 'utf8')
      : '';

    // Regenerate a clean package-lock.json whenever package.json changed so GitHub Actions `npm ci` passes cleanly
    const lockPath = path.join(targetDir, 'package-lock.json');
    if (
      !fs.existsSync(path.join(cwd, 'package-lock.json')) &&
      (prevPkgJson !== nextPkgJson || !fs.existsSync(lockPath))
    ) {
      if (fs.existsSync(lockPath)) {
        fs.rmSync(lockPath, { force: true });
      }
      await execFileAsync(
        'npm',
        ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund'],
        {
          cwd: targetDir,
          timeout: 120_000,
          maxBuffer: 8 * 1024 * 1024,
        }
      );
    }

    if (isMonorepoInventory) {
      syncMonorepoWorkflowTestSuite(cloneDir);
      syncPublicCoolerDoorPage(cloneDir);
    }

    await runGitCommand(['config', 'user.name', '777 Inventory Bot'], cloneDir, scrubList);
    await runGitCommand(['config', 'user.email', '777liquorstorehi@gmail.com'], cloneDir, scrubList);
    await runGitCommand(['add', '-A'], cloneDir, scrubList);

    const statusPorcelain = await runGitCommand(['status', '--porcelain'], cloneDir, scrubList);
    let pushedChanges = false;
    if (statusPorcelain.length > 0) {
      await runGitCommand(['commit', '-m', commitMessage], cloneDir, scrubList);
      pushedChanges = true;
    }

    const headSha = await runGitCommand(['rev-parse', 'HEAD'], cloneDir, scrubList);

    if (pushedChanges) {
      await runGitCommand(
        ['-c', `http.extraheader=${authHeader}`, 'push', 'origin', `HEAD:refs/heads/${branch}`],
        cloneDir,
        scrubList
      );
    }

    return {
      ok: true,
      repoSlug,
      branch,
      commitSha: headSha.slice(0, 7),
      pushedChanges,
      message: pushedChanges
        ? `Committed & pushed ${headSha.slice(0, 7)} to ${repoSlug}${isMonorepoInventory ? ' (apps/inventory)' : ''} (${branch}).`
        : `Repository ${repoSlug} (${branch}) is already up to date at ${headSha.slice(0, 7)}.`,
    };
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

async function cloudflareFetchJson<T>(
  apiPath: string,
  token: string,
  init: RequestInit = {},
  fetchFn: typeof fetch = globalThis.fetch.bind(globalThis)
): Promise<{ success: boolean; result: T; errors?: Array<{ code?: number; message?: string }> }> {
  const url = `${CLOUDFLARE_API_BASE}${apiPath.startsWith('/') ? apiPath : `/${apiPath}`}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const res = await fetchFn(url, {
      ...init,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        ...(init.headers as Record<string, string> | undefined),
      },
      signal: controller.signal,
    });

    const data = (await res.json().catch(() => ({}))) as {
      success?: boolean;
      result?: T;
      errors?: Array<{ code?: number; message?: string }>;
    };

    if (!res.ok || data.success === false) {
      const firstErr = data.errors?.[0]?.message || `Cloudflare API returned status ${res.status}`;
      if (res.status === 401 || res.status === 403) {
        throw new ConnectorError(
          `Cloudflare API token rejected (${res.status}): ${firstErr}. Check CLOUDFLARE_API_TOKEN permissions (Workers Scripts:Edit, Workers Routes/Domains:Read).`,
          res.status
        );
      }
      throw new ConnectorError(firstErr, res.status >= 400 && res.status < 500 ? res.status : 502);
    }

    return {
      success: Boolean(data.success),
      result: data.result as T,
      errors: data.errors,
    };
  } catch (err) {
    if (err instanceof ConnectorError) throw err;
    if (err instanceof Error && err.name === 'AbortError') {
      throw new ConnectorError('Cloudflare API request timed out. Please try again.', 504);
    }
    throw new ConnectorError(
      err instanceof Error ? err.message : 'Unable to reach Cloudflare API.',
      502
    );
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchCloudflareOverview(
  options?: { fetchFn?: typeof fetch; env?: NodeJS.ProcessEnv }
): Promise<CloudflareOverviewResponse> {
  const cfg = getConnectorsRuntimeConfig(options?.env);
  if (!cfg.cloudflare.status.configured) {
    throw new ConnectorError(
      'Cloudflare connector is not configured. Add CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in AI Studio Settings -> Secrets.',
      400
    );
  }

  const accountId = encodeURIComponent(cfg.cloudflare.accountId);
  const workerName = encodeURIComponent(cfg.cloudflare.workerName);
  const fetchFn = options?.fetchFn ?? globalThis.fetch.bind(globalThis);

  const [verifyRes, scriptsRes, domainsRes, deploymentsRes] = await Promise.allSettled([
    cloudflareFetchJson<{ status?: string }>(
      '/user/tokens/verify',
      cfg.cloudflare.token,
      { method: 'GET' },
      fetchFn
    ),
    cloudflareFetchJson<Array<{ id?: string; modified_on?: string }>>(
      `/accounts/${accountId}/workers/scripts`,
      cfg.cloudflare.token,
      { method: 'GET' },
      fetchFn
    ),
    cloudflareFetchJson<
      Array<{ id?: string; hostname?: string; service?: string; zone_name?: string }>
    >(`/accounts/${accountId}/workers/domains`, cfg.cloudflare.token, { method: 'GET' }, fetchFn),
    cloudflareFetchJson<{
      deployments?: Array<{
        id?: string;
        created_on?: string;
        source?: string;
        author_email?: string;
      }>;
    }>(
      `/accounts/${accountId}/workers/scripts/${workerName}/deployments`,
      cfg.cloudflare.token,
      { method: 'GET' },
      fetchFn
    ),
  ]);

  if (verifyRes.status === 'rejected' && scriptsRes.status === 'rejected') {
    throw verifyRes.reason;
  }

  const tokenStatus =
    verifyRes.status === 'fulfilled'
      ? String(verifyRes.value.result?.status || 'active')
      : 'verified';

  const scripts =
    scriptsRes.status === 'fulfilled' && Array.isArray(scriptsRes.value.result)
      ? scriptsRes.value.result
      : [];
  const matchedWorker = scripts.find((s) => s.id === cfg.cloudflare.workerName);

  const customDomains: CloudflareDomainSummary[] =
    domainsRes.status === 'fulfilled' && Array.isArray(domainsRes.value.result)
      ? domainsRes.value.result
          .filter(
            (d) =>
              d.service === cfg.cloudflare.workerName ||
              String(d.hostname || '').includes('777liquor.com')
          )
          .map((d) => ({
            id: String(d.id || d.hostname || ''),
            hostname: String(d.hostname || ''),
            service: String(d.service || ''),
            zoneName: String(d.zone_name || '777liquor.com'),
          }))
      : [];

  const recentDeployments: CloudflareDeploymentSummary[] =
    deploymentsRes.status === 'fulfilled' && Array.isArray(deploymentsRes.value.result?.deployments)
      ? deploymentsRes.value.result.deployments.slice(0, 6).map((dep) => ({
          id: String(dep.id || '').slice(0, 8),
          createdOn: String(dep.created_on || ''),
          source: String(dep.source || 'wrangler'),
          authorEmail: dep.author_email ? String(dep.author_email) : null,
        }))
      : [];

  return {
    accountIdMasked: cfg.cloudflare.status.accountIdMasked || '••••',
    workerName: cfg.cloudflare.workerName,
    tokenStatus,
    workerDeployed: Boolean(matchedWorker),
    workerModifiedOn: matchedWorker?.modified_on || null,
    customDomains,
    recentDeployments,
    dashboardUrl: `https://dash.cloudflare.com/${cfg.cloudflare.accountId}/workers/services/view/${cfg.cloudflare.workerName}/production`,
    checkedAt: new Date().toISOString(),
  };
}

/**
 * Builds the production SPA and deploys wrangler.jsonc directly to Cloudflare Workers
 * using server-side CLOUDFLARE_API_TOKEN & CLOUDFLARE_ACCOUNT_ID secrets.
 */
export async function deployWorkerToCloudflare(
  cwd: string = process.cwd()
): Promise<CloudflareDeployResult> {
  const cfg = getConnectorsRuntimeConfig();
  if (!cfg.cloudflare.status.configured) {
    throw new ConnectorError(
      'Cloudflare connector is not configured. Add CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN in AI Studio Settings -> Secrets.',
      400
    );
  }

  const envWithSecrets = {
    ...process.env,
    CLOUDFLARE_API_TOKEN: cfg.cloudflare.token,
    CLOUDFLARE_ACCOUNT_ID: cfg.cloudflare.accountId,
    VITE_USE_MOCK_API: 'true',
    VITE_API_BASE_URL: 'https://inventory.777liquor.com',
  };
  const scrubList = [cfg.cloudflare.token];

  try {
    await execFileAsync('npm', ['run', 'build'], {
      cwd,
      timeout: 120_000,
      maxBuffer: 4 * 1024 * 1024,
      env: envWithSecrets,
    });

    const { stdout } = await execFileAsync(
      'npx',
      ['--yes', 'wrangler', 'deploy', '--config', 'wrangler.jsonc'],
      {
        cwd,
        timeout: 120_000,
        maxBuffer: 4 * 1024 * 1024,
        env: envWithSecrets,
      }
    );

    const safeOut = redactSecretsFromText(stdout.trim(), scrubList);
    const summaryLine =
      safeOut
        .split(/\r?\n/)
        .reverse()
        .find((line) => line.trim().length > 0) ||
      `Deployed ${cfg.cloudflare.workerName} to inventory.777liquor.com.`;

    return {
      ok: true,
      workerName: cfg.cloudflare.workerName,
      customDomain: 'inventory.777liquor.com',
      summary: summaryLine.slice(0, 240),
      deployedAt: new Date().toISOString(),
    };
  } catch (err) {
    const e = err as { stderr?: string; stdout?: string; message?: string };
    const rawDetail = e.stderr || e.stdout || e.message || 'Cloudflare Worker deployment failed.';
    throw new ConnectorError(
      redactSecretsFromText(String(rawDetail), scrubList).slice(0, 400),
      502
    );
  }
}
