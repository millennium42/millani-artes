import { parseEntryAmountCents } from "./entryInput";

const I64_MAX = 9_223_372_036_854_775_807n;
const QUANTITY = /^[0-9]+$/;
const PERCENT = /^[0-9]{1,3}(?:,[0-9]{1,2})?$/;
const LOCAL_DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

export type SaleDiscount =
  | { type: "amount"; amountCents: string }
  | { type: "percent"; basisPoints: string };

export function parseSaleQuantity(input: string): string | null {
  if (!QUANTITY.test(input)) return null;
  const quantity = BigInt(input);
  return quantity > 0n && quantity <= I64_MAX ? quantity.toString() : null;
}

export function parsePercentBasisPoints(input: string): string | null {
  if (!PERCENT.test(input)) return null;
  const [whole, fraction = ""] = input.split(",");
  const basisPoints = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
  return basisPoints <= 10_000n ? basisPoints.toString() : null;
}

export function parseSaleDiscount(
  type: SaleDiscount["type"],
  input: string,
): SaleDiscount | null {
  if (type === "amount") {
    const amountCents = parseEntryAmountCents(input);
    return amountCents === null ? null : { type, amountCents };
  }
  const basisPoints = parsePercentBasisPoints(input);
  return basisPoints === null ? null : { type, basisPoints };
}

export function saleLineTotalCents(
  quantity: string,
  unitPriceCents: string,
  discount: SaleDiscount,
): string | null {
  try {
    const count = BigInt(quantity);
    const price = BigInt(unitPriceCents);
    if (count <= 0n || price < 0n || count > I64_MAX || price > I64_MAX) {
      return null;
    }
    const gross = count * price;
    const amount =
      discount.type === "amount"
        ? BigInt(discount.amountCents)
        : (gross * BigInt(discount.basisPoints) + 5_000n) / 10_000n;
    if (amount < 0n || amount > gross) return null;
    const total = gross - amount;
    return total <= I64_MAX ? total.toString() : null;
  } catch {
    return null;
  }
}

export function parseSaleDueAtMs(input: string): string | null {
  const match = LOCAL_DATE_TIME.exec(input);
  if (!match) return null;
  const [, yearText, monthText, dayText, hourText, minuteText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const date = new Date(year, month - 1, day, hour, minute);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day ||
    date.getHours() !== hour ||
    date.getMinutes() !== minute
  ) {
    return null;
  }
  const timestamp = date.getTime();
  return Number.isSafeInteger(timestamp) && timestamp >= 0
    ? String(timestamp)
    : null;
}

export function formatSaleCents(cents: string): string {
  const value = BigInt(cents);
  const sign = value < 0n ? "-" : "";
  const absolute = value < 0n ? -value : value;
  return `${sign}${(absolute / 100n).toString()},${(absolute % 100n)
    .toString()
    .padStart(2, "0")}`;
}
