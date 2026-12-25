/** Days until a percentage reaches 100 along its straight-line trend. Null when it is not
 *  rising, when there is less than a day to go by, or when it is more than 60 days away. */
export function daysUntilFull(points: [number, number][] | undefined): number | null {
  if (!points || points.length < 12 || points[points.length - 1][0] - points[0][0] < 86400) return null
  const n = points.length
  const x = points.reduce((s, p) => s + p[0], 0) / n
  const y = points.reduce((s, p) => s + p[1], 0) / n
  const slope = points.reduce((s, p) => s + (p[0] - x) * (p[1] - y), 0) / points.reduce((s, p) => s + (p[0] - x) ** 2, 0)
  if (!(slope > 0)) return null
  const days = Math.ceil((100 - points[n - 1][1]) / slope / 86400)
  return days > 0 && days <= 60 ? days : null
}
