// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import App from "./App";
import * as accountApi from "./accountApi";
import * as customerApi from "./customerApi";
import * as entryApi from "./entryApi";
import * as productApi from "./productApi";
import * as saleApi from "./saleApi";

vi.mock("./accountApi", () => ({
  createAccount: vi.fn(),
}));

vi.mock("./categoryApi", () => ({
  createCategory: vi.fn(),
}));

vi.mock("./customerApi", () => ({
  createCustomer: vi.fn(),
}));

vi.mock("./entryApi", () => ({
  listAccounts: vi.fn(),
  createEntry: vi.fn(),
}));

vi.mock("./productApi", () => ({
  createProduct: vi.fn(),
}));

vi.mock("./saleApi", () => ({
  listSalesCatalog: vi.fn(),
  addProductSaleItem: vi.fn(),
  addFreeSaleItem: vi.fn(),
  removeSaleItem: vi.fn(),
  finalizeSale: vi.fn(),
}));

beforeEach(() => {
  vi.mocked(entryApi.listAccounts).mockResolvedValue([]);
  vi.mocked(saleApi.listSalesCatalog).mockResolvedValue({
    products: [],
    customers: [],
  });
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

test("apresenta a marca, o menu e a página inicial de contas", () => {
  const markup = renderToStaticMarkup(<App />);

  expect(markup).toContain("Millani Artes");
  expect(markup).toContain('aria-label="Menu principal"');
  expect(markup).toContain('<h1 id="page-title">Contas</h1>');
  expect(markup).not.toContain("Aplicativo local em construção.");
});

test("organiza os fluxos em menus e submenus sem perder o texto digitado", async () => {
  const user = userEvent.setup();
  render(<App />);

  expect(
    screen.getByRole("navigation", { name: "Menu principal" }),
  ).toBeTruthy();
  expect(screen.getByRole("button", { name: "Cadastros" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Contas" })).toBeTruthy();

  await user.type(
    screen.getByRole("textbox", { name: "Nome da conta" }),
    "Conta que permanece",
  );
  await user.click(screen.getByRole("button", { name: "Movimentações" }));
  await user.click(screen.getByRole("button", { name: "Saídas" }));

  expect(
    screen.getByRole("heading", { name: "Registrar uma saída", level: 2 }),
  ).toBeTruthy();
  expect(screen.queryByRole("textbox", { name: "Nome da conta" })).toBeNull();

  await user.click(screen.getByRole("button", { name: "Cadastros" }));
  expect(screen.getByRole("textbox", { name: "Nome da conta" })).toHaveProperty(
    "value",
    "Conta que permanece",
  );
});

test("apresenta cadastro acessivel de categoria pelo submenu", async () => {
  const user = userEvent.setup();
  render(<App />);

  await user.click(screen.getByRole("button", { name: "Categorias" }));

  expect(
    screen.getByRole("heading", { name: "Categorias", level: 1 }),
  ).toBeTruthy();
  expect(
    screen.getByRole("textbox", { name: "Nome da categoria" }),
  ).toBeTruthy();
  expect(screen.getByRole("button", { name: "Salvar categoria" })).toBeTruthy();
});

test("apresenta cadastro de produto pelo submenu", async () => {
  const user = userEvent.setup();
  render(<App />);

  await user.click(screen.getByRole("button", { name: "Produtos" }));

  expect(
    screen.getByRole("heading", { name: "Cadastrar produto", level: 2 }),
  ).toBeTruthy();
  expect(screen.getByRole("textbox", { name: "Nome do produto" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Salvar produto" })).toBeTruthy();
});

test("apresenta cadastro de cliente pelo submenu", async () => {
  const user = userEvent.setup();
  render(<App />);

  await user.click(screen.getByRole("button", { name: "Clientes" }));

  expect(
    screen.getByRole("heading", { name: "Cadastrar cliente", level: 2 }),
  ).toBeTruthy();
  expect(screen.getByRole("textbox", { name: "Nome do cliente" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Salvar cliente" })).toBeTruthy();
});

test("mantém o submenu visível enquanto salva um cliente", async () => {
  const user = userEvent.setup();
  let finish: (() => void) | undefined;
  vi.mocked(customerApi.createCustomer).mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  render(<App />);

  await user.click(screen.getByRole("button", { name: "Clientes" }));
  await user.type(
    screen.getByRole("textbox", { name: "Nome do cliente" }),
    "Cliente",
  );
  await user.click(screen.getByRole("button", { name: "Salvar cliente" }));

  const movements = screen.getByRole("button", { name: "Movimentações" });
  expect(movements.matches(":disabled")).toBe(true);
  await user.click(movements);
  expect(
    screen.getByRole("heading", { name: "Cadastrar cliente", level: 2 }),
  ).toBeTruthy();

  finish?.();
  expect(await screen.findByText("Cliente cadastrado.")).toBeTruthy();
  expect(movements.matches(":disabled")).toBe(false);
});

test("mantém o submenu visível enquanto salva um produto", async () => {
  const user = userEvent.setup();
  let finish: (() => void) | undefined;
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  vi.mocked(productApi.createProduct).mockReturnValue(pending);
  render(<App />);

  await user.click(screen.getByRole("button", { name: "Produtos" }));
  await user.type(
    screen.getByRole("textbox", { name: "Nome do produto" }),
    "Produto",
  );
  await user.type(
    screen.getByRole("textbox", { name: "Preço sugerido (R$)" }),
    "0,00",
  );
  await user.click(screen.getByRole("button", { name: "Salvar produto" }));

  const movements = screen.getByRole("button", { name: "Movimentações" });
  expect(movements.matches(":disabled")).toBe(true);
  await user.click(movements);
  expect(
    screen.getByRole("heading", { name: "Cadastrar produto", level: 2 }),
  ).toBeTruthy();

  finish?.();
  expect(await screen.findByText("Produto cadastrado.")).toBeTruthy();
  expect(movements.matches(":disabled")).toBe(false);
});

test("recarrega contas disponiveis apos criar uma conta", async () => {
  const user = userEvent.setup();
  const id = Array.from({ length: 16 }, (_, index) => index + 1);
  vi.mocked(accountApi.createAccount).mockResolvedValue(undefined);
  vi.mocked(entryApi.listAccounts)
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([])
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

  await user.click(screen.getByRole("button", { name: "Movimentações" }));
  await user.click(screen.getByRole("button", { name: "Entradas" }));

  expect(
    await screen.findAllByRole("option", { name: "Conta sintética" }),
  ).toHaveLength(1);
  expect(entryApi.listAccounts).toHaveBeenCalledTimes(6);
});

test("apresenta o formulário de saída pelo submenu", async () => {
  const user = userEvent.setup();
  render(<App />);

  await user.click(screen.getByRole("button", { name: "Movimentações" }));
  await user.click(screen.getByRole("button", { name: "Saídas" }));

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

test("apresenta a jornada de venda em Movimentações → Vendas", async () => {
  const user = userEvent.setup();
  render(<App />);

  await user.click(screen.getByRole("button", { name: "Movimentações" }));
  await user.click(screen.getByRole("button", { name: "Vendas" }));

  expect(
    screen.getByRole("heading", { name: "Vendas", level: 1 }),
  ).toBeTruthy();
  expect(
    await screen.findByRole("heading", { name: "Itens da venda" }),
  ).toBeTruthy();
  expect(screen.getByRole("button", { name: "Concluir venda" })).toBeTruthy();
});

test("expõe campos rotulados e percorre o formulário por teclado", async () => {
  const user = userEvent.setup();
  render(<App />);

  const registrations = screen.getByRole("button", { name: "Cadastros" });
  const movements = screen.getByRole("button", { name: "Movimentações" });
  const accounts = screen.getByRole("button", { name: "Contas" });
  const categories = screen.getByRole("button", { name: "Categorias" });
  const products = screen.getByRole("button", { name: "Produtos" });
  const customers = screen.getByRole("button", { name: "Clientes" });
  const name = screen.getByRole("textbox", { name: "Nome da conta" });
  const type = screen.getByRole("combobox", { name: "Tipo de conta" });
  const balance = screen.getByRole("textbox", { name: "Saldo inicial (R$)" });
  const submit = screen.getByRole("button", { name: "Salvar conta" });

  expect(type.querySelectorAll("option")).toHaveLength(5);
  await user.tab();
  expect(document.activeElement).toBe(registrations);
  await user.tab();
  expect(document.activeElement).toBe(movements);
  await user.tab();
  expect(document.activeElement).toBe(accounts);
  await user.tab();
  expect(document.activeElement).toBe(categories);
  await user.tab();
  expect(document.activeElement).toBe(products);
  await user.tab();
  expect(document.activeElement).toBe(customers);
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
  const movements = screen.getByRole("button", { name: "Movimentações" });
  expect(movements.matches(":disabled")).toBe(true);
  await user.click(movements);
  expect(
    screen.getByRole("heading", { name: "Contas", level: 1 }),
  ).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Salvando…" }));
  expect(accountApi.createAccount).toHaveBeenCalledTimes(1);
  finish?.();
  expect(
    await screen.findByText("Conta criada. Você pode cadastrar outra."),
  ).toBeTruthy();
  expect(movements.matches(":disabled")).toBe(false);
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
