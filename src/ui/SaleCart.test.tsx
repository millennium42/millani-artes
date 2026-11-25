// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import SaleCart from "./SaleCart";
import * as saleApi from "./saleApi";
import type { SaleDraft } from "./saleApi";

vi.mock("./saleApi", () => ({
  addFreeSaleItem: vi.fn(),
  addProductSaleItem: vi.fn(),
  finalizeSale: vi.fn(),
  listSaleAccounts: vi.fn(),
  listSaleCatalog: vi.fn(),
  readSale: vi.fn(),
  removeSaleItem: vi.fn(),
}));

const draftKey = "millani-artes.sale-draft-id";
const saleId = Array.from({ length: 16 }, (_, index) => index + 1);
const productId = Array.from({ length: 16 }, (_, index) => index + 21);
const customerId = Array.from({ length: 16 }, (_, index) => index + 41);
const accountId = Array.from({ length: 16 }, (_, index) => index + 61);
const secondAccountId = Array.from({ length: 16 }, (_, index) => index + 81);
const itemId = Array.from({ length: 16 }, (_, index) => index + 101);
const product = {
  id: productId,
  name: "Vaso",
  description: "Cerâmica",
  suggestedPriceCents: "2500",
};
const draft: SaleDraft = {
  id: saleId,
  status: "open",
  items: [
    {
      id: itemId,
      productId,
      description: "Cerâmica",
      quantity: "1",
      unitPriceCents: "2000",
      discountCents: "0",
      totalCents: "2000",
    },
  ],
};

function seedCatalog() {
  vi.mocked(saleApi.listSaleCatalog).mockResolvedValue({
    products: [product],
    customers: [{ id: customerId, name: "Ana" }],
  });
  vi.mocked(saleApi.listSaleAccounts).mockResolvedValue([
    { id: accountId, name: "Dinheiro" },
    { id: secondAccountId, name: "Banco" },
  ]);
  vi.mocked(saleApi.readSale).mockResolvedValue(null);
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.resetAllMocks();
});

beforeEach(seedCatalog);

test("carrega dados mínimos e exibe uma prévia exata do item", async () => {
  const user = userEvent.setup();
  render(<SaleCart />);

  expect(
    await screen.findByRole("heading", { name: "Montar uma venda" }),
  ).toBeTruthy();
  const productSelect = await screen.findByRole("combobox", {
    name: "Produto ativo",
  });
  await user.selectOptions(productSelect, productId.join(","));
  expect(
    (screen.getByLabelText("Preço unitário (R$)") as HTMLInputElement).value,
  ).toBe("25,00");
  await user.clear(screen.getByLabelText("Quantidade inteira"));
  await user.type(screen.getByLabelText("Quantidade inteira"), "2");
  await user.type(screen.getByLabelText("Valor do desconto"), "1,25");
  expect(screen.getByText("Prévia do item: R$ 48,75")).toBeTruthy();
});

test("persiste o ID do primeiro item e mostra o rascunho aberto", async () => {
  const user = userEvent.setup();
  let resolveAdd!: (value: number[]) => void;
  vi.mocked(saleApi.addProductSaleItem).mockReturnValue(
    new Promise((resolve) => {
      resolveAdd = resolve;
    }),
  );
  vi.mocked(saleApi.readSale).mockResolvedValue(draft);
  render(<SaleCart />);

  await user.selectOptions(
    await screen.findByRole("combobox", { name: "Produto ativo" }),
    productId.join(","),
  );
  const addButton = screen.getByRole("button", { name: "Adicionar item" });
  await user.click(addButton);
  expect(addButton.matches(":disabled")).toBe(true);
  await user.click(addButton);
  expect(saleApi.addProductSaleItem).toHaveBeenCalledTimes(1);
  resolveAdd(saleId);

  expect(await screen.findByRole("listitem")).toBeTruthy();
  expect(localStorage.getItem(draftKey)).toBe(saleId.join(","));
  expect(saleApi.addProductSaleItem).toHaveBeenCalledWith({
    saleId: null,
    productId,
    quantity: "1",
    unitPriceCents: "2500",
    discount: { type: "amount", amountCents: "0" },
  });
});

