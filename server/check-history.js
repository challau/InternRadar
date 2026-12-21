// Three completed, non-overlapping minutes distinguish a burst of checks
// from repeat coverage. Only validated job responses enter the success sets.
const MINUTE = 60_000;
const WINDOW_COUNT = 3;

export function createCheckHistory(start = Date.now()) {
  const buckets = new Map();
  const indexAt = time => Math.floor((time - start) / MINUTE);

  function record(id, time, success) {
    const index = indexAt(time);
    if (index < 0 || !Number.isFinite(index)) return;
    for (const key of buckets.keys()) {
      if (key < index - WINDOW_COUNT) buckets.delete(key);
    }
    if (!buckets.has(index)) buckets.set(index, { attempts: new Set(), successes: new Set() });
    const bucket = buckets.get(index);
    bucket.attempts.add(id);
    if (success) bucket.successes.add(id);
  }

  function summary(now = Date.now()) {
    const end = indexAt(now);
    const minutes = [];
    const distinct = new Set();
    let repeated;
    for (let i = Math.max(0, end - WINDOW_COUNT); i < end; i++) {
      const bucket = buckets.get(i);
      const ids = bucket?.successes || new Set();
      for (const id of ids) distinct.add(id);
      if (!repeated) repeated = new Set(ids);
      else for (const id of repeated) if (!ids.has(id)) repeated.delete(id);
      minutes.push({
        end: new Date(start + (i + 1) * MINUTE).toISOString(),
        attempted: bucket?.attempts.size || 0,
        successful: ids.size,
      });
    }
    return {
      minutes, distinct: distinct.size,
      everyMinute: minutes.length === WINDOW_COUNT ? repeated.size : null,
    };
  }
  function verifiedIn(id, now) {
    const results = [];
    const end = indexAt(now);
    for (let i = Math.max(0, end - WINDOW_COUNT); i < end; i++) {
      results.push(buckets.get(i)?.successes.has(id) ?? false);
    }
    return results;
  }
  return { record, summary, verifiedIn };
}
