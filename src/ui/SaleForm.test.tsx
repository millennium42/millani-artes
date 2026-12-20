// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import SaleForm from "./SaleForm";
import * as entryApi from "./entryApi";
import * as saleApi from "./saleApi";

vi.mock("./entryApi", () => ({ listAccounts: vi.fn() }));
vi.mock("./saleApi", () => ({
  listSalesCatalog: vi.fn(),
  addProductSaleItem: vi.fn(),
  addFreeSaleItem: vi.fn(),
  removeSaleItem: vi.fn(),
  finalizeSale: vi.fn(),
}));

const saleId = Array.from({ length: 16 }, (_, index) => index + 1);
const productId = Array.from({ length: 16 }, (_, index) => index + 17);
const customerId = Array.from({ length: 16 }, (_, index) => index + 33);
const accountId = Array.from({ length: 16 }, (_, index) => index + 49);
const itemId = Array.from({ length: 16 }, (_, index) => index + 65);
const product = {
  id: productId,
  name: "Caneca",
  description: "Caneca azul",
  suggestedPriceCents: "3000",
};
const customer = { id: customerId, name: "Cliente sintético" };
const account = { id: accountId, name: "Caixa sintético" };
const item = {
  id: itemId,
  productId,
  description: "Caneca azul",
  quantity: "1",
  unitPriceCents: "3000",
  discountCents: "0",
  totalCents: "3000",
};

beforeEach(() => {
  vi.mocked(saleApi.listSalesCatalog).mockResolvedValue({
    products: [product],
    customers: [customer],
  });
  vi.mocked(entryApi.listAccounts).mockResolvedValue([account]);
  vi.mocked(saleApi.addProductSaleItem).mockResolvedValue({ saleId, item });
  vi.mocked(saleApi.addFreeSaleItem).mockResolvedValue({
    saleId,
    item: { ...item, productId: null, description: "Embalagem" },
  });
  vi.mocked(saleApi.removeSaleItem).mockResolvedValue(undefined);
  vi.mocked(saleApi.finalizeSale).mockResolvedValue({
    saleId,
    totalCents: "3000",
    paidCents: "3000",
    pendingCents: "0",
  });
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

async function addProduct(user: ReturnType<typeof userEvent.setup>) {
  const productSelect = await screen.findByRole("combobox", {
    name: "Produto",
  });
  await user.selectOptions(productSelect, productId.join(","));
  await user.click(
    screen.getByRole("button", { name: "Adicionar ao carrinho" }),
  );
  await screen.findByText("Caneca azul");
}

test("adiciona produto e mostra o snapshot e o total devolvidos pelo backend", async () => {
  const user = userEvent.setup();
  render(<SaleForm />);

  const quantity = await screen.findByRole("textbox", { name: "Quantidade" });
  await user.clear(quantity);
  await user.type(quantity, "2");
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Produto" }),
    productId.join(","),
  );
  await user.click(
    screen.getByRole("button", { name: "Adicionar ao carrinho" }),
  );

  expect(saleApi.addProductSaleItem).toHaveBeenCalledWith({
    saleId: null,
    productId,
    quantity: "2",
    unitPriceCents: "3000",
    discountKind: "amount",
    discountValue: "0",
  });
  expect(await screen.findByText("Caneca azul")).toBeTruthy();
  expect(
    screen.getByRole("status", { name: "Total da venda" }).textContent,
  ).toContain("30,00");
});

test("adiciona e remove um item livre sem criar produto", async () => {
  const user = userEvent.setup();
  render(<SaleForm />);

  await screen.findByRole("combobox", { name: "Produto" });
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Produto" }),
    "free",
  );
  await user.type(
    screen.getByRole("textbox", { name: "Descrição do item" }),
    "Embalagem",
  );
  await user.type(
    screen.getByRole("textbox", { name: "Preço unitário (R$)" }),
    "5,00",
  );
  await user.click(
    screen.getByRole("button", { name: "Adicionar ao carrinho" }),
  );

  expect(saleApi.addFreeSaleItem).toHaveBeenCalledWith({
    saleId: null,
    description: "Embalagem",
    quantity: "1",
    unitPriceCents: "500",
    discountKind: "amount",
    discountValue: "0",
  });
  expect(await screen.findByText("Embalagem")).toBeTruthy();
  await user.click(
    screen.getByRole("button", { name: "Remover item Embalagem" }),
  );
  expect(saleApi.removeSaleItem).toHaveBeenCalledWith({ saleId, itemId });
  await waitFor(() => expect(screen.queryByText("Embalagem")).toBeNull());
});

