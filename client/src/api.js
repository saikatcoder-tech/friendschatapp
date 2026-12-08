export async function apiRequest(path, { token, body, signal, method = body === undefined ? 'GET' : 'POST' } = {}) {
  const headers = {}
  if (token) headers.Authorization = `Bearer ${token}`
  if (body !== undefined) headers['Content-Type'] = 'application/json'

  const response = await fetch(`/api${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  })
  if (response.status === 204) return null
  const isJson = response.headers.get('content-type')?.includes('application/json')
  const data = isJson ? await response.json() : null
  if (!response.ok) {
    const error = new Error(data?.error ?? `Request failed (${response.status}).`)
    error.status = response.status
    throw error
  }
  if (!isJson) throw new Error('The server did not return JSON. Check that the backend is running.')
  return data
}
