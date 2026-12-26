export function sanitizeStorageSegment(raw: string, fallback = 'item', maxLen = 96): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, maxLen);
  if (cleaned.length >= 3) return cleaned;
  return `${fallback}_${Date.now().toString(36)}`;
}