test("conclui uma venda quitada com pagamento e contexto próprios", async () => {
  const user = userEvent.setup();
  render(<SaleForm />);
  await addProduct(user);

  await user.click(screen.getByRole("button", { name: "Adicionar pagamento" }));
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Conta do pagamento" }),
    accountId.join(","),
  );
  await user.type(
    screen.getByRole("textbox", { name: "Valor do pagamento (R$)" }),
    "30,00",
  );
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Contexto do pagamento" }),
    "factory",
  );
  await user.click(screen.getByRole("button", { name: "Concluir venda" }));

  expect(saleApi.finalizeSale).toHaveBeenCalledWith({
    saleId,
    payments: [{ accountId, amountCents: "3000", context: "factory" }],
    pending: null,
  });
  expect(await screen.findByText("Venda registrada.")).toBeTruthy();
  expect(screen.queryByRole("combobox", { name: "Cliente" })).toBeNull();
});

test("move o foco ao novo pagamento e mantém a ordem de teclado", async () => {
  const user = userEvent.setup();
  render(<SaleForm />);
  const addPaymentButton = await screen.findByRole("button", {
    name: "Adicionar pagamento",
  });
  addPaymentButton.focus();
  await user.keyboard("{Enter}");

  const accountField = screen.getByRole("combobox", {
    name: "Conta do pagamento",
  });
  expect(document.activeElement).toBe(accountField);
  await user.tab();
  expect(document.activeElement).toBe(
    screen.getByRole("textbox", { name: "Valor do pagamento (R$)" }),
  );
});

test("exige cliente e vencimento para saldo pendente e envia a data civil", async () => {
  const user = userEvent.setup();
  vi.mocked(saleApi.finalizeSale).mockResolvedValueOnce({
    saleId,
    totalCents: "3000",
    paidCents: "1000",
    pendingCents: "2000",
  });
  render(<SaleForm />);
  await addProduct(user);

  await user.click(screen.getByRole("button", { name: "Adicionar pagamento" }));
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Conta do pagamento" }),
    accountId.join(","),
  );
  await user.type(
    screen.getByRole("textbox", { name: "Valor do pagamento (R$)" }),
    "10,00",
  );
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Contexto do pagamento" }),
    "home",
  );
  await user.selectOptions(
    await screen.findByRole("combobox", { name: "Cliente" }),
    customerId.join(","),
  );
  await user.type(screen.getByLabelText("Vencimento"), "2026-12-31");
  await user.click(screen.getByRole("button", { name: "Concluir venda" }));

  expect(saleApi.finalizeSale).toHaveBeenCalledWith({
    saleId,
    payments: [{ accountId, amountCents: "1000", context: "home" }],
    pending: { customerId, dueDate: "2026-12-31" },
  });
});

test("impede excesso e preserva os dados para correção", async () => {
  const user = userEvent.setup();
  render(<SaleForm />);
  await addProduct(user);

  await user.click(screen.getByRole("button", { name: "Adicionar pagamento" }));
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Conta do pagamento" }),
    accountId.join(","),
  );
  await user.type(
    screen.getByRole("textbox", { name: "Valor do pagamento (R$)" }),
    "40,00",
  );
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Contexto do pagamento" }),
    "home",
  );
  await user.click(screen.getByRole("button", { name: "Concluir venda" }));

  expect(await screen.findByRole("alert")).toHaveProperty(
    "textContent",
    "O valor recebido não pode superar o total da venda.",
  );
  expect(saleApi.finalizeSale).not.toHaveBeenCalled();
  expect(
    screen.getByRole("textbox", { name: "Valor do pagamento (R$)" }),
  ).toHaveProperty("value", "40,00");
});

