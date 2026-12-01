const MAX_MESSAGES = 20;
const WINDOW_MS = 60_000;

const buckets = new Map();

setInterval(() => {
  const cutoff = Date.now() - WINDOW_MS;
  for (const [key, timestamps] of buckets) {
    const valid = timestamps.filter((ts) => ts > cutoff);
    if (valid.length === 0) buckets.delete(key);
    else buckets.set(key, valid);
  }
}, WINDOW_MS);

export function isRateLimited(phone) {
  const now = Date.now();
  const cutoff = now - WINDOW_MS;
  const timestamps = (buckets.get(phone) || []).filter((ts) => ts > cutoff);
  timestamps.push(now);
  buckets.set(phone, timestamps);
  return timestamps.length > MAX_MESSAGES;
}
