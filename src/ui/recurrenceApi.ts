import { invoke } from "@tauri-apps/api/core";

export type RecurrenceKind = "fixed" | "variable";
export type RecurrenceContext = "home" | "factory";
export type RecurrenceState = "awaiting_value" | "payable" | "paid" | "overdue";

export type RecurrenceObligation = {
  obligationId: number[];
  dueAtMs: string;
  state: RecurrenceState;
  amountCents: string | null;
};

export type RecurrencePeriodItem = {
  recurrenceId: number[];
  name: string;
  kind: RecurrenceKind;
  configuredAmountCents: string | null;
  context: RecurrenceContext;
  dueDay: number;
  obligation: RecurrenceObligation | null;
};

export type CreateFixedRecurrenceInput = {
  name: string;
  amountCents: string;
  context: RecurrenceContext;
  dueDay: number;
  periodYear: number;
  periodMonth: number;
};

export type CreateVariableRecurrenceInput = Omit<
  CreateFixedRecurrenceInput,
  "amountCents"
>;

export type GenerateObligationInput = {
  recurrenceId: number[];
  periodYear: number;
  periodMonth: number;
};

export type ObligationAmountInput = {
  obligationId: number[];
  amountCents: string;
};

export type PayRecurrenceInput = {
  obligationId: number[];
  accountId: number[];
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
    parsed >= (allowNegative ? I64_MIN : 1n) &&
    parsed <= I64_MAX
  );
}

function validState(value: unknown): value is RecurrenceState {
  return (
    value === "awaiting_value" ||
    value === "payable" ||
    value === "paid" ||
    value === "overdue"
  );
}

function validObligation(
  obligationId: unknown,
  dueAtMs: unknown,
  state: unknown,
  amountCents: unknown,
): obligationId is number[] {
  if (
    !validId(obligationId) ||
    !validI64(dueAtMs, true) ||
    !validState(state)
  ) {
    return false;
  }
  return state === "awaiting_value"
    ? amountCents === null
    : validI64(amountCents, false);
}

function validPeriod(periodYear: number, periodMonth: number): boolean {
  return (
    Number.isInteger(periodYear) &&
    periodYear >= 1 &&
    periodYear <= 9999 &&
    Number.isInteger(periodMonth) &&
    periodMonth >= 1 &&
    periodMonth <= 12
  );
}

export async function listRecurrencePeriod(
  periodYear: number,
  periodMonth: number,
): Promise<RecurrencePeriodItem[]> {
  if (!validPeriod(periodYear, periodMonth)) {
    throw new Error("RECURRENCE_INVALID");
  }
  const rows = await invoke<unknown>("list_recurrence_period", {
    periodYear,
    periodMonth,
  });
  if (!Array.isArray(rows)) throw new Error("RECURRENCE_RESPONSE_INVALID");

  return rows.map((row) => {
    if (
      !Array.isArray(row) ||
      row.length !== 10 ||
      !validId(row[0]) ||
      typeof row[1] !== "string" ||
      (row[2] !== "fixed" && row[2] !== "variable") ||
      (row[2] === "fixed" ? !validI64(row[3], false) : row[3] !== null) ||
      (row[4] !== "home" && row[4] !== "factory") ||
      !Number.isInteger(row[5]) ||
      row[5] < 1 ||
      row[5] > 31
    ) {
      throw new Error("RECURRENCE_RESPONSE_INVALID");
    }

    const hasObligation = row[6] !== null;
    if (
      hasObligation
        ? !validObligation(row[6], row[7], row[8], row[9])
        : row[7] !== null || row[8] !== null || row[9] !== null
    ) {
      throw new Error("RECURRENCE_RESPONSE_INVALID");
    }

    return {
      recurrenceId: row[0],
      name: row[1],
      kind: row[2],
      configuredAmountCents: row[3],
      context: row[4],
      dueDay: row[5],
      obligation: hasObligation
        ? {
            obligationId: row[6],
            dueAtMs: row[7],
            state: row[8],
            amountCents: row[9],
          }
        : null,
    };
  });
}

export function createFixedRecurrence(
  input: CreateFixedRecurrenceInput,
): Promise<void> {
  return invoke("create_fixed_recurrence", input);
}

export function createVariableRecurrence(
  input: CreateVariableRecurrenceInput,
): Promise<void> {
  return invoke("create_variable_recurrence", input);
}

export function generateFixedObligation(
  input: GenerateObligationInput,
): Promise<void> {
  return invoke("generate_fixed_obligation", input);
}

export function generateVariableObligation(
  input: GenerateObligationInput,
): Promise<void> {
  return invoke("generate_variable_obligation", input);
}

export function supplyObligationAmount(
  input: ObligationAmountInput,
): Promise<void> {
  return invoke("supply_obligation_amount", input);
}

export function markObligationOverdue(input: {
  obligationId: number[];
}): Promise<void> {
  return invoke("mark_obligation_overdue", input);
}

export function payRecurrence(input: PayRecurrenceInput): Promise<void> {
  return invoke("pay_recurrence", input);
}