test("permite venda integralmente a prazo quando há cliente e vencimento", async () => {
  const user = userEvent.setup();
  vi.mocked(saleApi.finalizeSale).mockResolvedValueOnce({
    saleId,
    totalCents: "3000",
    paidCents: "0",
    pendingCents: "3000",
  });
  render(<SaleForm />);
  await addProduct(user);

  await user.selectOptions(
    await screen.findByRole("combobox", { name: "Cliente" }),
    customerId.join(","),
  );
  await user.type(screen.getByLabelText("Vencimento"), "2026-12-31");
  await user.click(screen.getByRole("button", { name: "Concluir venda" }));

  expect(saleApi.finalizeSale).toHaveBeenCalledWith({
    saleId,
    payments: [],
    pending: { customerId, dueDate: "2026-12-31" },
  });
});

test("mantém acessíveis os campos e bloqueia a navegação durante escrita", async () => {
  const user = userEvent.setup();
  let finishAdd:
    | ((value: { saleId: number[]; item: typeof item }) => void)
    | undefined;
  vi.mocked(saleApi.addProductSaleItem).mockReturnValueOnce(
    new Promise((resolve) => {
      finishAdd = resolve;
    }),
  );
  const onSubmittingChange = vi.fn();
  render(<SaleForm onSubmittingChange={onSubmittingChange} />);
  await screen.findByRole("combobox", { name: "Produto" });
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Produto" }),
    productId.join(","),
  );
  await user.click(
    screen.getByRole("button", { name: "Adicionar ao carrinho" }),
  );

  expect(onSubmittingChange).toHaveBeenCalledWith(true);
  expect(await screen.findByText("Salvando venda…")).toBeTruthy();
  finishAdd?.({ saleId, item });
  expect(await screen.findByText("Caneca azul")).toBeTruthy();
  expect(onSubmittingChange).toHaveBeenCalledWith(false);
});

test("espera a seção ficar ativa e permite tentar novamente após falha do catálogo", async () => {
  const user = userEvent.setup();
  vi.mocked(saleApi.listSalesCatalog).mockRejectedValueOnce(
    "temporary failure",
  );
  const { rerender } = render(<SaleForm isActive={false} />);

  expect(saleApi.listSalesCatalog).not.toHaveBeenCalled();
  rerender(<SaleForm isActive />);
  expect(
    await screen.findByText(
      "Não foi possível carregar produtos, clientes e contas. Tente novamente.",
    ),
  ).toBeTruthy();
  await user.click(
    screen.getByRole("button", { name: "Tentar carregar novamente" }),
  );
  expect(await screen.findByRole("combobox", { name: "Produto" })).toBeTruthy();
  expect(saleApi.listSalesCatalog).toHaveBeenCalledTimes(2);
});

