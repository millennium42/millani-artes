// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { listAccounts } from "./entryApi";
import ReceivablesForm from "./ReceivablesForm";
import * as receivableApi from "./receivableApi";

vi.mock("./entryApi", () => ({ listAccounts: vi.fn() }));
vi.mock("./receivableApi", () => ({
  listOpenReceivables: vi.fn(),
  recordReceivableReceipt: vi.fn(),
}));

const receivableId = Array(16).fill(1);
const saleId = Array(16).fill(2);
const accountId = Array(16).fill(3);
const openReceivable = {
  receivableId,
  saleId,
  customerName: "Cliente sintético",
  dueAtMs: "1800000000000",
  remainingDueCents: "1000",
};

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

async function selectPayment(user: ReturnType<typeof userEvent.setup>) {
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Conta de entrada" }),
    accountId.join(","),
  );
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Contexto" }),
    "factory",
  );
}

test("lista cliente e saldo restantes, sem precisar carregar telefone", async () => {
  vi.mocked(receivableApi.listOpenReceivables).mockResolvedValueOnce([
    openReceivable,
  ]);
  vi.mocked(listAccounts).mockResolvedValueOnce([
    { id: accountId, name: "Conta sintética" },
  ]);
  render(<ReceivablesForm />);

  expect(await screen.findByText("Cliente sintético")).toBeTruthy();
  expect(screen.getByRole("radio").closest("label")?.textContent).toContain(
    "Saldo: R$ 10,00",
  );
  expect(screen.queryByText(/telefone/i)).toBeNull();
});

test("registra parcela na conta/contexto escolhidos e atualiza a lista", async () => {
  const user = userEvent.setup();
  vi.mocked(receivableApi.listOpenReceivables)
    .mockResolvedValueOnce([openReceivable])
    .mockResolvedValueOnce([]);
  vi.mocked(listAccounts).mockResolvedValueOnce([
    { id: accountId, name: "Conta sintética" },
  ]);
  vi.mocked(receivableApi.recordReceivableReceipt).mockResolvedValueOnce(
    undefined,
  );
  render(<ReceivablesForm />);

  await screen.findByText("Cliente sintético");
  await selectPayment(user);
  await user.type(
    screen.getByRole("textbox", { name: "Valor recebido (R$)" }),
    "4,50",
  );
  await user.click(
    screen.getByRole("button", { name: "Registrar recebimento" }),
  );

  expect(receivableApi.recordReceivableReceipt).toHaveBeenCalledWith({
    receivableId,
    accountId,
    amountCents: "450",
    context: "factory",
  });
  expect(await screen.findByText("Recebimento registrado.")).toBeTruthy();
  expect(await screen.findByText("Nenhuma pendência aberta.")).toBeTruthy();
  expect(receivableApi.listOpenReceivables).toHaveBeenCalledTimes(2);
});

test("exibe vencimento fora da faixa de Date sem quebrar a lista", async () => {
  vi.mocked(receivableApi.listOpenReceivables).mockResolvedValueOnce([
    { ...openReceivable, dueAtMs: "9223372036854775807" },
  ]);
  vi.mocked(listAccounts).mockResolvedValueOnce([]);
  render(<ReceivablesForm />);

  expect(await screen.findByText("data inválida")).toBeTruthy();
});

test("atualiza contas após App sinalizar novo cadastro", async () => {
  vi.mocked(receivableApi.listOpenReceivables).mockResolvedValue([
    openReceivable,
  ]);
  vi.mocked(listAccounts)
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ id: accountId, name: "Conta sintética" }]);
  const { rerender } = render(<ReceivablesForm accountRefreshKey={0} />);
  await screen.findByText("Cliente sintético");

  rerender(<ReceivablesForm accountRefreshKey={1} />);

  expect(
    await screen.findByRole("option", { name: "Conta sintética" }),
  ).toBeTruthy();
  expect(listAccounts).toHaveBeenCalledTimes(2);
});

test("não envia valor maior que o devido exibido", async () => {
  const user = userEvent.setup();
  vi.mocked(receivableApi.listOpenReceivables).mockResolvedValueOnce([
    openReceivable,
  ]);
  vi.mocked(listAccounts).mockResolvedValueOnce([
    { id: accountId, name: "Conta sintética" },
  ]);
  render(<ReceivablesForm />);

  await screen.findByText("Cliente sintético");
  await selectPayment(user);
  await user.type(
    screen.getByRole("textbox", { name: "Valor recebido (R$)" }),
    "10,01",
  );
  await user.click(
    screen.getByRole("button", { name: "Registrar recebimento" }),
  );

  expect(receivableApi.recordReceivableReceipt).not.toHaveBeenCalled();
  expect((await screen.findByRole("alert")).textContent).toContain(
    "O valor deve ser positivo e não pode superar o saldo devido.",
  );
});

test("resultado IPC ambíguo exige revisão antes de habilitar nova tentativa", async () => {
  const user = userEvent.setup();
  vi.mocked(receivableApi.listOpenReceivables)
    .mockResolvedValueOnce([openReceivable])
    .mockResolvedValueOnce([openReceivable]);
  vi.mocked(listAccounts).mockResolvedValueOnce([
    { id: accountId, name: "Conta sintética" },
  ]);
  vi.mocked(receivableApi.recordReceivableReceipt).mockRejectedValueOnce(
    "SQL path=C:\\private\\db.sqlite Cliente sintético",
  );
  render(<ReceivablesForm />);

  await screen.findByText("Cliente sintético");
  await selectPayment(user);
  const amount = screen.getByRole("textbox", { name: "Valor recebido (R$)" });
  await user.type(amount, "2,00");
  await user.click(
    screen.getByRole("button", { name: "Registrar recebimento" }),
  );

  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("O resultado não foi confirmado.");
  expect(alert.textContent).not.toContain("private");
  expect(alert.textContent).not.toContain("SQL");
  expect((amount as HTMLInputElement).value).toBe("2,00");

  await user.clear(amount);
  await user.type(amount, "2,01");
  expect(
    (
      screen.getByRole("button", {
        name: "Registrar recebimento",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  await user.click(
    screen.getByRole("button", {
      name: "Conferi o saldo atualizado; permitir nova tentativa",
    }),
  );
  expect(
    (
      screen.getByRole("button", {
        name: "Registrar recebimento",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(false);
});

test("bloqueia envio repetido enquanto o IPC aguarda", async () => {
  const user = userEvent.setup();
  let finish: (() => void) | undefined;
  vi.mocked(receivableApi.listOpenReceivables)
    .mockResolvedValueOnce([openReceivable])
    .mockResolvedValueOnce([]);
  vi.mocked(listAccounts).mockResolvedValueOnce([
    { id: accountId, name: "Conta sintética" },
  ]);
  vi.mocked(receivableApi.recordReceivableReceipt).mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  render(<ReceivablesForm />);

  await screen.findByText("Cliente sintético");
  await selectPayment(user);
  const amount = screen.getByRole("textbox", { name: "Valor recebido (R$)" });
  await user.type(amount, "1,00");
  const form = amount.closest("form");
  if (!form) throw new Error("RECEIVABLE_FORM_MISSING");
  fireEvent.submit(form);
  fireEvent.submit(form);

  expect(receivableApi.recordReceivableReceipt).toHaveBeenCalledTimes(1);
  finish?.();
  expect(await screen.findByText("Recebimento registrado.")).toBeTruthy();
});
