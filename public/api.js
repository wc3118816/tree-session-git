export class ApiError extends Error {
  constructor(message, { status = 0, code = 'API_ERROR', detail = null, payload = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.detail = detail;
    this.payload = payload;
  }
}

async function request(path, { method = 'GET', body = null, allowSoftFail = false } = {}) {
  const response = await fetch(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let payload = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = null;
  }
  if (!response.ok) {
    throw new ApiError(payload?.message || `请求失败（HTTP ${response.status}）`, {
      status: response.status,
      code: payload?.code || 'HTTP_ERROR',
      detail: payload?.detail || null,
      payload,
    });
  }
  if (payload && payload.ok === false && !allowSoftFail) {
    throw new ApiError(payload.message || '操作失败', {
      status: response.status,
      code: payload.code || 'SOFT_FAIL',
      detail: payload.detail || null,
      payload,
    });
  }
  return payload;
}

export function fetchState({ force = false } = {}) {
  return request(`/api/state${force ? '?force=1' : ''}`);
}

export function fetchSnapshot(sha) {
  return request(`/api/snapshot?sha=${encodeURIComponent(sha)}`);
}

export function fetchFile(sha, path) {
  return request(`/api/file?sha=${encodeURIComponent(sha)}&path=${encodeURIComponent(path)}`);
}

export function fetchFileDiff(sha, path) {
  return request(`/api/file-diff?sha=${encodeURIComponent(sha)}&path=${encodeURIComponent(path)}`);
}

export function runAction(type, payload = {}) {
  return request('/api/action', {
    method: 'POST',
    body: { type, ...payload },
    allowSoftFail: true,
  });
}

export function fetchDialogueHints() {
  return request('/api/dialogue/hints');
}

export function importDialogue({ tool, path }) {
  return request('/api/dialogue/import', {
    method: 'POST',
    body: { tool, path },
    allowSoftFail: true,
  });
}