test("rejeita campos inválidos e preserva a venda avulsa com desconto percentual", async () => {
  const user = userEvent.setup();
  const { container } = render(<SaleForm />);
  await screen.findByRole("combobox", { name: "Produto" });
  const itemForm = container.querySelectorAll("form")[0];
  const unitPrice = screen.getByRole("textbox", {
    name: "Preço unitário (R$)",
  });
  await user.type(unitPrice, "1,00");

  if (!itemForm) throw new Error("SALE_ITEM_FORM_MISSING");
  fireEvent.submit(itemForm);
  expect(
    await screen.findByText(
      "Selecione um produto ativo ou escolha item livre.",
    ),
  ).toBeTruthy();

  await user.selectOptions(
    screen.getByRole("combobox", { name: "Produto" }),
    "free",
  );
  await user.type(
    screen.getByRole("textbox", { name: "Descrição do item" }),
    "   ",
  );
  await user.click(
    screen.getByRole("button", { name: "Adicionar ao carrinho" }),
  );
  expect(await screen.findByText("Descreva o item livre.")).toBeTruthy();

  await user.clear(screen.getByRole("textbox", { name: "Descrição do item" }));
  await user.type(
    screen.getByRole("textbox", { name: "Descrição do item" }),
    "Laço",
  );
  await user.clear(screen.getByRole("textbox", { name: "Quantidade" }));
  await user.type(screen.getByRole("textbox", { name: "Quantidade" }), "0");
  await user.click(
    screen.getByRole("button", { name: "Adicionar ao carrinho" }),
  );
  expect(
    await screen.findByText(
      "Use quantidade inteira positiva e valores não negativos com até duas casas.",
    ),
  ).toBeTruthy();

  await user.clear(screen.getByRole("textbox", { name: "Quantidade" }));
  await user.type(screen.getByRole("textbox", { name: "Quantidade" }), "1");
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Tipo de desconto" }),
    "percentage",
  );
  await user.clear(screen.getByRole("textbox", { name: "Desconto" }));
  await user.type(screen.getByRole("textbox", { name: "Desconto" }), "5");
  await user.click(
    screen.getByRole("button", { name: "Adicionar ao carrinho" }),
  );

  expect(saleApi.addFreeSaleItem).toHaveBeenCalledWith({
    saleId: null,
    description: "Laço",
    quantity: "1",
    unitPriceCents: "100",
    discountKind: "percentage",
    discountValue: "500",
  });
  expect(await screen.findByText("Embalagem")).toBeTruthy();
});

test("mostra mensagens estáveis dos erros de finalização", async () => {
  const user = userEvent.setup();
  render(<SaleForm />);
  await addProduct(user);
  await user.click(screen.getByRole("button", { name: "Adicionar pagamento" }));
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Conta do pagamento" }),
    accountId.join(","),
  );
  await user.type(
    screen.getByRole("textbox", { name: "Valor do pagamento (R$)" }),
    "30,00",
  );
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Contexto do pagamento" }),
    "home",
  );

  for (const [code, message] of [
    [
      "SALE_ITEM_INVALID",
      "Confira descrição, quantidade, preço e desconto do item.",
    ],
    [
      "SALE_PRODUCT_NOT_FOUND",
      "O produto não está mais disponível. Atualize o catálogo.",
    ],
    [
      "SALE_NOT_OPEN",
      "Esta venda não está mais aberta. Feche e reabra o aplicativo para começar outra venda.",
    ],
    [
      "SALE_PAYMENT_EXCEEDS_TOTAL",
      "O valor recebido não pode superar o total da venda.",
    ],
    [
      "SALE_PENDING_TERMS_REQUIRED",
      "Informe o cliente e o vencimento do saldo pendente.",
    ],
    [
      "SALE_OPERATION_FAILED",
      "Não foi possível salvar a venda. Tente novamente.",
    ],
  ]) {
    vi.mocked(saleApi.finalizeSale).mockRejectedValueOnce(code);
    await user.click(screen.getByRole("button", { name: "Concluir venda" }));
    expect(await screen.findByText(message)).toBeTruthy();
  }
});

