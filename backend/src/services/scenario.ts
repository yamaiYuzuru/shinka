import { z } from "zod";
import { Decimal as D } from "decimal.js";
import { amount } from "./ledger.js";
const rate = amount.refine(
  (s) => amount.safeParse(s).success && new D(s).lte(100),
);
export const scenario = z.strictObject({
  capital: amount,
  savings: amount,
  priceReturn: z
    .string()
    .regex(/^-?\d{1,3}(\.\d{1,6})?$/)
    .refine(
      (s) =>
        amount.safeParse(s.replace(/^-/, "")).success &&
        new D(s).gt(-100) &&
        new D(s).lte(100),
    ),
  yield: rate,
  growth: rate,
  interest: rate,
  fee: amount,
  tax: rate,
  years: z.coerce.number().int().min(1).max(60),
});
export function simulate(s: z.infer<typeof scenario>) {
  const net = new D(1).minus(new D(s.tax).div(100));
  const priceFactor = new D(s.priceReturn)
    .div(100)
    .add(1)
    .pow(new D(1).div(12));
  const interest = new D(s.interest).div(1200).mul(net);
  return Object.entries({
    immediate: 1,
    monthly: 1,
    quarterly: 3,
    annual: 12,
    cash: 0,
  }).map(([strategy, period]) => {
    let capital = new D(s.capital),
      cash = new D(0),
      income = new D(0),
      fees = new D(0);
    let yieldRate = new D(s.yield).div(1200);
    const history = [];
    for (let month = 1; month <= s.years * 12; month++) {
      // Monthly distributions on opening market value. Cash earns interest starting next month.
      const payment = capital.mul(yieldRate).mul(net);
      income = income.add(payment);
      cash = cash.mul(interest.add(1)).add(payment);
      capital = capital.mul(priceFactor).add(s.savings);
      if (period && month % period === 0 && cash.gt(s.fee)) {
        capital = capital.add(cash).sub(s.fee);
        fees = fees.add(s.fee);
        cash = new D(0);
      }
      if (month % 12 === 0) {
        history.push(capital.add(cash).toFixed(2));
        yieldRate = yieldRate.mul(new D(s.growth).div(100).add(1));
      }
    }
    return {
      strategy,
      total: history.at(-1),
      history,
      cash: cash.toFixed(2),
      income: income.toFixed(2),
      fees: fees.toFixed(2),
    };
  });
}
