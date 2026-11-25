import { invoke } from "@tauri-apps/api/core";
import { afterEach, expect, test, vi } from "vitest";
import { listOpenReceivables, recordReceivableReceipt } from "./receivableApi";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

afterEach(() => vi.resetAllMocks());

test("mapeia somente os campos mínimos de recebíveis abertos", async () => {
  const receivableId = Array.from({ length: 16 }, (_, index) => index);
  const saleId = Array.from({ length: 16 }, (_, index) => 255 - index);
  vi.mocked(invoke).mockResolvedValue([
    [receivableId, saleId, "Cliente sintético", "1800000000000", "1250"],
  ]);

  await expect(listOpenReceivables()).resolves.toEqual([
    {
      receivableId,
      saleId,
      customerName: "Cliente sintético",
      dueAtMs: "1800000000000",
      remainingDueCents: "1250",
    },
  ]);
  expect(invoke).toHaveBeenCalledWith("list_open_receivables");
});

test("envia somente recebível, conta, centavos e contexto", async () => {
  vi.mocked(invoke).mockResolvedValue(undefined);
  const input = {
    receivableId: Array.from({ length: 16 }, (_, index) => index),
    accountId: Array.from({ length: 16 }, (_, index) => 255 - index),
    amountCents: "9223372036854775807",
    context: "factory" as const,
  };

  await recordReceivableReceipt(input);

  expect(invoke).toHaveBeenCalledWith("record_receivable_receipt", input);
  expect(invoke).toHaveBeenCalledTimes(1);
});

test("recusa resposta com identificador malformado", async () => {
  vi.mocked(invoke).mockResolvedValue([
    [[1, 2], Array(16).fill(3), "Cliente sintético", "1800000000000", "1250"],
  ]);

  await expect(listOpenReceivables()).rejects.toThrow(
    "RECEIVABLE_RESPONSE_INVALID",
  );
});
