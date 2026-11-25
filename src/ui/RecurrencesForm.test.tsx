// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { listAccounts } from "./entryApi";
import RecurrencesForm from "./RecurrencesForm";
import * as recurrenceApi from "./recurrenceApi";
import type { RecurrencePeriodItem } from "./recurrenceApi";

vi.mock("./entryApi", () => ({ listAccounts: vi.fn() }));
vi.mock("./recurrenceApi", () => ({
  createFixedRecurrence: vi.fn(),
  createVariableRecurrence: vi.fn(),
  generateFixedObligation: vi.fn(),
  generateVariableObligation: vi.fn(),
  listRecurrencePeriod: vi.fn(),
  markObligationOverdue: vi.fn(),
  payRecurrence: vi.fn(),
  supplyObligationAmount: vi.fn(),
}));

const accountId = Array(16).fill(6);
const obligationId = Array(16).fill(5);
const fixedRule = {
  recurrenceId: Array(16).fill(4),
  name: "Aluguel",
  kind: "fixed" as const,
  configuredAmountCents: "125000",
  context: "home" as const,
  dueDay: 5,
  obligation: {
    obligationId,
    dueAtMs: "1800000000000",
    state: "payable" as const,
    amountCents: "125000",
  },
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

function setup(rows: RecurrencePeriodItem[] = []) {
  vi.mocked(recurrenceApi.listRecurrencePeriod).mockResolvedValue(rows);
  vi.mocked(listAccounts).mockResolvedValue([
    { id: accountId, name: "Conta sintética" },
  ]);
  return render(<RecurrencesForm />);
}

test("lista regra e competência sem expor saldo de conta", async () => {
  setup([fixedRule]);

  expect(await screen.findByText("Aluguel")).toBeTruthy();
  expect(screen.getByText(/1\.250,00/)).toBeTruthy();
  expect(screen.getByText(/A pagar/)).toBeTruthy();
  expect(screen.queryByText(/saldo da conta/i)).toBeNull();
});

test("usa a competência e o vencimento em UTC−3 na virada do mês", async () => {
  vi.spyOn(Date, "now").mockReturnValue(Date.UTC(2026, 0, 1, 2, 59, 59, 999));
  const dueAtMs = String(Date.UTC(2026, 0, 1, 2, 59, 59, 999));
  setup([{ ...fixedRule, obligation: { ...fixedRule.obligation, dueAtMs } }]);

  expect(await screen.findByText(/Vencimento: 31\/12\/2025/)).toBeTruthy();
  expect(recurrenceApi.listRecurrencePeriod).toHaveBeenCalledWith(2025, 12);
});

test("cria regra variável e sua primeira competência sem valor fictício", async () => {
  const user = userEvent.setup();
  setup();

  await user.type(
    screen.getByRole("textbox", { name: "Nome da recorrência" }),
    "Energia",
  );
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Tipo de recorrência" }),
    "variable",
  );
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Contexto" }),
    "factory",
  );
  await user.clear(
    screen.getByRole("spinbutton", { name: "Dia de vencimento" }),
  );
  await user.type(
    screen.getByRole("spinbutton", { name: "Dia de vencimento" }),
    "31",
  );
  await user.clear(
    screen.getByRole("spinbutton", { name: "Ano da competência" }),
  );
  await user.type(
    screen.getByRole("spinbutton", { name: "Ano da competência" }),
    "2026",
  );
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Mês da competência" }),
    "2",
  );
  await user.click(screen.getByRole("button", { name: "Criar recorrência" }));

  expect(recurrenceApi.createVariableRecurrence).toHaveBeenCalledWith({
    name: "Energia",
    context: "factory",
    dueDay: 31,
    periodYear: 2026,
    periodMonth: 2,
  });
  expect(recurrenceApi.createFixedRecurrence).not.toHaveBeenCalled();
});

test("cria regra fixa com centavos positivos", async () => {
  const user = userEvent.setup();
  setup();

  await screen.findByText("Nenhuma recorrência cadastrada.");
  await user.type(
    screen.getByRole("textbox", { name: "Nome da recorrência" }),
    "Condomínio",
  );
  await user.type(
    screen.getByRole("textbox", { name: "Valor mensal (R$)" }),
    "1250,00",
  );
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Contexto" }),
    "home",
  );
  await user.click(screen.getByRole("button", { name: "Criar recorrência" }));

  expect(recurrenceApi.createFixedRecurrence).toHaveBeenCalledWith({
    name: "Condomínio",
    amountCents: "125000",
    context: "home",
    dueDay: 1,
    periodYear: expect.any(Number),
    periodMonth: expect.any(Number),
  });
});

test("não cria regra fixa com valor zero", async () => {
  const user = userEvent.setup();
  setup();

  await screen.findByText("Nenhuma recorrência cadastrada.");
  await user.type(
    screen.getByRole("textbox", { name: "Nome da recorrência" }),
    "Condomínio",
  );
  await user.type(
    screen.getByRole("textbox", { name: "Valor mensal (R$)" }),
    "0",
  );
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Contexto" }),
    "home",
  );
  await user.click(screen.getByRole("button", { name: "Criar recorrência" }));

  expect(recurrenceApi.createFixedRecurrence).not.toHaveBeenCalled();
  expect(await screen.findByRole("alert")).toBeTruthy();
});

