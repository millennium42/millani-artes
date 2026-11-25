import { invoke } from "@tauri-apps/api/core";
import { afterEach, expect, test, vi } from "vitest";
import {
  addFreeSaleItem,
  addProductSaleItem,
  finalizeSale,
  listSaleAccounts,
  listSaleCatalog,
  readSale,
  removeSaleItem,
} from "./saleApi";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

afterEach(() => vi.resetAllMocks());

test("retorna somente dados mínimos do catálogo e das contas", async () => {
  const productId = Array.from({ length: 16 }, (_, index) => index);
  const customerId = Array.from({ length: 16 }, (_, index) => 255 - index);
  vi.mocked(invoke)
    .mockResolvedValueOnce([
      [[productId, "Vaso", "Cerâmica", "123456789012345678"]],
      [[customerId, "Ana"]],
    ])
    .mockResolvedValueOnce([[productId, "Dinheiro"]]);

  await expect(listSaleCatalog()).resolves.toEqual({
    products: [
      {
        id: productId,
        name: "Vaso",
        description: "Cerâmica",
        suggestedPriceCents: "123456789012345678",
      },
    ],
    customers: [{ id: customerId, name: "Ana" }],
  });
  await expect(listSaleAccounts()).resolves.toEqual([
    { id: productId, name: "Dinheiro" },
  ]);
  expect(invoke).toHaveBeenNthCalledWith(1, "list_sale_catalog");
  expect(invoke).toHaveBeenNthCalledWith(2, "list_accounts");
});

test("mapeia rascunho persistido sem converter centavos para number", async () => {
  const saleId = Array.from({ length: 16 }, (_, index) => index + 1);
  const itemId = Array.from({ length: 16 }, (_, index) => index + 2);
  vi.mocked(invoke).mockResolvedValueOnce([
    saleId,
    "open",
    [
      [
        itemId,
        null,
        "Peça livre",
        "2",
        "9007199254740993",
        "1",
        "18014398509481985",
      ],
    ],
  ]);

  await expect(readSale(saleId)).resolves.toEqual({
    id: saleId,
    status: "open",
    items: [
      {
        id: itemId,
        productId: null,
        description: "Peça livre",
        quantity: "2",
        unitPriceCents: "9007199254740993",
        discountCents: "1",
        totalCents: "18014398509481985",
      },
    ],
  });
  expect(invoke).toHaveBeenCalledWith("read_sale", { saleId });
});

test("envia payloads mínimos de item, remoção e finalização", async () => {
  vi.mocked(invoke)
    .mockResolvedValueOnce([1, 2, 3])
    .mockResolvedValueOnce([1, 2, 3])
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce([[1, 2, 3], "1200", "800", "400"]);
  const saleId = [1, 2, 3];
  const productId = [4, 5, 6];
  const itemId = [7, 8, 9];
  const payment = {
    accountId: [10, 11, 12],
    amountCents: "800",
    context: "factory" as const,
  };

  await addProductSaleItem({
    saleId,
    productId,
    quantity: "2",
    unitPriceCents: "600",
    discount: { type: "percent", basisPoints: "1000" },
  });
  await addFreeSaleItem({
    saleId: null,
    description: "Serviço",
    quantity: "1",
    unitPriceCents: "500",
    discount: { type: "amount", amountCents: "0" },
  });
  await removeSaleItem(saleId, itemId);
  await expect(
    finalizeSale({
      saleId,
      payments: [payment],
      pending: { customerId: [13, 14], dueAtMs: "1798761599999" },
    }),
  ).resolves.toEqual({
    saleId: [1, 2, 3],
    totalCents: "1200",
    paidCents: "800",
    pendingCents: "400",
  });

  expect(invoke).toHaveBeenNthCalledWith(1, "add_product_sale_item", {
    saleId,
    productId,
    quantity: "2",
    unitPriceCents: "600",
    discount: { type: "percent", basisPoints: "1000" },
  });
  expect(invoke).toHaveBeenNthCalledWith(2, "add_free_sale_item", {
    saleId: null,
    description: "Serviço",
    quantity: "1",
    unitPriceCents: "500",
    discount: { type: "amount", amountCents: "0" },
  });
  expect(invoke).toHaveBeenNthCalledWith(3, "remove_sale_item", {
    saleId,
    itemId,
  });
  expect(invoke).toHaveBeenNthCalledWith(4, "finalize_sale", {
    saleId,
    payments: [payment],
    pending: { customerId: [13, 14], dueAtMs: "1798761599999" },
  });
});
