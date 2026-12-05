import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fetchCloudflareOverview,
  fetchGitHubOverview,
  getConnectorsRuntimeConfig,
  isValidCloudflareAccountId,
  parseGitHubRepoSlug,
  redactSecretsFromText,
  sanitizeCloudflareWorkerName,
  sanitizeCommitMessage,
  sanitizeGitBranch,
  sanitizePublicCoolerDoorPageSource,
} from './deployConnectorService.ts';

test('parseGitHubRepoSlug normalizes owner/repo, HTTPS URLs, and SSH URLs while blocking invalid hosts or traversal', () => {
  assert.equal(parseGitHubRepoSlug('777liquor/777liquor.com_inventory_page'), '777liquor/777liquor.com_inventory_page');
  assert.equal(
    parseGitHubRepoSlug('https://github.com/777liquor/777liquor.com_inventory_page.git'),
    '777liquor/777liquor.com_inventory_page'
  );
  assert.equal(
    parseGitHubRepoSlug('git@github.com:777liquor/777liquor.com_inventory_page.git'),
    '777liquor/777liquor.com_inventory_page'
  );
  assert.equal(parseGitHubRepoSlug('https://evil.example.com/a/b'), null);
  assert.equal(parseGitHubRepoSlug('../etc/passwd'), null);
  assert.equal(parseGitHubRepoSlug('only-one-segment'), null);
});

test('sanitizeGitBranch, sanitizeCloudflareWorkerName, isValidCloudflareAccountId, and sanitizeCommitMessage enforce safe values', () => {
  assert.equal(sanitizeGitBranch('main'), 'main');
  assert.equal(sanitizeGitBranch('release/v1.2'), 'release/v1.2');
  assert.equal(sanitizeGitBranch('--upload-pack=evil'), 'main');
  assert.equal(sanitizeGitBranch('feat..bad'), 'main');

  assert.equal(sanitizeCloudflareWorkerName('777-inventory-app'), '777-inventory-app');
  assert.equal(sanitizeCloudflareWorkerName('BAD;rm -rf /'), '777-inventory-app');

  assert.equal(isValidCloudflareAccountId('a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4'), true);
  assert.equal(isValidCloudflareAccountId('short'), false);
  assert.equal(isValidCloudflareAccountId('../bad'), false);

  assert.equal(sanitizeCommitMessage('Fix Clover\n\rAPI\tbridge'), 'Fix Clover API bridge');
  assert.equal(sanitizeCommitMessage('   '), 'Sync 777 Inventory updates from AI Studio');
});

test('redactSecretsFromText strips raw and base64-encoded GitHub tokens from logs', () => {
  const secret = 'ghp_exampleSuperSecretToken123456';
  const b64 = Buffer.from(`x-access-token:${secret}`).toString('base64');
  const rawLog = `fatal: auth failed for ${secret} header basic ${b64}`;
  const scrubbed = redactSecretsFromText(rawLog, [secret]);
  assert.ok(!scrubbed.includes(secret));
  assert.ok(!scrubbed.includes(b64));
  assert.ok(scrubbed.includes('[REDACTED]'));
});

test('getConnectorsRuntimeConfig reports configured flags and masks Cloudflare account IDs without exposing tokens', () => {
  const cfg = getConnectorsRuntimeConfig({
    GITHUB_REPO: 'https://github.com/777liquor/777-inventory.git',
    GITHUB_BRANCH: 'main',
    GITHUB_TOKEN: 'ghp_testtoken123456',
    CLOUDFLARE_ACCOUNT_ID: '1234567890abcdef1234567890abcdef',
    CLOUDFLARE_API_TOKEN: 'cf_testtoken123456',
    CLOUDFLARE_WORKER_NAME: '777-inventory-app',
  });

  assert.equal(cfg.status.github.configured, true);
  assert.equal(cfg.status.github.repoSlug, '777liquor/777-inventory');
  assert.equal(cfg.status.cloudflare.configured, true);
  assert.equal(cfg.status.cloudflare.accountIdMasked, '1234••••cdef');
  assert.equal(JSON.stringify(cfg.status).includes('ghp_testtoken123456'), false);
  assert.equal(JSON.stringify(cfg.status).includes('cf_testtoken123456'), false);
});

