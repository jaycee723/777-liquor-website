import 'dotenv/config';
import crypto from 'node:crypto';
import express, { Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  EnrichContractUpdate,
  EnrichJobStatusResponse,
  EnrichLookupType,
  EnrichResponse,
} from './src/types/inventory.ts';
import {
  getEnrichmentConnectorsStatus,
  parseEnrichRequestBody,
  runOnlineEnrichment,
  toProxiedImageUrl,
  verifyExternalImageUrl,
} from './server/enrichmentService.ts';
import {
  assertSafePublicUrl,
  parseAndValidateExternalUrl,
  sanitizeText,
} from './server/security.ts';
import {
  CloverApiError,
  createCloverCategory,
  createItemInClover,
  fetchCloverInventory,
  fetchCloverMerchantOverview,
  fetchCloverSales,
  getCloverRuntimeConfig,
  proxyCloverV3Request,
  pushItemsToClover,
  sanitizeCloverPullOptions,
  sanitizeCloverPushOptions,
  validateCloverV3ResourcePath,
} from './server/cloverService.ts';
import {
  ConnectorError,
  deployWorkerToCloudflare,
  dispatchGitHubDeployWorkflow,
  fetchCloudflareOverview,
  fetchGitHubOverview,
  getConnectorsRuntimeConfig,
  syncAndPushWorkspaceToGitHub,
} from './server/deployConnectorService.ts';

function resolveCloverErrorStatus(err: unknown): number {
  if (err instanceof CloverApiError) {
    if (err.status === 400 || err.status === 401 || err.status === 403 || err.status === 429) {
      return err.status;
    }
    return 502;
  }
  const msg = err instanceof Error ? err.message : '';
  return msg.includes('not configured') ? 400 : 502;
}

function resolveConnectorErrorStatus(err: unknown): number {
  if (err instanceof ConnectorError) {
    if (
      err.status === 400 ||
      err.status === 401 ||
      err.status === 403 ||
      err.status === 404 ||
      err.status === 409 ||
      err.status === 422 ||
      err.status === 429
    ) {
      return err.status;
    }
    return 502;
  }
  return 502;
}

const ENRICH_JOBS = new Map<string, EnrichJobStatusResponse>();
const MAX_STORED_JOBS = 100;

function toContractUpdates(result: EnrichResponse): EnrichContractUpdate[] {
  return result.proposals.map((p) => ({
    item_id: result.clover_id,
    field: p.field,
    old: p.currentValue,
    new: p.proposedValue,
    source: p.source,
    sourceUrl: p.sourceUrl,
    confidence: p.confidence,
    note: p.note,
  }));
}