test("preserva a venda e permite tentar novamente após falha operacional", async () => {
  const user = userEvent.setup();
  vi.mocked(saleApi.finalizeSale).mockRejectedValueOnce(
    "SALE_OPERATION_FAILED",
  );
  render(<SaleForm />);
  await addProduct(user);
  await user.click(screen.getByRole("button", { name: "Adicionar pagamento" }));
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Conta do pagamento" }),
    accountId.join(","),
  );
  const amount = screen.getByRole("textbox", {
    name: "Valor do pagamento (R$)",
  });
  await user.type(amount, "30,00");
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Contexto do pagamento" }),
    "factory",
  );
  await user.click(screen.getByRole("button", { name: "Concluir venda" }));

  expect(await screen.findByRole("alert")).toHaveProperty(
    "textContent",
    "Não foi possível salvar a venda. Tente novamente.",
  );
  expect(screen.getByText("Caneca azul")).toBeTruthy();
  expect(amount).toHaveProperty("value", "30,00");
  expect(
    screen.getByRole("combobox", { name: "Conta do pagamento" }),
  ).toHaveProperty("value", accountId.join(","));

  await user.click(screen.getByRole("button", { name: "Concluir venda" }));
  expect(await screen.findByText("Venda registrada.")).toBeTruthy();
  const request = {
    saleId,
    payments: [{ accountId, amountCents: "3000", context: "factory" }],
    pending: null,
  };
  expect(saleApi.finalizeSale).toHaveBeenNthCalledWith(1, request);
  expect(saleApi.finalizeSale).toHaveBeenNthCalledWith(2, request);
  expect(
    screen.queryByRole("textbox", { name: "Valor do pagamento (R$)" }),
  ).toBeNull();
});

test("exige pagamento completo e cliente/data para fechar o saldo pendente", async () => {
  const user = userEvent.setup();
  render(<SaleForm />);
  await addProduct(user);
  await user.click(screen.getByRole("button", { name: "Adicionar pagamento" }));
  await user.click(screen.getByRole("button", { name: "Concluir venda" }));
  expect(
    await screen.findByText(
      "Complete conta, valor positivo e contexto em cada pagamento ou remova a linha.",
    ),
  ).toBeTruthy();

  await user.selectOptions(
    screen.getByRole("combobox", { name: "Conta do pagamento" }),
    accountId.join(","),
  );
  await user.type(
    screen.getByRole("textbox", { name: "Valor do pagamento (R$)" }),
    "0,00",
  );
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Contexto do pagamento" }),
    "home",
  );
  await user.click(screen.getByRole("button", { name: "Concluir venda" }));
  expect(
    await screen.findByText(
      "Complete conta, valor positivo e contexto em cada pagamento ou remova a linha.",
    ),
  ).toBeTruthy();

  await user.clear(
    screen.getByRole("textbox", { name: "Valor do pagamento (R$)" }),
  );
  await user.type(
    screen.getByRole("textbox", { name: "Valor do pagamento (R$)" }),
    "1,00",
  );
  await user.click(screen.getByRole("button", { name: "Concluir venda" }));
  expect(
    await screen.findByText(
      "Informe um cliente e uma data de vencimento para o saldo pendente.",
    ),
  ).toBeTruthy();
  const customerField = screen.getByRole("combobox", { name: "Cliente" });
  const dueDateField = screen.getByLabelText("Vencimento");
  expect(customerField.getAttribute("aria-invalid")).toBe("true");
  expect(customerField.getAttribute("aria-describedby")).toBe(
    "sale-form-error",
  );
  expect(dueDateField.getAttribute("aria-invalid")).toBe("true");
  expect(dueDateField.getAttribute("aria-describedby")).toBe(
    "sale-form-error sale-due-date-help",
  );

  await user.selectOptions(
    await screen.findByRole("combobox", { name: "Cliente" }),
    customerId.join(","),
  );
  await user.click(screen.getByRole("button", { name: "Concluir venda" }));
  expect(
    await screen.findByText(
      "Informe um cliente e uma data de vencimento para o saldo pendente.",
    ),
  ).toBeTruthy();
  await user.type(screen.getByLabelText("Vencimento"), "2026-12-31");
  await user.click(screen.getByRole("button", { name: "Concluir venda" }));
  expect(saleApi.finalizeSale).toHaveBeenCalledWith({
    saleId,
    payments: [{ accountId, amountCents: "100", context: "home" }],
    pending: { customerId, dueDate: "2026-12-31" },
  });
});