test('fetchGitHubOverview and fetchCloudflareOverview map live REST responses accurately', async () => {
  const env: NodeJS.ProcessEnv = {
    GITHUB_REPO: '777liquor/777-inventory',
    GITHUB_BRANCH: 'main',
    GITHUB_TOKEN: 'ghp_testtoken123456',
    CLOUDFLARE_ACCOUNT_ID: '1234567890abcdef1234567890abcdef',
    CLOUDFLARE_API_TOKEN: 'cf_testtoken123456',
    CLOUDFLARE_WORKER_NAME: '777-inventory-app',
  };

  const gh = await fetchGitHubOverview({
    env,
    fetchFn: async (input) => {
      const url = String(input);
      if (url.endsWith('/repos/777liquor/777-inventory')) {
        return new Response(
          JSON.stringify({
            full_name: '777liquor/777-inventory',
            default_branch: 'main',
            private: true,
            html_url: 'https://github.com/777liquor/777-inventory',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/commits?')) {
        return new Response(
          JSON.stringify([
            {
              sha: 'abcdef1234567890',
              html_url: 'https://github.com/777liquor/777-inventory/commit/abcdef1',
              commit: {
                message: 'Fix Clover 429 retry\n\nDetails',
                author: { name: 'Store Owner', date: '2026-11-28T08:00:00Z' },
              },
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          workflow_runs: [
            {
              id: 42,
              name: 'Deploy inventory.777liquor.com to Cloudflare Workers',
              status: 'completed',
              conclusion: 'success',
              head_branch: 'main',
              event: 'push',
              head_sha: 'abcdef1234567890',
              created_at: '2026-11-28T08:01:00Z',
              updated_at: '2026-11-28T08:02:00Z',
              html_url: 'https://github.com/777liquor/777-inventory/actions/runs/42',
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    },
  });

  assert.equal(gh.repoSlug, '777liquor/777-inventory');
  assert.equal(gh.commits[0].shortSha, 'abcdef1');
  assert.equal(gh.commits[0].message, 'Fix Clover 429 retry');
  assert.equal(gh.workflowRuns[0].conclusion, 'success');

  const cf = await fetchCloudflareOverview({
    env,
    fetchFn: async (input) => {
      const url = String(input);
      if (url.endsWith('/user/tokens/verify')) {
        return new Response(JSON.stringify({ success: true, result: { status: 'active' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/workers/scripts')) {
        return new Response(
          JSON.stringify({
            success: true,
            result: [{ id: '777-inventory-app', modified_on: '2026-11-28T08:05:00Z' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.endsWith('/workers/domains')) {
        return new Response(
          JSON.stringify({
            success: true,
            result: [
              {
                id: 'dom-1',
                hostname: 'inventory.777liquor.com',
                service: '777-inventory-app',
                zone_name: '777liquor.com',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          success: true,
          result: {
            deployments: [
              {
                id: 'dep123456789',
                created_on: '2026-11-28T08:05:00Z',
                source: 'wrangler',
                author_email: '777liquorstorehi@gmail.com',
              },
            ],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    },
  });

  assert.equal(cf.tokenStatus, 'active');
  assert.equal(cf.workerDeployed, true);
  assert.equal(cf.customDomains[0].hostname, 'inventory.777liquor.com');
  assert.equal(cf.recentDeployments[0].id, 'dep12345');
});

test('sanitizePublicCoolerDoorPageSource removes public spreadsheet update/download buttons and modal idempotently', () => {
  const sample = [
    'import { Download, RotateCcw, Search, SlidersHorizontal, Upload } from "lucide-react";',
    'import { InventorySheetModal } from "../components/InventorySheetModal";',
    'import { INVENTORY_FILE_URL, normalizeCategory, type InventoryItem } from "../lib/inventory";',
    '  const [baseItems, setBaseItems] = useState<InventoryItem[]>([]);',
    '  const [previewState, setPreviewState] = useState<{ items: InventoryItem[]; fileName: string } | null>(null);',
    '  const [showSheetModal, setShowSheetModal] = useState(false);',
    '',
    '  const items = previewState ? previewState.items : baseItems;',
    '  const sheetOpenerRef = useRef<HTMLElement | null>(null);',
    '          <div className="flex flex-wrap items-center gap-3">',
    '            <a href={INVENTORY_FILE_URL} download="cooler-door-inventory.xlsx">Excel sheet (.xlsx)</a>',
    '            <button type="button" onClick={() => setShowSheetModal(true)}>Update Sheet (.xlsx)</button>',
    '          </div>',
    '        {/* Active Updated-File Preview Banner */}',
    '        {previewState && (',
    '          <div>Preview</div>',
    '        )}',
    '      <InventorySheetModal open={showSheetModal} openerRef={sheetOpenerRef} />',
  ].join('\n');

  const cleaned = sanitizePublicCoolerDoorPageSource(sample);
  assert.equal(cleaned.includes('InventorySheetModal'), false);
  assert.equal(cleaned.includes('INVENTORY_FILE_URL'), false);
  assert.equal(cleaned.includes('Update Sheet'), false);
  assert.equal(cleaned.includes('Excel sheet'), false);
  assert.equal(cleaned.includes('previewState'), false);
  assert.equal(cleaned.includes('showSheetModal'), false);
  assert.equal(cleaned.includes('sheetOpenerRef'), false);
  assert.ok(cleaned.includes('const items = baseItems;'));
  assert.equal(sanitizePublicCoolerDoorPageSource(cleaned), cleaned);
});

