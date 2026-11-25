import { invoke } from "@tauri-apps/api/core";

export type SaleProduct = {
  id: number[];
  name: string;
  description: string;
  suggestedPriceCents: string;
};
export type SaleCustomer = { id: number[]; name: string };
export type SaleAccount = { id: number[]; name: string };
export type SaleItem = {
  id: number[];
  productId: number[] | null;
  description: string;
  quantity: string;
  unitPriceCents: string;
  discountCents: string;
  totalCents: string;
};
export type SaleDraft = {
  id: number[];
  status: "open" | "finalized" | "cancelled";
  items: SaleItem[];
};
export type SalePaymentInput = {
  accountId: number[];
  amountCents: string;
  context: "home" | "factory";
};
export type FinalizeSaleInput = {
  saleId: number[];
  payments: SalePaymentInput[];
  pending: { customerId: number[]; dueAtMs: string } | null;
};
export type FinalizedSale = {
  saleId: number[];
  totalCents: string;
  paidCents: string;
  pendingCents: string;
};

type ProductWire = [number[], string, string, string];
type CustomerWire = [number[], string];
type ItemWire = [
  number[],
  number[] | null,
  string,
  string,
  string,
  string,
  string,
];
type SaleWire = [number[], string, ItemWire[]];

export async function listSaleCatalog(): Promise<{
  products: SaleProduct[];
  customers: SaleCustomer[];
}> {
  const [products, customers] =
    await invoke<[ProductWire[], CustomerWire[]]>("list_sale_catalog");
  return {
    products: products.map(([id, name, description, suggestedPriceCents]) => ({
      id,
      name,
      description,
      suggestedPriceCents,
    })),
    customers: customers.map(([id, name]) => ({ id, name })),
  };
}

export async function listSaleAccounts(): Promise<SaleAccount[]> {
  const rows = await invoke<CustomerWire[]>("list_accounts");
  return rows.map(([id, name]) => ({ id, name }));
}

export function addProductSaleItem(input: {
  saleId: number[] | null;
  productId: number[];
  quantity: string;
  unitPriceCents: string;
  discount:
    | { type: "amount"; amountCents: string }
    | { type: "percent"; basisPoints: string };
}): Promise<number[]> {
  return invoke("add_product_sale_item", input);
}

export function addFreeSaleItem(input: {
  saleId: number[] | null;
  description: string;
  quantity: string;
  unitPriceCents: string;
  discount:
    | { type: "amount"; amountCents: string }
    | { type: "percent"; basisPoints: string };
}): Promise<number[]> {
  return invoke("add_free_sale_item", input);
}

export async function readSale(saleId: number[]): Promise<SaleDraft | null> {
  const wire = await invoke<SaleWire | null>("read_sale", { saleId });
  if (wire === null) return null;
  const [id, status, items] = wire;
  if (status !== "open" && status !== "finalized" && status !== "cancelled") {
    throw new Error("SALE_RESPONSE_INVALID");
  }
  return {
    id,
    status,
    items: items.map(
      ([
        itemId,
        productId,
        description,
        quantity,
        unitPriceCents,
        discountCents,
        totalCents,
      ]) => ({
        id: itemId,
        productId,
        description,
        quantity,
        unitPriceCents,
        discountCents,
        totalCents,
      }),
    ),
  };
}

export function removeSaleItem(
  saleId: number[],
  itemId: number[],
): Promise<void> {
  return invoke("remove_sale_item", { saleId, itemId });
}

export async function finalizeSale(
  input: FinalizeSaleInput,
): Promise<FinalizedSale> {
  const [saleId, totalCents, paidCents, pendingCents] = await invoke<
    [number[], string, string, string]
  >("finalize_sale", input);
  return { saleId, totalCents, paidCents, pendingCents };
}
