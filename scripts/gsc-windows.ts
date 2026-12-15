export function gscWindows(anchor: Date) {
  const shift = (date: Date, days: number) => {
    const result = new Date(date);
    result.setUTCDate(result.getUTCDate() + days);
    return result;
  };
  const currentEnd = shift(anchor, -2);
  const currentStart = shift(currentEnd, -6);
  const previousEnd = shift(currentStart, -1);
  const previousStart = shift(previousEnd, -6);
  return { currentStart, currentEnd, previousStart, previousEnd };
}
