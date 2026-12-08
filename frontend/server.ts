import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createClient } from '@supabase/supabase-js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Use only server-side process.env.N8N_WEBHOOK_URL
function getConfiguredN8nWebhookUrl(): string {
  return (process.env.N8N_WEBHOOK_URL || '').trim();
}

async function startServer() {
  const app = express();
  const port = Number(process.env.PORT) || 3000;

  app.use(express.json());

  app.get('/api/investigate/status', (_req, res) => {
    res.json({ configured: Boolean(getConfiguredN8nWebhookUrl()) });
  });

  // Server-side proxy for n8n investigation webhook with 180s timeout and Supabase polling fallback
  app.post('/api/investigate', async (req, res) => {
    const targetUrl = getConfiguredN8nWebhookUrl();
    if (!targetUrl) {
      res.status(503).json({
        error: 'Missing n8n webhook URL configuration.',
        hint: 'Set N8N_WEBHOOK_URL in .env or AI Studio Secrets, then restart the server.'
      });
      return;
    }

    const requestStartedAt = Date.now();
    const controller = new AbortController();
    let timedOut = false;
    let clientClosed = false;
    // Set n8n fetch timeout to 180000 ms (AbortController)
    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort(new DOMException('n8n timed out', 'TimeoutError'));
    }, 180000);

    const onClientClose = () => {
      if (!res.writableEnded) {
        clientClosed = true;
        controller.abort(new DOMException('Client disconnected.', 'AbortError'));
      }
    };
    res.on('close', onClientClose);

    try {
      const upstream = await fetch(targetUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/plain, */*'
        },
        body: JSON.stringify(req.body ?? {}),
        signal: controller.signal
      });

      clearTimeout(timeoutId);

      const rawText = await upstream.text();
      const contentType = upstream.headers.get('content-type') || 'application/json; charset=utf-8';

      // Poll Supabase investigation_outputs every 5s up to 6 attempts (30s) when n8n returns 200 with empty body
      if (upstream.status === 200 && rawText.trim().length === 0) {
        const incidentId = typeof req.body?.incident_id === 'string' ? req.body.incident_id.trim() : '';
        const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
        const supabaseKey = (
          process.env.SUPABASE_SERVICE_ROLE_KEY ||
          process.env.SUPABASE_ANON_KEY ||
          process.env.VITE_SUPABASE_ANON_KEY ||
          ''
        ).trim();

        if (incidentId && supabaseUrl && supabaseKey) {
          const supabase = createClient(supabaseUrl, supabaseKey);
          for (let attempt = 0; attempt < 6; attempt++) {
            await new Promise((resolve) => setTimeout(resolve, 5000));
            if (clientClosed || res.writableEnded) {
              res.off('close', onClientClose);
              return;
            }

            const { data: row, error: sbError } = await supabase
              .from('investigation_outputs')
              .select('investigation_id, validation_status, created_at')
              .eq('incident_id', incidentId)
              .order('created_at', { ascending: false })
              .limit(1)
              .maybeSingle();

            if (!sbError && row?.investigation_id && row?.created_at) {
              const createdMs = Date.parse(row.created_at);
              if (!Number.isNaN(createdMs) && createdMs >= requestStartedAt) {
                res.off('close', onClientClose);
                res.status(200).json({
                  investigation_id: row.investigation_id,
                  validation_status: row.validation_status ?? null
                });
                return;
              }
            }
          }
        }

        res.off('close', onClientClose);
        if (!res.writableEnded) {
          res.status(202).json({ status: 'running' });
        }
        return;
      }

      res.off('close', onClientClose);
      res.status(upstream.status).set('Content-Type', contentType).send(rawText);
    } catch (err) {
      clearTimeout(timeoutId);
      res.off('close', onClientClose);

      if (res.headersSent || res.writableEnded) return;

      // Return HTTP 504 with { error: "n8n timed out" } on timeout
      if (timedOut || (err && typeof err === 'object' && 'name' in err && err.name === 'TimeoutError')) {
        res.status(504).json({ error: 'n8n timed out' });
        return;
      }

      const message =
        err && typeof err === 'object' && 'message' in err
          ? String(err.message)
          : 'Failed to reach n8n webhook.';

      res.status(502).json({
        error: message
      });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(__dirname, 'dist');
  let viteMounted = false;

  if (!isProd) {
    try {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa'
      });
      app.use(vite.middlewares);
      viteMounted = true;
    } catch {
      viteMounted = false;
    }
  }

  if (!viteMounted && fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('/{*path}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`[RootIQ] Server listening on http://0.0.0.0:${port}`);
  });
}

startServer();
