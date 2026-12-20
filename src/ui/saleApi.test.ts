import { afterEach, expect, test, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import {
  addFreeSaleItem,
  addProductSaleItem,
  finalizeSale,
  listSalesCatalog,
  removeSaleItem,
} from "./saleApi";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

afterEach(() => vi.resetAllMocks());

test("maps catalog tuples without exposing customer phone", async () => {
  const productId = Array.from({ length: 16 }, (_, index) => index + 1);
  const customerId = Array.from({ length: 16 }, (_, index) => index + 17);
  vi.mocked(invoke).mockResolvedValueOnce([
    [[productId, "Caneca", "Caneca azul", "2590"]],
    [[customerId, "Cliente sintético"]],
  ]);

  await expect(listSalesCatalog()).resolves.toEqual({
    products: [
      {
        id: productId,
        name: "Caneca",
        description: "Caneca azul",
        suggestedPriceCents: "2590",
      },
    ],
    customers: [{ id: customerId, name: "Cliente sintético" }],
  });
  expect(invoke).toHaveBeenCalledWith("list_sales_catalog");
});

test("sends exact item, removal and finalization commands with string money", async () => {
  const saleId = Array.from({ length: 16 }, (_, index) => index + 1);
  const productId = Array.from({ length: 16 }, (_, index) => index + 17);
  const itemId = Array.from({ length: 16 }, (_, index) => index + 33);
  vi.mocked(invoke)
    .mockResolvedValueOnce([
      saleId,
      [itemId, productId, "Caneca azul", "2", "2590", "180", "5000"],
    ])
    .mockResolvedValueOnce([
      saleId,
      [itemId, null, "Embalagem", "1", "500", "0", "500"],
    ])
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce([saleId, "5500", "1000", "4500"]);

  await addProductSaleItem({
    saleId: null,
    productId,
    quantity: "2",
    unitPriceCents: "2590",
    discountKind: "amount",
    discountValue: "180",
  });
  await addFreeSaleItem({
    saleId,
    description: "Embalagem",
    quantity: "1",
    unitPriceCents: "500",
    discountKind: "amount",
    discountValue: "0",
  });
  await removeSaleItem({ saleId, itemId });
  await finalizeSale({
    saleId,
    payments: [{ accountId: productId, amountCents: "1000", context: "home" }],
    pending: { customerId: itemId, dueDate: "2026-12-31" },
  });

  expect(invoke).toHaveBeenNthCalledWith(1, "add_product_sale_item", {
    saleId: null,
    productId,
    quantity: "2",
    unitPriceCents: "2590",
    discountKind: "amount",
    discountValue: "180",
  });
  expect(invoke).toHaveBeenNthCalledWith(2, "add_free_sale_item", {
    saleId,
    description: "Embalagem",
    quantity: "1",
    unitPriceCents: "500",
    discountKind: "amount",
    discountValue: "0",
  });
  expect(invoke).toHaveBeenNthCalledWith(3, "remove_sale_item", {
    saleId,
    itemId,
  });
  expect(invoke).toHaveBeenNthCalledWith(4, "finalize_sale", {
    saleId,
    payments: [{ accountId: productId, amountCents: "1000", context: "home" }],
    pending: { customerId: itemId, dueDate: "2026-12-31" },
  });
});