test("associa rejeição do backend aos campos de cliente e vencimento", async () => {
  const user = userEvent.setup();
  vi.mocked(saleApi.finalizeSale).mockRejectedValueOnce(
    "SALE_PENDING_TERMS_REQUIRED",
  );
  render(<SaleForm />);
  await addProduct(user);
  await user.click(screen.getByRole("button", { name: "Adicionar pagamento" }));
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Conta do pagamento" }),
    accountId.join(","),
  );
  await user.type(
    screen.getByRole("textbox", { name: "Valor do pagamento (R$)" }),
    "10,00",
  );
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Contexto do pagamento" }),
    "home",
  );
  await user.selectOptions(
    await screen.findByRole("combobox", { name: "Cliente" }),
    customerId.join(","),
  );
  await user.type(screen.getByLabelText("Vencimento"), "2026-12-31");
  await user.click(screen.getByRole("button", { name: "Concluir venda" }));

  const error = await screen.findByRole("alert");
  expect(error.textContent).toBe(
    "Informe o cliente e o vencimento do saldo pendente.",
  );
  const customerField = screen.getByRole("combobox", { name: "Cliente" });
  const dueDateField = screen.getByLabelText("Vencimento");
  expect(customerField.getAttribute("aria-describedby")).toBe(
    "sale-form-error",
  );
  expect(dueDateField.getAttribute("aria-describedby")).toBe(
    "sale-form-error sale-due-date-help",
  );
  expect(customerField.getAttribute("aria-invalid")).toBe("true");
  expect(dueDateField.getAttribute("aria-invalid")).toBe("true");
});

test("sinaliza excesso de centavos ao somar múltiplos pagamentos", async () => {
  const user = userEvent.setup();
  render(<SaleForm />);
  await addProduct(user);
  await user.click(screen.getByRole("button", { name: "Adicionar pagamento" }));
  await user.click(screen.getByRole("button", { name: "Adicionar pagamento" }));
  const amounts = screen.getAllByRole("textbox", {
    name: "Valor do pagamento (R$)",
  });
  for (const amount of amounts) {
    await user.selectOptions(
      screen.getAllByRole("combobox", { name: "Conta do pagamento" })[
        amounts.indexOf(amount)
      ],
      accountId.join(","),
    );
    await user.type(amount, "50000000000000000,00");
    await user.selectOptions(
      screen.getAllByRole("combobox", { name: "Contexto do pagamento" })[
        amounts.indexOf(amount)
      ],
      "home",
    );
  }
  await user.click(screen.getByRole("button", { name: "Concluir venda" }));
  expect(
    await screen.findByText("A soma dos pagamentos excede o limite aceito."),
  ).toBeTruthy();
  expect(saleApi.finalizeSale).not.toHaveBeenCalled();
});

test("aceita item livre quando catálogo não tem produtos ou clientes", async () => {
  const user = userEvent.setup();
  vi.mocked(saleApi.listSalesCatalog).mockResolvedValueOnce({
    products: [],
    customers: [],
  });
  vi.mocked(entryApi.listAccounts).mockResolvedValueOnce([]);
  render(<SaleForm />);
  expect(
    await screen.findByText(
      "Nenhum produto ativo. Cadastre em Cadastros → Produtos ou use item livre.",
    ),
  ).toBeTruthy();
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Produto" }),
    "free",
  );
  await user.type(
    screen.getByRole("textbox", { name: "Descrição do item" }),
    "Serviço avulso",
  );
  await user.type(
    screen.getByRole("textbox", { name: "Preço unitário (R$)" }),
    "2,00",
  );
  await user.click(
    screen.getByRole("button", { name: "Adicionar ao carrinho" }),
  );
  expect(
    screen.getByText("Cadastre um cliente em Cadastros → Clientes."),
  ).toBeTruthy();
  expect(
    await screen.findByRole("button", { name: "Remover item Embalagem" }),
  ).toBeTruthy();
});

