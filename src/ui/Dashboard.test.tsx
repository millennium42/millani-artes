// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import Dashboard from "./Dashboard";
import { readDashboardSnapshot, type DashboardSnapshot } from "./dashboardApi";

vi.mock("./dashboardApi", () => ({ readDashboardSnapshot: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const snapshot: DashboardSnapshot = {
  totalBalanceCents: "10225",
  accountBalances: [
    {
      accountName: "Conta sintética",
      balanceCents: "10225",
    },
  ],
  todayEntryCents: "500",
  todayExitCents: "275",
  monthSalesCents: "3000",
  receivableDueCents: "1200",
  payableDueCents: "4000",
  factoryResultCents: "-75",
  homeExpensesCents: "200",
};

test("mostra as nove projeções DSH com moeda legível", async () => {
  vi.mocked(readDashboardSnapshot).mockResolvedValue(snapshot);
  render(<Dashboard />);

  for (const label of [
    "Saldo total",
    "Saldo por conta",
    "Entradas de hoje",
    "Saídas de hoje",
    "Vendas brutas do mês",
    "A receber",
    "A pagar",
    "Resultado da Fábrica",
    "Gastos da Casa",
  ]) {
    expect(await screen.findByText(label)).toBeTruthy();
  }
  expect(
    screen.getByRole("heading", { name: "Resumo financeiro", level: 2 }),
  ).toBeTruthy();
  expect(
    screen.getByRole("heading", { name: "Saldo por conta", level: 3 }),
  ).toBeTruthy();
  for (const label of [
    "Saldo total",
    "Entradas de hoje",
    "Saídas de hoje",
    "Vendas brutas do mês",
    "A receber",
    "A pagar",
    "Resultado da Fábrica",
    "Gastos da Casa",
  ]) {
    expect(screen.getByText(label).tagName).toBe("DT");
  }
  expect(screen.getByText("Conta sintética")).toBeTruthy();
  expect(screen.getByText("Saldo total").nextElementSibling?.textContent).toBe(
    "R$ 102,25",
  );
  expect(screen.getByText("-R$ 0,75")).toBeTruthy();
});

test("atualiza somente após nova leitura explícita", async () => {
  vi.mocked(readDashboardSnapshot)
    .mockResolvedValueOnce(snapshot)
    .mockResolvedValueOnce({ ...snapshot, totalBalanceCents: "12000" });
  render(<Dashboard />);

  expect(await screen.findByText("Conta sintética")).toBeTruthy();
  expect(screen.getByText("Saldo total").nextElementSibling?.textContent).toBe(
    "R$ 102,25",
  );
  expect(readDashboardSnapshot).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Atualizar resumo" }));

  expect(await screen.findByText("R$ 120,00")).toBeTruthy();
  expect(readDashboardSnapshot).toHaveBeenCalledTimes(2);
});

test("mostra erro estático e permite tentar a leitura de novo", async () => {
  vi.mocked(readDashboardSnapshot)
    .mockRejectedValueOnce(new Error("private sqlite detail"))
    .mockResolvedValueOnce(snapshot);
  render(<Dashboard />);

  expect(
    await screen.findByText("Não foi possível carregar o resumo financeiro."),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
  expect(await screen.findByText("Conta sintética")).toBeTruthy();
  expect(screen.queryByText("private sqlite detail")).toBeNull();
});

test("explica quando ainda não há contas", async () => {
  vi.mocked(readDashboardSnapshot).mockResolvedValue({
    ...snapshot,
    totalBalanceCents: "0",
    accountBalances: [],
  });
  render(<Dashboard />);

  expect(
    await screen.findByText("Nenhuma conta cadastrada ainda."),
  ).toBeTruthy();
});

test("mantém contas homônimas em linhas separadas sem exibir identificadores", async () => {
  vi.mocked(readDashboardSnapshot).mockResolvedValue({
    ...snapshot,
    accountBalances: [
      { accountName: "Conta repetida", balanceCents: "100" },
      { accountName: "Conta repetida", balanceCents: "200" },
    ],
  });
  render(<Dashboard />);

  const accounts = await screen.findAllByText("Conta repetida");
  expect(accounts).toHaveLength(2);
  expect(accounts[0].parentElement?.textContent).toBe("Conta repetidaR$ 1,00");
  expect(accounts[1].parentElement?.textContent).toBe("Conta repetidaR$ 2,00");
});
