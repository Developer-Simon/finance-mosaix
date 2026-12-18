export async function checkHealth(baseUrl: string, token: string, timeoutMs = 10000): Promise<boolean> {
  try {
    const res = await fetch(`${baseUrl}/api/health`, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(timeoutMs),
    });
    void res.body?.cancel();
    return res.status === 200;
  } catch {
    return false;
  }
}
