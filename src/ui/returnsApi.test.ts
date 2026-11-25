import { invoke } from "@tauri-apps/api/core";
import { afterEach, expect, test, vi } from "vitest";
import {
  cancelPaidSale,
  listReturnableSales,
  previewSaleCancellation,
  recordSaleRefund,
  recordSaleReturn,
} from "./returnsApi";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
afterEach(() => vi.resetAllMocks());

const saleId = Array.from({ length: 16 }, (_, index) => index + 1);
const itemId = Array(16).fill(2);
const returnId = Array(16).fill(3);
const accountId = Array(16).fill(4);

test("converte somente casos de devolução e reembolso ainda disponíveis", async () => {
  vi.mocked(invoke).mockResolvedValue([
    [
      saleId,
      "3000",
      [[itemId, "Vaso", "2", "1"]],
      [[returnId, itemId, "Vaso", "1", "800"]],
    ],
  ]);

  await expect(listReturnableSales()).resolves.toEqual([
    {
      saleId,
      totalCents: "3000",
      items: [
        {
          saleItemId: itemId,
          description: "Vaso",
          soldQuantity: "2",
          availableQuantity: "1",
        },
      ],
      refunds: [
        {
          returnItemId: returnId,
          saleItemId: itemId,
          description: "Vaso",
          quantity: "1",
          availableCents: "800",
        },
      ],
    },
  ]);
  expect(invoke).toHaveBeenCalledWith("list_returnable_sales");
});

test("rejeita projeções com forma ou valores não canônicos", async () => {
  vi.mocked(invoke).mockResolvedValue([[saleId, "03000", [], []]]);
  await expect(listReturnableSales()).rejects.toThrow(
    "SALE_RETURN_RESPONSE_INVALID",
  );
  vi.mocked(invoke).mockResolvedValue([
    [saleId, "3000", [[itemId, "Vaso", "2", "3"]], []],
  ]);
  await expect(listReturnableSales()).rejects.toThrow(
    "SALE_RETURN_RESPONSE_INVALID",
  );
});

test("envia devolução e reembolso como operações separadas e explícitas", async () => {
  vi.mocked(invoke).mockResolvedValue(undefined);

  await recordSaleReturn({ saleItemId: itemId, quantity: "1" });
  expect(invoke).toHaveBeenLastCalledWith("record_sale_return", {
    saleItemId: itemId,
    quantity: "1",
  });
  await recordSaleRefund({
    returnItemId: returnId,
    amountCents: "800",
    accountId,
    context: "home",
  });
  expect(invoke).toHaveBeenLastCalledWith("record_sale_refund", {
    returnItemId: returnId,
    amountCents: "800",
    accountId,
    context: "home",
  });
  expect(invoke).toHaveBeenCalledTimes(2);
});

test("valida preview completo e envia-o sem alteração ao cancelamento", async () => {
  const previewWire = [saleId, [[itemId, "1", "1000"]], [[0, returnId, "800"]]];
  vi.mocked(invoke).mockResolvedValue(previewWire);

  const preview = await previewSaleCancellation(saleId);
  expect(preview).toEqual({
    saleId,
    returns: [{ saleItemId: itemId, quantity: "1", returnAmountCents: "1000" }],
    refunds: [
      {
        target: { kind: "existing_return_item", id: returnId },
        amountCents: "800",
      },
    ],
  });
  expect(invoke).toHaveBeenCalledWith("preview_sale_cancellation", { saleId });

  vi.mocked(invoke).mockResolvedValue(undefined);
  await cancelPaidSale({
    preview,
    routes: [
      { target: preview.refunds[0].target, accountId, context: "factory" },
    ],
  });
  expect(invoke).toHaveBeenLastCalledWith("cancel_paid_sale", {
    preview: previewWire,
    routes: [[0, returnId, accountId, "factory"]],
  });
});

test("não chama IPC para valores, IDs ou rotas inválidos", async () => {
  await expect(
    recordSaleReturn({ saleItemId: itemId, quantity: "01" }),
  ).rejects.toThrow("SALE_RETURN_INVALID");
  await expect(
    recordSaleRefund({
      returnItemId: returnId,
      amountCents: "0",
      accountId,
      context: "home",
    }),
  ).rejects.toThrow("SALE_RETURN_INVALID");
  expect(invoke).not.toHaveBeenCalled();
});
