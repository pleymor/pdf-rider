// Microsoft Store submission API client (apps), with Node's fetch. Only used by
// store-submit.js in CI; the dry run never loads it.
// Docs: https://learn.microsoft.com/windows/uwp/monetize/create-and-manage-submissions-using-windows-store-services
//       https://learn.microsoft.com/windows/uwp/monetize/manage-app-submissions

export const BASE = 'https://manage.devcenter.microsoft.com/v1.0/my';
const RESOURCE = 'https://manage.devcenter.microsoft.com';

export class StoreApiError extends Error {
  constructor(method, url, status, body) {
    super(`${method} ${url.replace(BASE, '')} failed: HTTP ${status} ${typeof body === 'string' ? body : JSON.stringify(body)}`);
    this.status = status;
    this.body = body;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function getToken({ tenantId, clientId, clientSecret, fetchImpl = fetch }) {
  const res = await fetchImpl(`https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret, resource: RESOURCE }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) {
    throw new Error(`Azure AD token request failed: HTTP ${res.status} ${body.error || ''} ${body.error_description || ''}`.trim());
  }
  return { token: body.access_token, expiresAt: Date.now() + (Number(body.expires_in) || 3600) * 1000 };
}

export function createClient({ tenantId, clientId, clientSecret, appId, fetchImpl = fetch, log = console.log }) {
  let auth = null;
  async function token() {
    // Tokens last 60 minutes; renew 5 minutes early (long polls outlive one token).
    if (!auth || Date.now() > auth.expiresAt - 5 * 60 * 1000) auth = await getToken({ tenantId, clientId, clientSecret, fetchImpl });
    return auth.token;
  }
  async function call(method, path, body, { retries = 4 } = {}) {
    const url = `${BASE}${path}`;
    for (let attempt = 0; ; attempt++) {
      const res = await fetchImpl(url, {
        method,
        headers: { Authorization: `Bearer ${await token()}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const text = await res.text();
      let data = text;
      try { data = text ? JSON.parse(text) : null; } catch { /* keep text */ }
      if (res.ok) return data;
      // 429 throttling and transient 5xx: back off and retry
      if ((res.status === 429 || res.status >= 500) && attempt < retries) {
        const wait = Number(res.headers.get('retry-after')) * 1000 || 2 ** attempt * 5000;
        log(`  ${method} ${path}: HTTP ${res.status}, retrying in ${Math.round(wait / 1000)} s`);
        await sleep(wait);
        continue;
      }
      throw new StoreApiError(method, url, res.status, data);
    }
  }
  const app = `/applications/${appId}`;
  return {
    getApp: () => call('GET', app),
    getSubmission: (id) => call('GET', `${app}/submissions/${id}`),
    createSubmission: () => call('POST', `${app}/submissions`),
    updateSubmission: (id, sub) => call('PUT', `${app}/submissions/${id}`, sub),
    commitSubmission: (id) => call('POST', `${app}/submissions/${id}/commit`),
    getStatus: (id) => call('GET', `${app}/submissions/${id}/status`),
    deleteSubmission: (id) => call('DELETE', `${app}/submissions/${id}`),
  };
}

// PUT the zip to the submission's Azure Blob SAS URL.
export async function uploadZip(fileUploadUrl, zipBuffer, { fetchImpl = fetch, log = console.log, retries = 3 } = {}) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetchImpl(fileUploadUrl, {
      method: 'PUT',
      headers: { 'x-ms-blob-type': 'BlockBlob', 'Content-Length': String(zipBuffer.length) },
      body: zipBuffer,
    });
    if (res.ok) return;
    if (attempt < retries && (res.status >= 500 || res.status === 429)) {
      log(`  zip upload: HTTP ${res.status}, retrying`);
      await sleep(2 ** attempt * 5000);
      continue;
    }
    // never print the SAS URL (it grants write access)
    throw new Error(`zip upload failed: HTTP ${res.status} ${await res.text().catch(() => '')}`);
  }
}
