interface Point {
  x: number;
  y: number;
}

// Keep each Bézier segment between its endpoints, even at a sudden reversal.
export function overviewPath(points: Point[]) {
  const slopes = points.map(({ y }, index) => {
    const before = points[index - 1];
    const after = points[index + 1];
    if (!before) return (after?.y ?? y) - y;
    if (!after) return y - before.y;
    const left = y - before.y;
    const right = after.y - y;
    return left * right <= 0 ? 0 : 2 * left * right / (left + right);
  });
  return points.map(({ x, y }, index) => {
    const previous = points[index - 1];
    if (!previous) return `M${x},${y}`;
    const dx = (x - previous.x) / 3;
    const y1 = previous.y + slopes[index - 1]! / 3;
    const y2 = y - slopes[index]! / 3;
    return `C${previous.x + dx},${y1} ${x - dx},${y2} ${x},${y}`;
  }).join(' ');
}
