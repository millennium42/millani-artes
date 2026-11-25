// @vitest-environment jsdom

import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { listAccounts } from "./entryApi";
import ReturnsForm from "./ReturnsForm";
import * as returnsApi from "./returnsApi";
import type { CancellationPreview, ReturnableSale } from "./returnsApi";

vi.mock("./entryApi", () => ({ listAccounts: vi.fn() }));
vi.mock("./returnsApi", () => ({
  cancelPaidSale: vi.fn(),
  listReturnableSales: vi.fn(),
  previewSaleCancellation: vi.fn(),
  recordSaleRefund: vi.fn(),
  recordSaleReturn: vi.fn(),
}));

const accountId = Array(16).fill(4);
const saleItemId = Array(16).fill(2);
const returnItemId = Array(16).fill(3);
const sale: ReturnableSale = {
  saleId: Array(16).fill(1),
  totalCents: "3000",
  items: [
    {
      saleItemId,
      description: "Vaso",
      soldQuantity: "2",
      availableQuantity: "1",
    },
  ],
  refunds: [
    {
      returnItemId,
      saleItemId,
      description: "Vaso",
      quantity: "1",
      availableCents: "800",
    },
  ],
};
const preview: CancellationPreview = {
  saleId: sale.saleId,
  returns: [{ saleItemId, quantity: "1", returnAmountCents: "1000" }],
  refunds: [
    {
      target: { kind: "existing_return_item", id: returnItemId },
      amountCents: "800",
    },
  ],
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

function setup(rows: ReturnableSale[] = [sale]) {
  vi.mocked(returnsApi.listReturnableSales).mockResolvedValue(rows);
  vi.mocked(listAccounts).mockResolvedValue([
    { id: accountId, name: "Conta sintética" },
  ]);
  vi.mocked(returnsApi.previewSaleCancellation).mockResolvedValue(preview);
  return render(<ReturnsForm />);
}

test("lista snapshot, quantidade restante e reserva sem saldo de conta", async () => {
  setup();

  expect(await screen.findByText("Vaso")).toBeTruthy();
  expect(screen.getByText(/Disponível para devolução: 1 de 2/)).toBeTruthy();
  expect(screen.getByText(/Disponível para reembolso: R\$ 8,00/)).toBeTruthy();
  expect(screen.queryByText(/saldo da conta/i)).toBeNull();
});

test("registra devolução sem criar reembolso automaticamente", async () => {
  const user = userEvent.setup();
  setup();
  const quantity = await screen.findByRole("spinbutton", {
    name: "Quantidade para devolver de Vaso",
  });
  await user.clear(quantity);
  await user.type(quantity, "1");
  await user.click(
    screen.getByRole("button", { name: "Registrar devolução de Vaso" }),
  );

  expect(returnsApi.recordSaleReturn).toHaveBeenCalledWith({
    saleItemId,
    quantity: "1",
  });
  expect(returnsApi.recordSaleRefund).not.toHaveBeenCalled();
});

test("reembolsa parcela somente após escolher conta e contexto", async () => {
  const user = userEvent.setup();
  setup();
  await screen.findByText("Vaso");
  await user.clear(
    screen.getByRole("textbox", { name: "Valor do reembolso de Vaso (R$)" }),
  );
  await user.type(
    screen.getByRole("textbox", { name: "Valor do reembolso de Vaso (R$)" }),
    "4,00",
  );
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Conta do reembolso de Vaso" }),
    accountId.join(","),
  );
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Contexto do reembolso de Vaso" }),
    "factory",
  );
  await user.click(
    screen.getByRole("button", { name: "Registrar reembolso de Vaso" }),
  );

  expect(returnsApi.recordSaleRefund).toHaveBeenCalledWith({
    returnItemId,
    amountCents: "400",
    accountId,
    context: "factory",
  });
});

test("confirma somente o preview exibido e usa uma conta com contexto por rota", async () => {
  const user = userEvent.setup();
  setup();
  await user.click(
    await screen.findByRole("button", {
      name: "Pré-visualizar cancelamento integral",
    }),
  );

  const previewSection = await screen.findByRole("region", {
    name: "Prévia do cancelamento",
  });
  expect(within(previewSection).getByText(/Devoluções previstas/)).toBeTruthy();
  await user.selectOptions(
    within(previewSection).getByRole("combobox", {
      name: "Conta dos reembolsos do cancelamento",
    }),
    accountId.join(","),
  );
  await user.selectOptions(
    within(previewSection).getByRole("combobox", {
      name: "Contexto do reembolso de Vaso",
    }),
    "home",
  );
  await user.click(
    within(previewSection).getByRole("button", {
      name: "Confirmar cancelamento integral",
    }),
  );

  expect(returnsApi.cancelPaidSale).toHaveBeenCalledWith({
    preview,
    routes: [{ target: preview.refunds[0].target, accountId, context: "home" }],
  });
});

test("recupera resposta incerta sem reenviar a devolução automaticamente", async () => {
  const user = userEvent.setup();
  setup();
  vi.mocked(returnsApi.recordSaleReturn).mockRejectedValueOnce(
    "private SQLite path",
  );
  const submit = await screen.findByRole("button", {
    name: "Registrar devolução de Vaso",
  });
  await user.click(submit);

  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("O resultado não foi confirmado.");
  expect(alert.textContent).not.toContain("private");
  await user.click(submit);
  expect(returnsApi.recordSaleReturn).toHaveBeenCalledTimes(1);
  await user.click(
    await screen.findByRole("button", {
      name: "Conferi a lista atualizada; permitir nova tentativa",
    }),
  );
  expect(submit.matches(":disabled")).toBe(false);
});

test("falha de leitura bloqueia devolução e oferece atualização", async () => {
  const user = userEvent.setup();
  vi.mocked(returnsApi.listReturnableSales).mockRejectedValueOnce(
    "hidden SQLite path",
  );
  vi.mocked(returnsApi.listReturnableSales).mockResolvedValue([]);
  vi.mocked(listAccounts).mockResolvedValue([]);
  render(<ReturnsForm />);

  expect(
    await screen.findByText("Não foi possível carregar as devoluções."),
  ).toBeTruthy();
  expect(
    screen.getByRole("button", { name: "Atualizar devoluções" }),
  ).toBeTruthy();
  await user.click(
    screen.getByRole("button", { name: "Atualizar devoluções" }),
  );
  expect(returnsApi.recordSaleReturn).not.toHaveBeenCalled();
});