test("recupera resultado de escrita incerto antes de permitir nova tentativa", async () => {
  const user = userEvent.setup();
  setup();
  vi.mocked(recurrenceApi.createFixedRecurrence).mockRejectedValueOnce(
    "SQL C:\\private\\millani.sqlite Cliente sintético",
  );

  await screen.findByText("Nenhuma recorrência cadastrada.");
  await user.type(
    screen.getByRole("textbox", { name: "Nome da recorrência" }),
    "Condomínio",
  );
  await user.type(
    screen.getByRole("textbox", { name: "Valor mensal (R$)" }),
    "125,00",
  );
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Contexto" }),
    "home",
  );
  await user.click(screen.getByRole("button", { name: "Criar recorrência" }));

  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("O resultado não foi confirmado.");
  expect(alert.textContent).not.toContain("private");
  const submit = screen.getByRole("button", { name: "Criar recorrência" });
  expect(submit.matches(":disabled")).toBe(true);
  await user.click(submit);
  expect(recurrenceApi.createFixedRecurrence).toHaveBeenCalledTimes(1);
  await user.click(
    await screen.findByRole("button", {
      name: "Conferi a competência atualizada; permitir nova tentativa",
    }),
  );
  expect(submit.matches(":disabled")).toBe(false);
});

test("mostra falha de leitura sem habilitar escrita", async () => {
  const user = userEvent.setup();
  vi.mocked(recurrenceApi.listRecurrencePeriod).mockRejectedValueOnce(
    "hidden path",
  );
  vi.mocked(listAccounts).mockResolvedValue([]);
  render(<RecurrencesForm />);

  expect(
    await screen.findByText("Não foi possível carregar a competência."),
  ).toBeTruthy();
  const submit = screen.getByRole("button", { name: "Criar recorrência" });
  expect(submit.matches(":disabled")).toBe(true);
  await user.click(submit);
  expect(recurrenceApi.createFixedRecurrence).not.toHaveBeenCalled();
  expect(
    screen.getByRole("button", { name: "Atualizar competência" }),
  ).toBeTruthy();
});

test("gera a competência seguinte para uma regra existente", async () => {
  const user = userEvent.setup();
  const variable = {
    recurrenceId: Array(16).fill(7),
    name: "Energia",
    kind: "variable" as const,
    configuredAmountCents: null,
    context: "factory" as const,
    dueDay: 5,
    obligation: null,
  };
  setup([variable]);

  await user.click(
    await screen.findByRole("button", {
      name: "Gerar competência para Energia",
    }),
  );
  expect(recurrenceApi.generateVariableObligation).toHaveBeenCalledWith({
    recurrenceId: variable.recurrenceId,
    periodYear: expect.any(Number),
    periodMonth: expect.any(Number),
  });
});

test("informa valor variável e paga na conta selecionada", async () => {
  const user = userEvent.setup();
  const variable = {
    recurrenceId: Array(16).fill(7),
    name: "Energia",
    kind: "variable" as const,
    configuredAmountCents: null,
    context: "factory" as const,
    dueDay: 5,
    obligation: {
      obligationId,
      dueAtMs: "1800000000000",
      state: "awaiting_value" as const,
      amountCents: null,
    },
  };
  const payable = {
    ...variable,
    obligation: {
      ...variable.obligation,
      state: "payable" as const,
      amountCents: "4250",
    },
  };
  vi.mocked(recurrenceApi.listRecurrencePeriod)
    .mockResolvedValue([payable])
    .mockResolvedValueOnce([variable])
    .mockResolvedValueOnce([payable]);
  vi.mocked(listAccounts).mockResolvedValue([
    { id: accountId, name: "Conta sintética" },
  ]);
  render(<RecurrencesForm />);

  const amount = await screen.findByRole("textbox", {
    name: "Valor de Energia (R$)",
  });
  await user.type(amount, "42,50");
  await user.click(
    screen.getByRole("button", { name: "Informar valor de Energia" }),
  );
  expect(recurrenceApi.supplyObligationAmount).toHaveBeenCalledWith({
    obligationId,
    amountCents: "4250",
  });

  await screen.findByRole("button", { name: "Pagar Energia" });
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Conta para pagamento" }),
    accountId.join(","),
  );
  await user.click(screen.getByRole("button", { name: "Pagar Energia" }));
  expect(recurrenceApi.payRecurrence).toHaveBeenCalledWith({
    obligationId,
    accountId,
  });
});

test("só oferece transição para vencida quando due_at_ms passou", async () => {
  vi.spyOn(Date, "now").mockReturnValue(1800000000001);
  setup([
    {
      ...fixedRule,
      obligation: {
        ...fixedRule.obligation,
        dueAtMs: "1000",
      },
    },
  ]);

  await screen.findByText("Aluguel");
  expect(
    screen.getByRole("button", { name: "Marcar vencida Aluguel" }),
  ).toBeTruthy();
});