test("ignora a resposta antiga do catálogo depois de trocar de seção", async () => {
  type Catalog = Awaited<ReturnType<typeof saleApi.listSalesCatalog>>;
  let finishStaleCatalog: ((value: Catalog) => void) | undefined;
  let finishStaleAccounts:
    | ((value: Awaited<ReturnType<typeof entryApi.listAccounts>>) => void)
    | undefined;
  const staleCatalog = new Promise<Catalog>((resolve) => {
    finishStaleCatalog = resolve;
  });
  const staleAccounts = new Promise<
    Awaited<ReturnType<typeof entryApi.listAccounts>>
  >((resolve) => {
    finishStaleAccounts = resolve;
  });
  vi.mocked(saleApi.listSalesCatalog)
    .mockReturnValueOnce(staleCatalog)
    .mockResolvedValueOnce({
      products: [{ ...product, name: "Catálogo atualizado" }],
      customers: [customer],
    });
  vi.mocked(entryApi.listAccounts)
    .mockReturnValueOnce(staleAccounts)
    .mockResolvedValueOnce([account]);
  const { rerender } = render(<SaleForm isActive />);
  rerender(<SaleForm isActive={false} />);
  rerender(<SaleForm isActive />);

  expect(
    await screen.findByRole("option", { name: /Catálogo atualizado/ }),
  ).toBeTruthy();
  finishStaleCatalog?.({
    products: [{ ...product, name: "Catálogo antigo" }],
    customers: [customer],
  });
  finishStaleAccounts?.([account]);
  await waitFor(() => {
    expect(
      screen.queryByRole("option", { name: /Catálogo antigo/ }),
    ).toBeNull();
    expect(
      screen.getByRole("option", { name: /Catálogo atualizado/ }),
    ).toBeTruthy();
  });
});

test("mantém item ao falhar a remoção e permite retirar uma linha de pagamento", async () => {
  const user = userEvent.setup();
  render(<SaleForm />);
  await addProduct(user);
  vi.mocked(saleApi.removeSaleItem).mockRejectedValueOnce("SALE_NOT_OPEN");
  await user.click(
    screen.getByRole("button", { name: "Remover item Caneca azul" }),
  );
  expect(
    await screen.findByText(
      "Esta venda não está mais aberta. Feche e reabra o aplicativo para começar outra venda.",
    ),
  ).toBeTruthy();
  expect(screen.getByText("Caneca azul")).toBeTruthy();

  await user.click(screen.getByRole("button", { name: "Adicionar pagamento" }));
  await user.click(screen.getByRole("button", { name: "Adicionar pagamento" }));
  await user.click(screen.getByRole("button", { name: "Remover pagamento 1" }));
  expect(
    screen.getAllByRole("combobox", { name: "Conta do pagamento" }),
  ).toHaveLength(1);
});

test("usa rótulos seguros quando um snapshot não tem descrição", async () => {
  const user = userEvent.setup();
  vi.mocked(saleApi.addProductSaleItem).mockResolvedValueOnce({
    saleId,
    item: { ...item, description: "" },
  });
  vi.mocked(saleApi.addFreeSaleItem).mockResolvedValueOnce({
    saleId,
    item: {
      ...item,
      id: itemId.map((byte) => byte + 1),
      productId: null,
      description: "",
    },
  });
  render(<SaleForm />);
  await screen.findByRole("combobox", { name: "Produto" });
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Produto" }),
    productId.join(","),
  );
  await user.click(
    screen.getByRole("button", { name: "Adicionar ao carrinho" }),
  );
  expect(await screen.findByText("Produto sem descrição")).toBeTruthy();

  await user.selectOptions(
    screen.getByRole("combobox", { name: "Produto" }),
    "free",
  );
  await user.type(
    screen.getByRole("textbox", { name: "Descrição do item" }),
    "Linha sem descrição",
  );
  await user.type(
    screen.getByRole("textbox", { name: "Preço unitário (R$)" }),
    "1,00",
  );
  await user.click(
    screen.getByRole("button", { name: "Adicionar ao carrinho" }),
  );
  expect(
    await within(screen.getByRole("list")).findByText("Item livre"),
  ).toBeTruthy();
});
