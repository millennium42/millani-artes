// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import App from "./App";
import * as accountApi from "./accountApi";
import * as dashboardApi from "./dashboardApi";
import * as entryApi from "./entryApi";
import * as receivableApi from "./receivableApi";
import * as recurrenceApi from "./recurrenceApi";
import * as returnsApi from "./returnsApi";
import * as saleApi from "./saleApi";

vi.mock("./accountApi", () => ({
  createAccount: vi.fn(),
}));

vi.mock("./dashboardApi", () => ({
  readDashboardSnapshot: vi.fn(),
}));

vi.mock("./categoryApi", () => ({
  createCategory: vi.fn(),
}));

vi.mock("./entryApi", () => ({
  listAccounts: vi.fn(),
  createEntry: vi.fn(),
}));

vi.mock("./receivableApi", () => ({
  listOpenReceivables: vi.fn(),
  recordReceivableReceipt: vi.fn(),
}));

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

vi.mock("./returnsApi", () => ({
  cancelPaidSale: vi.fn(),
  listReturnableSales: vi.fn(),
  previewSaleCancellation: vi.fn(),
  recordSaleRefund: vi.fn(),
  recordSaleReturn: vi.fn(),
}));

vi.mock("./saleApi", () => ({
  listSaleAccounts: vi.fn().mockResolvedValue([]),
  listSaleCatalog: vi.fn().mockResolvedValue({ products: [], customers: [] }),
  readSale: vi.fn().mockResolvedValue(null),
  addProductSaleItem: vi.fn(),
  addFreeSaleItem: vi.fn(),
  removeSaleItem: vi.fn(),
  finalizeSale: vi.fn(),
}));

