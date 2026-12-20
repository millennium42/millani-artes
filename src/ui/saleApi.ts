import { invoke } from "@tauri-apps/api/core";

export type SaleProductOption = {
  id: number[];
  name: string;
  description: string;
  suggestedPriceCents: string;
};

export type SaleCustomerOption = { id: number[]; name: string };

export type SaleCatalog = {
  products: SaleProductOption[];
  customers: SaleCustomerOption[];
};

export type SaleItemSnapshot = {
  id: number[];
  productId: number[] | null;
  description: string;
  quantity: string;
  unitPriceCents: string;
  discountCents: string;
  totalCents: string;
};

export type SaleItemInput = {
  saleId: number[] | null;
  quantity: string;
  unitPriceCents: string;
  discountKind: "amount" | "percentage";
  discountValue: string;
};

export type AddedSaleItem = { saleId: number[]; item: SaleItemSnapshot };

export type SalePaymentInput = {
  accountId: number[];
  amountCents: string;
  context: "home" | "factory";
};

export type FinalizeSaleInput = {
  saleId: number[];
  payments: SalePaymentInput[];
  pending: { customerId: number[]; dueDate: string } | null;
};

export type FinalizedSaleResult = {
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

function mapItem(item: ItemWire): SaleItemSnapshot {
  const [
    id,
    productId,
    description,
    quantity,
    unitPriceCents,
    discountCents,
    totalCents,
  ] = item;
  return {
    id,
    productId,
    description,
    quantity,
    unitPriceCents,
    discountCents,
    totalCents,
  };
}

export async function listSalesCatalog(): Promise<SaleCatalog> {
  const [products, customers] =
    await invoke<[ProductWire[], CustomerWire[]]>("list_sales_catalog");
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

export async function addProductSaleItem(
  input: SaleItemInput & { productId: number[] },
): Promise<AddedSaleItem> {
  const [saleId, item] = await invoke<[number[], ItemWire]>(
    "add_product_sale_item",
    input,
  );
  return { saleId, item: mapItem(item) };
}

export async function addFreeSaleItem(
  input: SaleItemInput & { description: string },
): Promise<AddedSaleItem> {
  const [saleId, item] = await invoke<[number[], ItemWire]>(
    "add_free_sale_item",
    input,
  );
  return { saleId, item: mapItem(item) };
}

export function removeSaleItem(input: {
  saleId: number[];
  itemId: number[];
}): Promise<void> {
  return invoke("remove_sale_item", input);
}

export async function finalizeSale(
  input: FinalizeSaleInput,
): Promise<FinalizedSaleResult> {
  const [saleId, totalCents, paidCents, pendingCents] = await invoke<
    [number[], string, string, string]
  >("finalize_sale", input);
  return { saleId, totalCents, paidCents, pendingCents };
}