test("remove a linha pela API e mantém o rascunho aberto", async () => {
  const user = userEvent.setup();
  localStorage.setItem(draftKey, saleId.join(","));
  vi.mocked(saleApi.readSale)
    .mockResolvedValueOnce(draft)
    .mockResolvedValueOnce({ ...draft, items: [] });
  vi.mocked(saleApi.removeSaleItem).mockResolvedValue(undefined);
  render(<SaleCart />);
  await screen.findByRole("listitem");

  await user.click(screen.getByRole("button", { name: "Remover Vaso" }));
  expect(await screen.findByText("Carrinho vazio.")).toBeTruthy();
  expect(saleApi.removeSaleItem).toHaveBeenCalledWith(saleId, itemId);
  expect(localStorage.getItem(draftKey)).toBe(saleId.join(","));
});

test("item livre reutiliza rascunho e erro preserva os dados sem expor detalhes", async () => {
  const user = userEvent.setup();
  localStorage.setItem(draftKey, saleId.join(","));
  vi.mocked(saleApi.readSale).mockResolvedValue(draft);
  vi.mocked(saleApi.addFreeSaleItem).mockRejectedValueOnce("SQL path secret");
  render(<SaleCart />);

  await screen.findByRole("heading", { name: "Montar uma venda" });
  await user.selectOptions(screen.getByLabelText("Tipo de item"), "free");
  const description = screen.getByLabelText(
    "Descrição do item livre",
  ) as HTMLInputElement;
  const price = screen.getByLabelText(
    "Preço unitário (R$)",
  ) as HTMLInputElement;
  await user.type(description, "Serviço de montagem");
  await user.type(price, "12,50");
  await user.click(screen.getByRole("button", { name: "Adicionar item" }));

  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("Não foi possível salvar a venda.");
  expect(alert.textContent).not.toContain("secret");
  expect(description.value).toBe("Serviço de montagem");
  expect(price.value).toBe("12,50");
  expect(saleApi.addFreeSaleItem).toHaveBeenCalledWith({
    saleId,
    description: "Serviço de montagem",
    quantity: "1",
    unitPriceCents: "1250",
    discount: { type: "amount", amountCents: "0" },
  });
});

test("rejeita desconto maior que o bruto sem escrever no backend", async () => {
  const user = userEvent.setup();
  render(<SaleCart />);
  await user.selectOptions(
    await screen.findByRole("combobox", { name: "Produto ativo" }),
    productId.join(","),
  );
  await user.clear(screen.getByLabelText("Valor do desconto"));
  await user.type(screen.getByLabelText("Valor do desconto"), "30,00");
  await user.click(screen.getByRole("button", { name: "Adicionar item" }));

  expect((await screen.findByRole("alert")).textContent).toContain(
    "O desconto não pode superar o valor bruto",
  );
  expect(saleApi.addProductSaleItem).not.toHaveBeenCalled();
});

