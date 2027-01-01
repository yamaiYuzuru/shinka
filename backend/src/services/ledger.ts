import { Decimal as D } from "decimal.js";
import { z } from "zod";
import { fail } from "../utils/error.js";
D.set({
  precision: 48,
  rounding: D.ROUND_HALF_EVEN,
  toExpNeg: -50,
  toExpPos: 60,
});
export const amount = z.string().regex(/^(0|[1-9]\d{0,15})(\.\d{1,12})?$/);
export const positive = amount.refine((s) => /[1-9]/.test(s));
export const currency = z.string().regex(/^[A-Z]{3}$/);
export const asset = z.strictObject({
  name: z.string().trim().min(1).max(120),
  symbol: z.string().regex(/^[A-Z0-9.:-]{1,24}$/),
  exchange: z.string().regex(/^[A-Z0-9_-]{2,24}$/),
  currency,
  isin: z
    .string()
    .regex(/^[A-Z]{2}[A-Z0-9]{9}\d$/)
    .optional(),
  wkn: z
    .string()
    .regex(/^[A-Z0-9]{6}$/)
    .optional(),
  type: z.enum(["stock", "etf"]).default("stock"),
  sector: z.string().max(80).optional(),
  country: z.string().max(80).optional(),
  alphaSymbol: z
    .string()
    .regex(/^[A-Z0-9.-]{1,30}$/)
    .optional(),
});
export const entry = z.strictObject({
  id: z.string().regex(/^[a-zA-Z0-9-]{1,64}$/),
  date: z.iso.date().refine((d) => d <= new Date().toISOString().slice(0, 10)),
  type: z.enum([
    "deposit",
    "withdrawal",
    "buy",
    "sell",
    "dividend",
    "interest",
    "split",
    "reinvest",
  ]),
  asset: z.uuid().optional(),
  quantity: positive.default("1"),
  price: amount,
  currency,
  fx: positive.optional(),
  fee: amount.default("0"),
  tax: amount.default("0"),
});
export type Entry = z.infer<typeof entry>;
const zero = () => new D(0);
export function replay(
  entries: Entry[],
  base: string,
  marks: Record<string, string> = {},
) {
  let cash = zero(),
    invested = zero(),
    realized = zero(),
    dividends = zero(),
    grossDividends = zero(),
    interest = zero(),
    cost = zero(),
    value = zero(),
    complete = true;
  const positions: Record<
    string,
    { units: D; cost: D; dividends: D; realized: D }
  > = {};
  const history = [],
    annual: Record<string, D> = {},
    income: Record<string, D> = {};
  for (const e of [...entries].sort((a, b) => a.date.localeCompare(b.date))) {
    const fx = new D(e.fx || 1),
      q = new D(e.quantity),
      gross = fx.mul(e.price),
      fees = fx.mul(new D(e.fee).add(e.tax));
    if (e.currency === base ? !fx.eq(1) : !e.fx) fail(422, "fx_required");
    const trade = ["buy", "reinvest", "sell"].includes(e.type);
    if (!trade && e.type !== "split" && !q.eq(1)) fail(422, "quantity");
    if (e.type === "deposit" || e.type === "withdrawal") {
      const flow = e.type === "deposit" ? gross : gross.neg();
      invested = invested.add(flow);
      cash = cash.add(flow).sub(fees);
      realized = realized.sub(fees);
    } else if (e.type === "interest") {
      interest = interest.add(gross).sub(fees);
      cash = cash.add(gross).sub(fees);
    } else {
      if (!e.asset) fail(422, "asset_required");
      const p = (positions[e.asset] ??= {
        units: zero(),
        cost: zero(),
        dividends: zero(),
        realized: zero(),
      });
      if (e.type === "dividend") {
        const net = gross.sub(fees);
        dividends = dividends.add(net);
        p.dividends = p.dividends.add(net);
        cash = cash.add(net);
        const month = e.date.slice(0, 7);
        income[month] = (income[month] || zero()).add(net);
        const year = month.slice(0, 4);
        grossDividends = grossDividends.add(gross);
        annual[year] = (annual[year] || zero()).add(net);
      } else if (e.type === "split") {
        if (!gross.isZero() || !fees.isZero() || p.units.isZero())
          fail(422, "split");
        p.units = p.units.mul(q);
      } else if (e.type === "sell") {
        if (p.units.lt(q)) fail(422, "oversell");
        const basis = p.units.eq(q) ? p.cost : p.cost.mul(q).div(p.units);
        const proceeds = gross.mul(q).sub(fees),
          gain = proceeds.sub(basis);
        cash = cash.add(proceeds);
        p.units = p.units.sub(q);
        p.cost = p.cost.sub(basis);
        realized = realized.add(gain);
        p.realized = p.realized.add(gain);
      } else {
        const paid = gross.mul(q).add(fees);
        p.units = p.units.add(q);
        p.cost = p.cost.add(paid);
        cash = cash.sub(paid);
      }
    }
    if (cash.lt(0)) fail(422, "insufficient_cash");
    history.push({ date: e.date, cash });
  }
  const holdings = Object.entries(positions).map(([asset, p]) => {
    const market = p.units.isZero()
      ? zero()
      : marks[asset]
        ? p.units.mul(marks[asset])
        : null;
    if (market === null) complete = false;
    else value = value.add(market);
    cost = cost.add(p.cost);
    return {
      asset,
      ...p,
      average: p.units.gt(0) ? p.cost.div(p.units) : null,
      market,
      unrealized: market?.sub(p.cost) ?? null,
    };
  });
  return {
    base,
    cash,
    invested,
    cost,
    realized,
    dividends,
    interest,
    holdings,
    history,
    income,
    annual,
    grossDividends,
    dividendGrowth: Object.fromEntries(
      Object.entries(annual).map(([year, v]) => {
        const before = annual[String(Number(year) - 1)];
        return [
          year,
          before?.gt(0) ? v.sub(before).mul(100).div(before) : null,
        ];
      }),
    ),
    total: complete ? value.add(cash) : null,
    unrealized: complete ? value.sub(cost) : null,
    profit: complete ? value.add(cash).sub(invested) : null,
  };
}
