/**
 * n8n Workflow Webhook Service for RootIQ
 * Dispatches post-deployment investigation requests to the n8n orchestration workflow.
 */

export async function triggerInvestigation(incidentId, externalSignal) {
  const proxyUrl = '/api/investigate';

  // Setup 5-minute timeout controller
  const timeoutController = new AbortController();
  const timeoutMs = 5 * 60 * 1000; // 5 minutes
  let timeoutId = setTimeout(() => {
    timeoutController.abort(new DOMException('Investigation timeout after 5 minutes.', 'TimeoutError'));
  }, timeoutMs);

  // Combine external abort signal if provided
  let combinedSignal = timeoutController.signal;
  const onExternalAbort = () => timeoutController.abort(externalSignal?.reason);
  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timeoutId);
      return {
        data: null,
        error: {
          message: 'Investigation was aborted by user.',
          status: null,
          hint: null,
          rawBody: null
        }
      };
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    console.log(`[RootIQ n8n] Sending POST to ${proxyUrl} for incident: ${incidentId}`);

    const res = await fetch(proxyUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ incident_id: incidentId }),
      signal: combinedSignal
    });

    clearTimeout(timeoutId);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }

    const rawText = await res.text();
    console.log(`[RootIQ n8n] Webhook response status: ${res.status}`);
    console.log(`[RootIQ n8n] Webhook raw response:`, rawText);

    // Handle 404 test-webhook not listening
    if (res.status === 404) {
      return {
        data: null,
        error: {
          message: `n8n webhook returned HTTP 404 (Not Found).`,
          status: 404,
          hint: 'The n8n test webhook is not listening. Open the workflow in n8n, click Execute workflow, then press Retry.',
          rawBody: rawText
        }
      };
    }

    if (!res.ok) {
      let parsedErrBody = null;
      try {
        if (rawText && rawText.trim().startsWith('{')) {
          parsedErrBody = JSON.parse(rawText);
        }
      } catch {
        // ignore non-JSON error body
      }

      const upstreamErrMsg =
        parsedErrBody?.message ||
        parsedErrBody?.error ||
        null;

      const statusLabel = res.statusText ? `${res.status} ${res.statusText}` : `${res.status}`;
      let hint = null;

      if (res.status === 503 && parsedErrBody?.hint) {
        hint = parsedErrBody.hint;
      } else if (res.status === 502 || res.status === 504) {
        hint =
          res.status === 504
            ? 'The n8n workflow took longer than 5 minutes to respond. Check the Executions tab in n8n.'
            : 'The server proxy could not reach the configured n8n webhook URL. Verify VITE_N8N_WEBHOOK_URL / N8N_WEBHOOK_URL and network access.';
      } else if (res.status >= 500) {
        hint =
          'The webhook reached n8n, but a node inside your n8n workflow threw a runtime error ("Error in workflow").\n\nTo diagnose in n8n:\n1. Open the workflow in n8n and check the Executions tab to see which node failed.\n2. Verify your Webhook and "Respond to Webhook" nodes return valid JSON.\n3. Ensure the workflow handles the incoming { "incident_id": "..." } payload (and click "Execute workflow" if using a /webhook-test/ URL).';
      } else if (res.status === 401 || res.status === 403) {
        hint = 'n8n rejected the request due to webhook authentication or access restrictions. Check the Webhook node Authentication settings in n8n.';
      } else if (res.status >= 400) {
        hint = 'n8n rejected the request payload. Verify the Webhook node expects POST application/json with { "incident_id": "..." }.';
      }

      return {
        data: null,
        error: {
          message: upstreamErrMsg
            ? `n8n webhook request failed with HTTP ${statusLabel}: ${upstreamErrMsg}`
            : `n8n webhook request failed with HTTP ${statusLabel}.`,
          status: res.status,
          hint,
          rawBody: rawText || null
        }
      };
    }

    // Attempt to extract investigation_id, validation_status, and direct output JSON from response payload
    let investigationId = null;
    let validationStatus = null;
    let directOutput = null;

    if (rawText && rawText.trim().length > 0) {
      try {
        const parsed = JSON.parse(rawText);
        const result = Array.isArray(parsed) ? parsed[0] : parsed;
        console.log(`[RootIQ n8n] Parsed payload:`, result);

        // Unwrap standard n8n container wrappers (e.g. { json: { ... } } or { data: [...] })
        const rawContainer = result?.json || result?.data || result?.output || result?.body || result;
        const item = Array.isArray(rawContainer) ? rawContainer[0] : rawContainer;

        investigationId =
          item?.investigation_id ||
          item?.investigationId ||
          item?.investigationID ||
          result?.investigation_id ||
          result?.investigationId ||
          null;

        if (!investigationId) {
          const fallbackOutputId =
            item?.output_id ||
            item?.outputId ||
            result?.output_id ||
            result?.outputId ||
            null;
          if (fallbackOutputId) {
            console.warn('[RootIQ n8n] Webhook response omitted investigation_id; falling back to legacy output_id:', fallbackOutputId);
            investigationId = fallbackOutputId;
          }
        }

        validationStatus =
          item?.validation_status ??
          item?.validationStatus ??
          result?.validation_status ??
          result?.validationStatus ??
          null;

        const rawHypotheses = item?.hypotheses !== undefined ? item.hypotheses : result?.hypotheses;
        let parsedHypotheses = null;
        let hasDirectHypotheses = false;
        if (rawHypotheses !== undefined && rawHypotheses !== null) {
          if (Array.isArray(rawHypotheses)) {
            parsedHypotheses = rawHypotheses;
            hasDirectHypotheses = true;
          } else if (typeof rawHypotheses === 'string') {
            try {
              const decoded = JSON.parse(rawHypotheses);
              if (Array.isArray(decoded)) {
                parsedHypotheses = decoded;
                hasDirectHypotheses = true;
              }
            } catch {
              // ignore non-JSON string
            }
          }
        }

        if (hasDirectHypotheses) {
          directOutput = {
            ...item,
            investigation_id: investigationId ? String(investigationId) : (item?.investigation_id ?? null),
            incident_id: item?.incident_id ?? result?.incident_id ?? incidentId,
            validation_status: validationStatus ? String(validationStatus) : (item?.validation_status ?? null),
            human_review_required: typeof item?.human_review_required === 'boolean' ? item.human_review_required : true,
            hypotheses: parsedHypotheses
          };
        }
      } catch (parseErr) {
        console.warn('[RootIQ n8n] Webhook response was not JSON, checking Supabase table:', parseErr);
      }
    }

    // If investigation_id or direct output JSON was returned in the webhook payload, proceed immediately
    if (investigationId || directOutput) {
      return {
        data: {
          investigation_id: investigationId ? String(investigationId) : null,
          validation_status: validationStatus ? String(validationStatus) : null,
          ...(directOutput ? { directOutput } : {})
        },
        error: null
      };
    }

    // If HTTP status is 200 OK but response body is empty or did not include investigation_id,
    // n8n was successfully triggered and may be writing the record directly to Supabase.
    // Query investigation_outputs table for this incident (polling up to 4 attempts).
    console.log(`[RootIQ n8n] Webhook returned HTTP 200 without investigation_id in body. Checking Supabase investigation_outputs for incident: ${incidentId}...`);
    const { fetchLatestInvestigationOutputForIncident } = await import('./investigationService');

    const maxAttempts = 4;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (combinedSignal.aborted || externalSignal?.aborted) break;

      try {
        const { data: row } = await fetchLatestInvestigationOutputForIncident(incidentId);
        const foundId = row?.investigation_id;
        if (row && foundId) {
          console.log(`[RootIQ n8n] Found investigation_outputs row in Supabase on attempt ${attempt + 1}:`, foundId);
          return {
            data: {
              investigation_id: foundId,
              validation_status: row.validation_status || null,
              cachedRow: row
            },
            error: null
          };
        }
      } catch (pollErr) {
        console.warn(`[RootIQ n8n] Supabase query attempt ${attempt + 1} error:`, pollErr);
      }

      if (attempt < maxAttempts - 1 && !combinedSignal.aborted && !externalSignal?.aborted) {
        // Wait 2.5 seconds between polling checks, cancelling promptly if aborted
        await new Promise((resolve) => {
          const t = setTimeout(resolve, 2500);
          const onAbort = () => {
            clearTimeout(t);
            resolve();
          };
          combinedSignal.addEventListener('abort', onAbort, { once: true });
        });
      }
    }

    // If no row was found after polling Supabase
    return {
      data: null,
      error: {
        message: 'n8n responded with HTTP 200, but did not return investigation_id and no record was found in Supabase.',
        status: res.status,
        hint: 'The n8n webhook was triggered successfully, but returned an empty response body instead of { investigation_id, validation_status }, and no matching row was found in Supabase "investigation_outputs" table.\n\nTo fix in n8n:\n1. Open your workflow in n8n.\n2. In the Webhook node, change "Respond" to "When Last Node Finishes" or add a "Respond to Webhook" node returning { investigation_id, validation_status }.\n3. Or verify that your workflow successfully inserted into the "investigation_outputs" table in Supabase.',
        rawBody: rawText ? rawText : '(empty response body from n8n webhook)'
      }
    };
  } catch (err) {
    clearTimeout(timeoutId);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }

    console.error('[RootIQ n8n] Request failed with exception:', err);

    if (err?.name === 'AbortError' || combinedSignal.aborted) {
      if (externalSignal?.aborted) {
        return {
          data: null,
          error: {
            message: 'Investigation was aborted by user.',
            status: null,
            hint: 'Aborting stops waiting; n8n may still finish the run.',
            rawBody: null
          }
        };
      }
      return {
        data: null,
        error: {
          message: 'The investigation request timed out after 5 minutes.',
          status: 504,
          hint: 'The n8n workflow took longer than 5 minutes to finish. Check n8n execution history.',
          rawBody: null
        }
      };
    }

    // Network error or CORS failure in browser
    return {
      data: null,
      error: {
        message: err?.message || 'Network request failed',
        status: null,
        hint: 'Could not reach n8n. This is a network or CORS problem (n8n Webhook node → Options → Allowed Origins (CORS)).',
        rawBody: null
      }
    };
  }
}
