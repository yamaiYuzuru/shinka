import { Decimal as D } from "decimal.js";
import type { Entry } from "./ledger.js";
type Point = { date: string; total: string | null; invested: string };
export function annualized(entries: Entry[], end: string, final: D) {
  const flows = new Map<string, D>();
  for (const e of entries)
    if (e.type === "deposit" || e.type === "withdrawal") {
      const amount = new D(e.price)
        .mul(e.fx ?? 1)
        .mul(e.type === "deposit" ? -1 : 1);
      flows.set(e.date, (flows.get(e.date) ?? new D(0)).add(amount));
    }
  flows.set(end, (flows.get(end) ?? new D(0)).add(final));
  const series = [...flows]
    .sort(([a], [b]) => a.localeCompare(b))
    .filter(([, v]) => !v.isZero());
  // Avoid ambiguous roots for non-conventional cash flow sequences.
  if (
    series.length < 2 ||
    series[0][1].gte(0) ||
    series.at(-1)![1].lte(0) ||
    series.some(([, v], i) => i > 0 && v.lt(0) && series[i - 1][1].gt(0))
  )
    return null;
  const terms = series.map(([date, v]) => ({
    years: new D(Date.parse(date) - Date.parse(series[0][0])).div(31536000000),
    v,
  }));
  function npv(factor: D) {
    return terms.reduce(
      (sum, t) => sum.add(t.v.div(factor.pow(t.years))),
      new D(0),
    );
  }
  let lo = new D("0.000001"),
    hi = new D(10000);
  if (terms.length > 500 || npv(lo).lte(0) || npv(hi).gte(0)) return null;
  for (let i = 0; i < 60; i++) {
    const mid = lo.add(hi).div(2);
    if (npv(mid).gt(0)) lo = mid;
    else hi = mid;
  }
  return lo.sub(1).mul(100).toFixed(8);
}
export function linked(points: Point[]) {
  let factor = new D(1),
    daily: D | null = null,
    complete = true;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i];
    if (a.total == null || b.total == null || new D(a.total).lte(0)) {
      complete = false;
      daily = null;
      continue;
    }
    const flow = new D(b.invested).sub(a.invested);
    const ratio = new D(b.total).sub(flow).div(a.total);
    factor = factor.mul(ratio);
    daily =
      Date.parse(b.date) - Date.parse(a.date) === 86400000
        ? ratio.sub(1).mul(100)
        : null;
  }
  return {
    daily,
    twr: complete && points.length >= 2 ? factor.sub(1).mul(100) : null,
  };
}