function recordEnrichJob(job: EnrichJobStatusResponse): void {
  if (ENRICH_JOBS.size >= MAX_STORED_JOBS) {
    const oldestKey = ENRICH_JOBS.keys().next().value;
    if (oldestKey) ENRICH_JOBS.delete(oldestKey);
  }
  ENRICH_JOBS.set(job.job_id, job);
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

async function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '2mb' }));

  // Health & capability status
  app.get('/api/health', (_req: Request, res: Response) => {
    const hasGeminiKey = Boolean(
      process.env.GEMINI_API_KEY &&
        process.env.GEMINI_API_KEY.trim().length > 0 &&
        process.env.GEMINI_API_KEY.trim() !== 'MY_GEMINI_API_KEY'
    );
    const clover = getCloverRuntimeConfig().status;
    const connectors = getConnectorsRuntimeConfig().status;
    res.json({
      ok: true,
      service: '777-inventory',
      version: '0.3.0',
      onlineEnrichmentReady: true,
      geminiConfigured: hasGeminiKey,
      cloverConfigured: clover.configured,
      githubConfigured: connectors.github.configured,
      cloudflareConfigured: connectors.cloudflare.configured,
    });
  });

  // Clover REST API v3 Server-Side Read/Write Bridge (uses server-only CLOVER_API_TOKEN & CLOVER_MERCHANT_ID)
  app.get('/api/clover/status', (_req: Request, res: Response) => {
    res.json(getCloverRuntimeConfig().status);
  });

  app.get('/api/clover/merchant-overview', async (_req: Request, res: Response) => {
    try {
      const overview = await fetchCloverMerchantOverview();
      res.json(overview);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to fetch Clover merchant settings.';
      res.status(resolveCloverErrorStatus(err)).json({ error: 'clover_overview_failed', message: msg });
    }
  });

  app.post('/api/clover/categories', async (req: Request, res: Response) => {
    const name = sanitizeText(req.body?.name ?? '', 127);
    if (!name) {
      res.status(400).json({ error: 'invalid_request', message: 'Category name is required.' });
      return;
    }
    try {
      const created = await createCloverCategory(name);
      res.status(201).json(created);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to create Clover category.';
      res.status(resolveCloverErrorStatus(err)).json({ error: 'clover_category_failed', message: msg });
    }
  });

  app.post('/api/clover/sync-inventory', async (req: Request, res: Response) => {
    const pullOptions = sanitizeCloverPullOptions(req.body?.options ?? req.body);
    try {
      const result = await fetchCloverInventory(pullOptions);
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to fetch Clover inventory.';
      res.status(resolveCloverErrorStatus(err)).json({ error: 'clover_sync_failed', message: msg });
    }
  });

  app.post('/api/clover/create-item', async (req: Request, res: Response) => {
    const rawItem = req.body?.item;
    if (!rawItem || typeof rawItem !== 'object') {
      res.status(400).json({ error: 'invalid_request', message: 'Item payload is required.' });
      return;
    }
    try {
      const result = await createItemInClover(rawItem);
      if (!result.ok) {
        res.status(502).json({ error: 'clover_create_failed', message: result.error });
        return;
      }
      res.status(201).json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to create Clover item.';
      res.status(resolveCloverErrorStatus(err)).json({ error: 'clover_create_failed', message: msg });
    }
  });

  app.post('/api/clover/push-items', async (req: Request, res: Response) => {
    const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
    if (rawItems.length === 0) {
      res.status(400).json({
        error: 'invalid_request',
        message: 'Provide at least one inventory item to push to Clover POS.',
      });
      return;
    }
    const pushOptions = sanitizeCloverPushOptions(req.body?.options ?? req.body);
    try {
      const result = await pushItemsToClover(rawItems, pushOptions);
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to push updates to Clover POS.';
      res.status(resolveCloverErrorStatus(err)).json({ error: 'clover_push_failed', message: msg });
    }
  });

  app.post('/api/clover/sync-sales', async (req: Request, res: Response) => {
    const days = typeof req.body?.days === 'number' ? req.body.days : 30;
    try {
      const result = await fetchCloverSales(days);
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to fetch Clover sales orders.';
      res.status(resolveCloverErrorStatus(err)).json({ error: 'clover_sales_failed', message: msg });
    }
  });

  // Generic allowlisted Clover REST API v3 GET & POST bridge endpoints
  app.get('/api/clover/v3', async (req: Request, res: Response) => {
    const rawPath = typeof req.query.path === 'string' ? req.query.path : '';
    const check = validateCloverV3ResourcePath(rawPath);
    if (!check.ok) {
      res.status(400).json({ error: 'invalid_clover_path', message: check.reason });
      return;
    }
    try {
      const data = await proxyCloverV3Request('GET', check.path);
      res.json(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Clover v3 GET request failed.';
      res.status(resolveCloverErrorStatus(err)).json({ error: 'clover_v3_get_failed', message: msg });
    }
  });

  app.post('/api/clover/v3', async (req: Request, res: Response) => {
    const rawPath = typeof req.body?.path === 'string' ? req.body.path : '';
    const check = validateCloverV3ResourcePath(rawPath);
    if (!check.ok) {
      res.status(400).json({ error: 'invalid_clover_path', message: check.reason });
      return;
    }
    try {
      const data = await proxyCloverV3Request('POST', check.path, req.body?.body);
      res.json(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Clover v3 POST request failed.';
      res.status(resolveCloverErrorStatus(err)).json({ error: 'clover_v3_post_failed', message: msg });
    }
  });

  // Server-side GitHub Repository & Cloudflare Workers Connectors (secrets read strictly from process.env)
  app.get('/api/connectors/status', (_req: Request, res: Response) => {
    res.json(getConnectorsRuntimeConfig().status);
  });

  app.get('/api/connectors/github/overview', async (_req: Request, res: Response) => {
    try {
      const overview = await fetchGitHubOverview();
      res.json(overview);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to fetch GitHub repository status.';
      res.status(resolveConnectorErrorStatus(err)).json({ error: 'github_overview_failed', message: msg });
    }
  });

  app.post('/api/connectors/github/push', async (req: Request, res: Response) => {
    const commitMessage =
      typeof req.body?.commitMessage === 'string' ? req.body.commitMessage : undefined;
    try {
      const result = await syncAndPushWorkspaceToGitHub(commitMessage);
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to push workspace to GitHub.';
      res.status(resolveConnectorErrorStatus(err)).json({ error: 'github_push_failed', message: msg });
    }
  });

  app.post('/api/connectors/github/dispatch-workflow', async (_req: Request, res: Response) => {
    try {
      const result = await dispatchGitHubDeployWorkflow();
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to trigger GitHub Actions workflow.';
      res.status(resolveConnectorErrorStatus(err)).json({ error: 'github_dispatch_failed', message: msg });
    }
  });

  app.get('/api/connectors/cloudflare/overview', async (_req: Request, res: Response) => {
    try {
      const overview = await fetchCloudflareOverview();
      res.json(overview);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to fetch Cloudflare Worker status.';
      res
        .status(resolveConnectorErrorStatus(err))
        .json({ error: 'cloudflare_overview_failed', message: msg });
    }
  });

  app.post('/api/connectors/cloudflare/deploy', async (_req: Request, res: Response) => {
    try {
      const result = await deployWorkerToCloudflare();
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to deploy Worker to Cloudflare.';
      res
        .status(resolveConnectorErrorStatus(err))
        .json({ error: 'cloudflare_deploy_failed', message: msg });
    }
  });

  // Dedicated online enrichment endpoints
  const makeEnrichHandler =
    (defaultTasks: EnrichLookupType[]) => async (req: Request, res: Response) => {
      const parsed = parseEnrichRequestBody(req.body, defaultTasks);
      if (!parsed.ok) {
        res.status(400).json({ error: 'invalid_request', message: parsed.message });
        return;
      }

      const isAsyncJob = Boolean(req.body && typeof req.body === 'object' && req.body.async === true);
      if (isAsyncJob) {
        const jobId = `job_${crypto.randomBytes(6).toString('hex')}`;
        const initialJob: EnrichJobStatusResponse = {
          job_id: jobId,
          status: 'queued',
          progress: 0.1,
        };
        recordEnrichJob(initialJob);

        // Execute live enrichment asynchronously and update contract job record
        void (async () => {
          recordEnrichJob({ ...initialJob, status: 'running', progress: 0.4 });
          try {
            const result = await runOnlineEnrichment(parsed.data);
            const updates = toContractUpdates(result);
            const costsFound = updates.filter((u) => u.field === 'cost').length;
            const logosFound = updates.filter((u) => u.field === 'logo_url').length;
            recordEnrichJob({
              job_id: jobId,
              status: 'done',
              progress: 1,
              results: {
                costs_found: costsFound,
                logos_found: logosFound,
                still_missing: updates.length === 0 ? 1 : 0,
              },
              updates,
              proposals: result.proposals,
              sourcesChecked: result.sourcesChecked,
              citations: result.citations,
              marketReferences: result.marketReferences,
              notice: result.notice,
            });
          } catch (err) {
            recordEnrichJob({
              job_id: jobId,
              status: 'failed',
              progress: 1,
              error: err instanceof Error ? err.message : 'Online enrichment job failed.',
            });
          }
        })();

        res.status(202).json({
          job_id: jobId,
          status: 'queued',
          item_count: 1,
        });
        return;
      }

      try {
        const result = await runOnlineEnrichment(parsed.data);
        res.json({
          ...result,
          updates: toContractUpdates(result),
        });
      } catch (err) {
        res.status(502).json({
          error: 'enrichment_upstream_failed',
          message: err instanceof Error ? err.message : 'Online enrichment lookup failed.',
        });
      }
    };

  // Enrichment connector readiness status (Google Search / Gemini, UPC databases, Brand Media)
  app.get('/api/enrich/status', (_req: Request, res: Response) => {
    res.json(getEnrichmentConnectorsStatus());
  });

  app.post('/api/enrich/upc', makeEnrichHandler(['upc_lookup']));
  app.post('/api/enrich/media', makeEnrichHandler(['logo', 'image']));
  app.post('/api/enrich/vendor-price', makeEnrichHandler(['vendor_cost']));
  app.post('/api/enrich/gemini-context', makeEnrichHandler(['gemini_context']));
  app.post(
    '/api/enrich/run-all',
    makeEnrichHandler(['upc_lookup', 'logo', 'image', 'vendor_cost', 'gemini_context'])
  );
  app.post(
    '/api/enrich',
    makeEnrichHandler(['upc_lookup', 'logo', 'image', 'vendor_cost', 'gemini_context'])
  );

  // Verify a pasted HTTPS image URL safely server-side
  app.post('/api/enrich/verify-url', async (req: Request, res: Response) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const check = parseAndValidateExternalUrl(rawUrl);
    if (!check.ok) {
      res.status(400).json({ error: 'invalid_url', message: check.reason });
      return;
    }
    const verified = await verifyExternalImageUrl(check.url.toString());
    if (!verified) {
      res.status(422).json({
        error: 'not_an_image',
        message: 'That URL did not return a valid public PNG, JPEG, or WebP image.',
      });
      return;
    }
    res.json({ ok: true, originalUrl: verified, proxiedUrl: toProxiedImageUrl(verified) });
  });

  // SSRF-hardened raster image proxy for external product photos and brand icons
  app.get('/api/enrich/image-proxy', async (req: Request, res: Response) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
    if (!rawUrl) {
      res.status(400).json({ error: 'missing_url', message: 'Image url query parameter is required.' });
      return;
    }

    let safeUrl: URL;
    try {
      safeUrl = await assertSafePublicUrl(rawUrl);
    } catch (err) {
      res.status(400).json({
        error: 'invalid_url',
        message: err instanceof Error ? err.message : 'External URL was rejected.',
      });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const upstream = await fetch(safeUrl.toString(), {
        method: 'GET',
        headers: {
          Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8',
          'User-Agent': '777LiquorInventoryApp/1.0 (https://inventory.777liquor.com)',
        },
        redirect: 'follow',
        signal: controller.signal,
      });

      if (!upstream.ok) {
        res.status(502).json({ error: 'image_fetch_failed', message: 'Upstream image could not be fetched.' });
        return;
      }

      const finalUrlCheck = parseAndValidateExternalUrl(upstream.url || safeUrl.toString());
      if (!finalUrlCheck.ok) {
        res.status(400).json({ error: 'unsafe_redirect', message: 'Redirected image URL was rejected.' });
        return;
      }

      const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
      if (!contentType.startsWith('image/') || contentType.includes('svg')) {
        res.status(415).json({ error: 'unsupported_media_type', message: 'Only raster image assets are supported.' });
        return;
      }

      const contentLength = Number(upstream.headers.get('content-length') || '0');
      const MAX_BYTES = 5 * 1024 * 1024;
      if (contentLength > MAX_BYTES) {
        res.status(413).json({ error: 'image_too_large', message: 'Image exceeds 5 MB limit.' });
        return;
      }

      const arrayBuffer = await upstream.arrayBuffer();
      if (arrayBuffer.byteLength > MAX_BYTES) {
        res.status(413).json({ error: 'image_too_large', message: 'Image exceeds 5 MB limit.' });
        return;
      }

      res.setHeader('Content-Type', contentType.split(';')[0]);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "default-src 'none'");
      res.send(Buffer.from(arrayBuffer));
    } catch {
      res.status(502).json({ error: 'image_proxy_timeout', message: 'Unable to load remote image.' });
    } finally {
      clearTimeout(timer);
    }
  });

  // Contract endpoint: GET /api/enrich/:job_id (must be registered after static /api/enrich/* routes)
  app.get('/api/enrich/:job_id', (req: Request, res: Response) => {
    const jobId = sanitizeText(req.params.job_id, 64);
    const job = ENRICH_JOBS.get(jobId);
    if (!job) {
      res.status(404).json({ error: 'job_not_found', message: `Enrichment job ${jobId} was not found.` });
      return;
    }
    res.json(job);
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (req: Request, res: Response, next) => {
        if (req.path.startsWith('/api/')) {
          next();
          return;
        }
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`777 Inventory server listening on http://0.0.0.0:${PORT}`);
  });
}

void createApp();