beforeEach(() => {
  vi.mocked(dashboardApi.readDashboardSnapshot).mockResolvedValue({
    totalBalanceCents: "0",
    accountBalances: [],
    todayEntryCents: "0",
    todayExitCents: "0",
    monthSalesCents: "0",
    receivableDueCents: "0",
    payableDueCents: "0",
    factoryResultCents: "0",
    homeExpensesCents: "0",
  });
  vi.mocked(entryApi.listAccounts).mockResolvedValue([]);
  vi.mocked(receivableApi.listOpenReceivables).mockResolvedValue([]);
  vi.mocked(receivableApi.recordReceivableReceipt).mockResolvedValue(undefined);
  vi.mocked(recurrenceApi.listRecurrencePeriod).mockResolvedValue([]);
  vi.mocked(returnsApi.listReturnableSales).mockResolvedValue([]);
  vi.mocked(saleApi.listSaleAccounts).mockResolvedValue([]);
  vi.mocked(saleApi.listSaleCatalog).mockResolvedValue({
    products: [],
    customers: [],
  });
  vi.mocked(saleApi.readSale).mockResolvedValue(null);
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

test("apresenta a marca, o resumo e a configuração de contas", () => {
  const markup = renderToStaticMarkup(<App />);

  expect(markup).toContain("<header>Millani Artes</header>");
  expect(markup).toContain("<h1>Visão geral</h1>");
  expect(markup).toContain("<h2>Contas</h2>");
  expect(markup).not.toContain("Aplicativo local em construção.");
});

test("monta o resumo financeiro do dashboard", async () => {
  render(<App />);

  expect(
    await screen.findByRole("heading", { name: "Resumo financeiro", level: 2 }),
  ).toBeTruthy();
});

test("monta a seção de recebimentos da jornada de cobrança", async () => {
  render(<App />);

  expect(
    await screen.findByRole("heading", { name: "Recebimentos", level: 2 }),
  ).toBeTruthy();
});

test("apresenta cadastro acessivel de categoria", () => {
  render(<App />);

  expect(
    screen.getByRole("heading", { name: "Categorias", level: 2 }),
  ).toBeTruthy();
  expect(
    screen.getByRole("textbox", { name: "Nome da categoria" }),
  ).toBeTruthy();
  expect(screen.getByRole("button", { name: "Salvar categoria" })).toBeTruthy();
});

test("apresenta cadastro de produto na configuração inicial", () => {
  render(<App />);

  expect(
    screen.getByRole("heading", { name: "Cadastrar produto", level: 2 }),
  ).toBeTruthy();
  expect(screen.getByRole("textbox", { name: "Nome do produto" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Salvar produto" })).toBeTruthy();
});

test("apresenta cadastro de cliente na configuração inicial", () => {
  render(<App />);

  expect(
    screen.getByRole("heading", { name: "Cadastrar cliente", level: 2 }),
  ).toBeTruthy();
  expect(screen.getByRole("textbox", { name: "Nome do cliente" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Salvar cliente" })).toBeTruthy();
});

test("apresenta o carrinho de venda na configuração inicial", () => {
  render(<App />);

  expect(
    screen.getByRole("heading", { name: "Montar uma venda", level: 2 }),
  ).toBeTruthy();
});

test("recarrega contas disponiveis apos criar uma conta", async () => {
  const user = userEvent.setup();
  const id = Array.from({ length: 16 }, (_, index) => index + 1);
  vi.mocked(accountApi.createAccount).mockResolvedValue(undefined);
  vi.mocked(entryApi.listAccounts)
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ id, name: "Conta sintética" }])
    .mockResolvedValueOnce([{ id, name: "Conta sintética" }])
    .mockResolvedValueOnce([{ id, name: "Conta sintética" }])
    .mockResolvedValueOnce([{ id, name: "Conta sintética" }]);
  render(<App />);

  await screen.findByText("Cadastre uma conta para registrar uma entrada.");
  await user.type(
    screen.getByRole("textbox", { name: "Nome da conta" }),
    "Conta nova",
  );
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Tipo de conta" }),
    "cash",
  );
  await user.type(
    screen.getByRole("textbox", { name: "Saldo inicial (R$)" }),
    "0,00",
  );
  await user.click(screen.getByRole("button", { name: "Salvar conta" }));

  expect(
    await screen.findAllByRole("option", { name: "Conta sintética" }),
  ).toHaveLength(2);
  expect(entryApi.listAccounts).toHaveBeenCalledTimes(10);
});

test("apresenta o formulário de saída na configuração inicial", async () => {
  render(<App />);

  expect(
    await screen.findByRole("heading", {
      name: "Registrar uma saída",
      level: 2,
    }),
  ).toBeTruthy();
  expect(
    screen.getByText("Cadastre uma conta para registrar uma saída."),
  ).toBeTruthy();
});

test("expõe campos rotulados e percorre o formulário por teclado", async () => {
  const user = userEvent.setup();
  render(<App />);

  const name = screen.getByRole("textbox", { name: "Nome da conta" });
  const type = screen.getByRole("combobox", { name: "Tipo de conta" });
  const balance = screen.getByRole("textbox", { name: "Saldo inicial (R$)" });
  const submit = screen.getByRole("button", { name: "Salvar conta" });
  const refresh = await screen.findByRole("button", {
    name: "Atualizar resumo",
  });

  expect(type.querySelectorAll("option")).toHaveLength(5);
  await user.tab();
  expect(document.activeElement).toBe(refresh);
  await user.tab();
  expect(document.activeElement).toBe(name);
  await user.tab();
  expect(document.activeElement).toBe(type);
  await user.tab();
  expect(document.activeElement).toBe(balance);
  await user.tab();
  expect(document.activeElement).toBe(submit);
});

test("envia o nome literal e os centavos exatos; anuncia e reinicia após sucesso", async () => {
  const user = userEvent.setup();
  vi.mocked(accountApi.createAccount).mockResolvedValue(undefined);
  render(<App />);

  await user.type(
    screen.getByRole("textbox", { name: "Nome da conta" }),
    "  Banco Árvore 🪴  ",
  );
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Tipo de conta" }),
    "bank_pix",
  );
  await user.type(
    screen.getByRole("textbox", { name: "Saldo inicial (R$)" }),
    "123456789012345,67",
  );
  await user.click(screen.getByRole("button", { name: "Salvar conta" }));

  expect(accountApi.createAccount).toHaveBeenCalledWith({
    name: "  Banco Árvore 🪴  ",
    accountType: "bank_pix",
    initialBalanceCents: "12345678901234567",
  });
  expect(
    (
      await screen.findByText("Conta criada. Você pode cadastrar outra.")
    ).closest("[role='status']"),
  ).not.toBeNull();
  expect(
    (screen.getByRole("textbox", { name: "Nome da conta" }) as HTMLInputElement)
      .value,
  ).toBe("");
});

test("anuncia o envio e impede uma segunda submissão enquanto salva", async () => {
  const user = userEvent.setup();
  let finish: (() => void) | undefined;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  vi.mocked(accountApi.createAccount).mockReturnValue(pending);
  render(<App />);

  await user.type(
    screen.getByRole("textbox", { name: "Nome da conta" }),
    "Conta",
  );
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Tipo de conta" }),
    "cash",
  );
  await user.type(
    screen.getByRole("textbox", { name: "Saldo inicial (R$)" }),
    "1,00",
  );
  await user.click(screen.getByRole("button", { name: "Salvar conta" }));

  expect(
    screen
      .getAllByRole("status")
      .some((status) => status.textContent?.includes("Salvando…")),
  ).toBe(true);
  expect(
    screen.getByRole("button", { name: "Salvando…" }).matches(":disabled"),
  ).toBe(true);
  expect(
    screen.getByRole("textbox", { name: "Nome da conta" }).matches(":disabled"),
  ).toBe(true);
  await user.click(screen.getByRole("button", { name: "Salvando…" }));
  expect(accountApi.createAccount).toHaveBeenCalledTimes(1);
  finish?.();
  expect(
    await screen.findByText("Conta criada. Você pode cadastrar outra."),
  ).toBeTruthy();
});

test("recusa sintaxe monetária inválida sem chamar o serviço", async () => {
  const user = userEvent.setup();
  render(<App />);

  await user.type(
    screen.getByRole("textbox", { name: "Nome da conta" }),
    "Conta teste",
  );
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Tipo de conta" }),
    "cash",
  );
  await user.type(
    screen.getByRole("textbox", { name: "Saldo inicial (R$)" }),
    "1,234",
  );
  await user.click(screen.getByRole("button", { name: "Salvar conta" }));

  expect((await screen.findByRole("alert")).textContent).toContain(
    "Use vírgula decimal, no máximo duas casas e sem separador de milhares.",
  );
  expect(document.activeElement).toBe(
    screen.getByRole("textbox", { name: "Saldo inicial (R$)" }),
  );
  expect(accountApi.createAccount).not.toHaveBeenCalled();
});

test("mostra erro de validação do nome e falha de persistência sem expor detalhes", async () => {
  const user = userEvent.setup();
  vi.mocked(accountApi.createAccount).mockRejectedValueOnce(
    "ACCOUNT_NAME_INVALID",
  );
  render(<App />);

  await user.type(
    screen.getByRole("textbox", { name: "Nome da conta" }),
    "   ",
  );
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Tipo de conta" }),
    "other",
  );
  await user.type(
    screen.getByRole("textbox", { name: "Saldo inicial (R$)" }),
    "0,00",
  );
  await user.click(screen.getByRole("button", { name: "Salvar conta" }));
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Digite um nome para a conta.",
  );
  expect(document.activeElement).toBe(
    screen.getByRole("textbox", { name: "Nome da conta" }),
  );

  vi.mocked(accountApi.createAccount).mockRejectedValueOnce(
    "path=C:\\secret\\db.sqlite SQL=INSERT",
  );
  await user.clear(screen.getByRole("textbox", { name: "Nome da conta" }));
  await user.type(
    screen.getByRole("textbox", { name: "Nome da conta" }),
    "Conta",
  );
  await user.click(screen.getByRole("button", { name: "Salvar conta" }));
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Não foi possível salvar a conta. Tente novamente.",
  );
  expect(screen.getByRole("alert").textContent).not.toContain("secret");
});