test("finaliza pagamentos com contextos próprios, vencimento local e bloqueia reenvio", async () => {
  const user = userEvent.setup();
  localStorage.setItem(draftKey, saleId.join(","));
  vi.mocked(saleApi.readSale).mockResolvedValue(draft);
  let resolveFinalization!: (value: {
    saleId: number[];
    totalCents: string;
    paidCents: string;
    pendingCents: string;
  }) => void;
  vi.mocked(saleApi.finalizeSale).mockReturnValue(
    new Promise((resolve) => {
      resolveFinalization = resolve;
    }),
  );
  render(<SaleCart />);
  await screen.findByRole("listitem");

  await user.click(screen.getByRole("button", { name: "Adicionar pagamento" }));
  await user.click(screen.getByRole("button", { name: "Adicionar pagamento" }));
  const accountFields = screen.getAllByLabelText(
    "Conta",
  ) as HTMLSelectElement[];
  const amountFields = screen.getAllByLabelText(
    "Valor recebido (R$)",
  ) as HTMLInputElement[];
  const contextFields = screen.getAllByLabelText(
    "Contexto",
  ) as HTMLSelectElement[];
  await user.selectOptions(accountFields[0], accountId.join(","));
  await user.type(amountFields[0], "5,00");
  await user.selectOptions(contextFields[0], "home");
  await user.selectOptions(accountFields[1], secondAccountId.join(","));
  await user.type(amountFields[1], "3,00");
  await user.selectOptions(contextFields[1], "factory");
  await user.selectOptions(
    screen.getByLabelText("Cliente"),
    customerId.join(","),
  );
  fireEvent.change(screen.getByLabelText(/Vencimento/), {
    target: { value: "2026-12-30T10:00" },
  });

  const submit = screen.getByRole("button", { name: "Finalizar venda" });
  await user.click(submit);
  expect(submit.matches(":disabled")).toBe(true);
  await user.click(submit);
  expect(saleApi.finalizeSale).toHaveBeenCalledTimes(1);
  expect(saleApi.finalizeSale).toHaveBeenCalledWith({
    saleId,
    payments: [
      { accountId, amountCents: "500", context: "home" },
      { accountId: secondAccountId, amountCents: "300", context: "factory" },
    ],
    pending: {
      customerId,
      dueAtMs: String(new Date(2026, 11, 30, 10, 0).getTime()),
    },
  });
  resolveFinalization({
    saleId,
    totalCents: "2000",
    paidCents: "800",
    pendingCents: "1200",
  });
  expect(await screen.findByText("Venda finalizada.")).toBeTruthy();
  expect(localStorage.getItem(draftKey)).toBeNull();
});

test("quitação integral envia pending null e remove apenas a venda finalizada", async () => {
  const user = userEvent.setup();
  localStorage.setItem(draftKey, saleId.join(","));
  vi.mocked(saleApi.readSale).mockResolvedValue(draft);
  vi.mocked(saleApi.finalizeSale).mockResolvedValue({
    saleId,
    totalCents: "2000",
    paidCents: "2000",
    pendingCents: "0",
  });
  render(<SaleCart />);
  await screen.findByRole("listitem");
  await user.click(screen.getByRole("button", { name: "Adicionar pagamento" }));
  await user.selectOptions(
    screen.getByLabelText("Conta") as HTMLSelectElement,
    accountId.join(","),
  );
  await user.type(
    screen.getByLabelText("Valor recebido (R$)") as HTMLInputElement,
    "20,00",
  );
  await user.selectOptions(
    screen.getByLabelText("Contexto") as HTMLSelectElement,
    "factory",
  );
  await user.click(screen.getByRole("button", { name: "Finalizar venda" }));

  await waitFor(() =>
    expect(saleApi.finalizeSale).toHaveBeenCalledWith({
      saleId,
      payments: [{ accountId, amountCents: "2000", context: "factory" }],
      pending: null,
    }),
  );
  expect(localStorage.getItem(draftKey)).toBeNull();
});

test("reseta rascunho salvo que já foi finalizado sem reenviar a venda", async () => {
  localStorage.setItem(draftKey, saleId.join(","));
  vi.mocked(saleApi.readSale).mockResolvedValue({
    ...draft,
    status: "finalized",
  });
  render(<SaleCart />);

  expect(
    await screen.findByText("A venda salva já foi encerrada."),
  ).toBeTruthy();
  expect(localStorage.getItem(draftKey)).toBeNull();
  expect(saleApi.finalizeSale).not.toHaveBeenCalled();
});

test("falha de catálogo mostra erro genérico e permite tentar novamente", async () => {
  const user = userEvent.setup();
  vi.mocked(saleApi.listSaleCatalog)
    .mockRejectedValueOnce("SQL privado")
    .mockResolvedValueOnce({ products: [product], customers: [] });
  render(<SaleCart />);

  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(screen.queryByText("SQL privado")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Tentar novamente" }));
  expect(
    await screen.findByRole("combobox", { name: "Produto ativo" }),
  ).toBeTruthy();
  expect(saleApi.listSaleCatalog).toHaveBeenCalledTimes(2);
});
