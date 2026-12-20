import { parseEntryAmountCents } from "./entryInput";

const I64_MAX = 9_223_372_036_854_775_807n;
const WHOLE_NUMBER = /^[0-9]+$/;
const PERCENT = /^([0-9]+)(?:,([0-9]{1,2}))?$/;

export function parseSaleQuantity(input: string): string | null {
  if (!WHOLE_NUMBER.test(input)) return null;
  const quantity = BigInt(input);
  if (quantity <= 0n || quantity > I64_MAX) return null;
  return quantity.toString();
}

export function parseSalePercentageBasisPoints(input: string): string | null {
  const match = PERCENT.exec(input);
  if (!match) return null;
  const whole = BigInt(match[1]);
  const fraction = BigInt((match[2] ?? "").padEnd(2, "0"));
  const basisPoints = whole * 100n + fraction;
  return basisPoints <= 10_000n ? basisPoints.toString() : null;
}

export function formatSaleCentsInput(cents: string): string {
  const amount = BigInt(cents);
  return `${amount / 100n},${(amount % 100n).toString().padStart(2, "0")}`;
}

export function parseSaleAmountCents(input: string): string | null {
  return parseEntryAmountCents(input);
}
