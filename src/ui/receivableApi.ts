import { invoke } from "@tauri-apps/api/core";

export type OpenReceivable = {
  receivableId: number[];
  saleId: number[];
  customerName: string;
  dueAtMs: string;
  remainingDueCents: string;
};

export type RecordReceivableReceiptInput = {
  receivableId: number[];
  accountId: number[];
  amountCents: string;
  context: "home" | "factory";
};

const I64_MIN = -(1n << 63n);
const I64_MAX = (1n << 63n) - 1n;

function validId(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    value.length === 16 &&
    value.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)
  );
}

function validI64(value: unknown, allowNegative: boolean): value is string {
  if (typeof value !== "string" || !/^-?(0|[1-9][0-9]*)$/.test(value)) {
    return false;
  }
  const parsed = BigInt(value);
  return (
    parsed.toString() === value &&
    parsed >= (allowNegative ? I64_MIN : 0n) &&
    parsed <= I64_MAX
  );
}

export async function listOpenReceivables(): Promise<OpenReceivable[]> {
  const rows = await invoke<unknown>("list_open_receivables");
  if (!Array.isArray(rows)) throw new Error("RECEIVABLE_RESPONSE_INVALID");

  return rows.map((row) => {
    if (
      !Array.isArray(row) ||
      row.length !== 5 ||
      !validId(row[0]) ||
      !validId(row[1]) ||
      typeof row[2] !== "string" ||
      !validI64(row[3], true) ||
      !validI64(row[4], false) ||
      BigInt(row[4]) <= 0n
    ) {
      throw new Error("RECEIVABLE_RESPONSE_INVALID");
    }
    return {
      receivableId: row[0],
      saleId: row[1],
      customerName: row[2],
      dueAtMs: row[3],
      remainingDueCents: row[4],
    };
  });
}

export function recordReceivableReceipt(
  input: RecordReceivableReceiptInput,
): Promise<void> {
  return invoke("record_receivable_receipt", input);
}
