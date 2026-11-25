import { invoke } from "@tauri-apps/api/core";
import { afterEach, expect, test, vi } from "vitest";
import { readDashboardSnapshot } from "./dashboardApi";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

afterEach(() => vi.resetAllMocks());

const wire = [
  "10225",
  [["Conta sintética", "10225"]],
  "500",
  "275",
  "3000",
  "1200",
  "4000",
  "-75",
  "200",
];

test("mapeia as nove projeções da resposta canônica", async () => {
  vi.mocked(invoke).mockResolvedValue(wire);

  await expect(readDashboardSnapshot()).resolves.toEqual({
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
  });
  expect(invoke).toHaveBeenCalledWith("read_dashboard_snapshot");
  expect(invoke).toHaveBeenCalledTimes(1);
});

test.each([
  [[...wire, "unexpected"]],
  [["9223372036854775808", ...wire.slice(1)]],
  [[...wire.slice(0, 2), "-1", ...wire.slice(3)]],
  [[wire[0], [["", "1"]], ...wire.slice(2)]],
])("recusa resposta malformada sem normalizar campos: %j", async (invalid) => {
  vi.mocked(invoke).mockResolvedValue(invalid);

  await expect(readDashboardSnapshot()).rejects.toThrow(
    "DASHBOARD_RESPONSE_INVALID",
  );
});

test("converte falha IPC em código estático", async () => {
  vi.mocked(invoke).mockRejectedValue(new Error("/private/path/database"));

  await expect(readDashboardSnapshot()).rejects.toThrow(
    "DASHBOARD_LOAD_FAILED",
  );
});
