import { invoke } from "@tauri-apps/api/core";
import { afterEach, expect, test, vi } from "vitest";
import {
  createFixedRecurrence,
  createVariableRecurrence,
  generateFixedObligation,
  generateVariableObligation,
  listRecurrencePeriod,
  markObligationOverdue,
  payRecurrence,
  supplyObligationAmount,
} from "./recurrenceApi";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

afterEach(() => vi.resetAllMocks());

const recurrenceId = Array.from({ length: 16 }, (_, index) => index);
const obligationId = Array(16).fill(5);
const accountId = Array(16).fill(6);

test("converte somente a projeção mínima da competência", async () => {
  vi.mocked(invoke).mockResolvedValue([
    [
      recurrenceId,
      "Aluguel",
      "fixed",
      "125000",
      "home",
      5,
      obligationId,
      "1800000000000",
      "payable",
      "125000",
    ],
  ]);

  await expect(listRecurrencePeriod(2026, 11)).resolves.toEqual([
    {
      recurrenceId,
      name: "Aluguel",
      kind: "fixed",
      configuredAmountCents: "125000",
      context: "home",
      dueDay: 5,
      obligation: {
        obligationId,
        dueAtMs: "1800000000000",
        state: "payable",
        amountCents: "125000",
      },
    },
  ]);
  expect(invoke).toHaveBeenCalledWith("list_recurrence_period", {
    periodYear: 2026,
    periodMonth: 11,
  });
});

test("rejeita configuração ou obrigação wire malformada", async () => {
  vi.mocked(invoke).mockResolvedValue([
    [
      recurrenceId,
      "Energia",
      "variable",
      "0",
      "factory",
      31,
      null,
      null,
      null,
      null,
    ],
  ]);

  await expect(listRecurrencePeriod(2026, 2)).rejects.toThrow(
    "RECURRENCE_RESPONSE_INVALID",
  );
});

test("envia requests mínimos aos comandos Tauri estreitos", async () => {
  vi.mocked(invoke).mockResolvedValue(undefined);

  await createFixedRecurrence({
    name: "Aluguel",
    amountCents: "125000",
    context: "home",
    dueDay: 5,
    periodYear: 2026,
    periodMonth: 11,
  });
  expect(invoke).toHaveBeenLastCalledWith("create_fixed_recurrence", {
    name: "Aluguel",
    amountCents: "125000",
    context: "home",
    dueDay: 5,
    periodYear: 2026,
    periodMonth: 11,
  });

  await createVariableRecurrence({
    name: "Energia",
    context: "factory",
    dueDay: 31,
    periodYear: 2026,
    periodMonth: 2,
  });
  expect(invoke).toHaveBeenLastCalledWith("create_variable_recurrence", {
    name: "Energia",
    context: "factory",
    dueDay: 31,
    periodYear: 2026,
    periodMonth: 2,
  });

  await generateFixedObligation({
    recurrenceId,
    periodYear: 2026,
    periodMonth: 12,
  });
  expect(invoke).toHaveBeenLastCalledWith("generate_fixed_obligation", {
    recurrenceId,
    periodYear: 2026,
    periodMonth: 12,
  });

  await generateVariableObligation({
    recurrenceId,
    periodYear: 2026,
    periodMonth: 12,
  });
  expect(invoke).toHaveBeenLastCalledWith("generate_variable_obligation", {
    recurrenceId,
    periodYear: 2026,
    periodMonth: 12,
  });

  await supplyObligationAmount({ obligationId, amountCents: "1250" });
  expect(invoke).toHaveBeenLastCalledWith("supply_obligation_amount", {
    obligationId,
    amountCents: "1250",
  });

  await markObligationOverdue({ obligationId });
  expect(invoke).toHaveBeenLastCalledWith("mark_obligation_overdue", {
    obligationId,
  });

  await payRecurrence({ obligationId, accountId });
  expect(invoke).toHaveBeenLastCalledWith("pay_recurrence", {
    obligationId,
    accountId,
  });
  expect(invoke).toHaveBeenCalledTimes(7);
});
