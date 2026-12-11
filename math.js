// Pure functions shared by the visualizations and numerical verification.
export const EXACT_VOLUME = 256 * Math.PI / 15;
export function partition(method, n) {
  const step = (method === 'shells' ? 4 : 2) / n;
  return Array.from({ length: n }, (_, i) => {
    const left = i * step, right = (i + 1) * step, mid = (left + right) / 2;
    const radius = method === 'shells' ? 4 - mid : 4 - mid * mid;
    const height = method === 'shells' ? Math.sqrt(mid) : step;
    const volume = method === 'shells' ? 2 * Math.PI * radius * height * step : Math.PI * radius * radius * step;
    return { left, right, mid, radius, height, step, volume };
  });
}
export function sumPieces(method, n) { return partition(method, n).reduce((sum, p) => sum + p.volume, 0); }
