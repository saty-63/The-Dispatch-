export async function safeReadJson<T>(res: Response): Promise<T> {
  const text = await res.text();
  const trimmed = text.trim();
  if (!trimmed) {
    if (!res.ok) {
      throw new Error(`Request failed (HTTP ${res.status}). Please try again.`);
    }
    return {} as T;
  }
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    throw new Error(
      `The server returned an unexpected response (HTTP ${res.status}). Please refresh or try again shortly.`
    );
  }
}
