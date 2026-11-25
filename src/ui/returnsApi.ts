import { invoke } from "@tauri-apps/api/core";

export type ReturnContext = "home" | "factory";
export type ReturnableItem = {
  saleItemId: number[];
  description: string;
  soldQuantity: string;
  availableQuantity: string;
};
export type ReturnableRefund = {
  returnItemId: number[];
  saleItemId: number[];
  description: string;
  quantity: string;
  availableCents: string;
};
export type ReturnableSale = {
  saleId: number[];
  totalCents: string;
  items: ReturnableItem[];
  refunds: ReturnableRefund[];
};
export type CancellationTarget = {
  kind: "existing_return_item" | "cancellation_return_for_sale_item";
  id: number[];
};
export type CancellationPreview = {
  saleId: number[];
  returns: Array<{
    saleItemId: number[];
    quantity: string;
    returnAmountCents: string;
  }>;
  refunds: Array<{ target: CancellationTarget; amountCents: string }>;
};
export type CancellationRefundRoute = {
  target: CancellationTarget;
  accountId: number[];
  context: ReturnContext;
};

type ReturnItemWire = [number[], string, string, string];
type RefundWire = [number[], number[], string, string, string];
type ReturnSaleWire = [number[], string, ReturnItemWire[], RefundWire[]];
type CancellationReturnWire = [number[], string, string];
type CancellationRefundWire = [0 | 1, number[], string];
type CancellationPreviewWire = [
  number[],
  CancellationReturnWire[],
  CancellationRefundWire[],
];
type CancellationRouteWire = [0 | 1, number[], number[], ReturnContext];

const I64_MAX = (1n << 63n) - 1n;

function validId(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    value.length === 16 &&
    value.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)
  );
}

function validIntegerText(value: unknown, allowZero: boolean): value is string {
  if (typeof value !== "string" || !/^(0|[1-9][0-9]*)$/.test(value))
    return false;
  const parsed = BigInt(value);
  return (
    parsed.toString() === value &&
    parsed <= I64_MAX &&
    (allowZero || parsed > 0n)
  );
}

function validContext(value: unknown): value is ReturnContext {
  return value === "home" || value === "factory";
}

function validSaleItem(value: unknown): value is ReturnItemWire {
  return (
    Array.isArray(value) &&
    value.length === 4 &&
    validId(value[0]) &&
    typeof value[1] === "string" &&
    value[1].length > 0 &&
    validIntegerText(value[2], false) &&
    validIntegerText(value[3], false) &&
    BigInt(value[3]) <= BigInt(value[2])
  );
}

function validRefund(value: unknown): value is RefundWire {
  return (
    Array.isArray(value) &&
    value.length === 5 &&
    validId(value[0]) &&
    validId(value[1]) &&
    typeof value[2] === "string" &&
    value[2].length > 0 &&
    validIntegerText(value[3], false) &&
    validIntegerText(value[4], false)
  );
}

function validTarget(kind: unknown, id: unknown): id is number[] {
  return (kind === 0 || kind === 1) && validId(id);
}

function targetFromWire(kind: 0 | 1, id: number[]): CancellationTarget {
  return {
    kind:
      kind === 0 ? "existing_return_item" : "cancellation_return_for_sale_item",
    id,
  };
}

function targetToWire(target: CancellationTarget): [0 | 1, number[]] {
  return [target.kind === "existing_return_item" ? 0 : 1, target.id];
}

function validPreview(value: unknown): value is CancellationPreviewWire {
  if (!Array.isArray(value) || value.length !== 3 || !validId(value[0]))
    return false;
  const returns = value[1];
  const refunds = value[2];
  return (
    Array.isArray(returns) &&
    returns.every(
      (row) =>
        Array.isArray(row) &&
        row.length === 3 &&
        validId(row[0]) &&
        validIntegerText(row[1], false) &&
        validIntegerText(row[2], true),
    ) &&
    Array.isArray(refunds) &&
    refunds.every(
      (row) =>
        Array.isArray(row) &&
        row.length === 3 &&
        validTarget(row[0], row[1]) &&
        validIntegerText(row[2], false),
    )
  );
}

function saleWire(value: unknown): value is ReturnSaleWire {
  return (
    Array.isArray(value) &&
    value.length === 4 &&
    validId(value[0]) &&
    validIntegerText(value[1], true) &&
    Array.isArray(value[2]) &&
    value[2].every(validSaleItem) &&
    Array.isArray(value[3]) &&
    value[3].every(validRefund) &&
    (value[2].length > 0 || value[3].length > 0)
  );
}

export async function listReturnableSales(): Promise<ReturnableSale[]> {
  const rows = await invoke<unknown>("list_returnable_sales");
  if (!Array.isArray(rows) || !rows.every(saleWire)) {
    throw new Error("SALE_RETURN_RESPONSE_INVALID");
  }
  return rows.map(([saleId, totalCents, items, refunds]) => ({
    saleId,
    totalCents,
    items: items.map(
      ([saleItemId, description, soldQuantity, availableQuantity]) => ({
        saleItemId,
        description,
        soldQuantity,
        availableQuantity,
      }),
    ),
    refunds: refunds.map(
      ([returnItemId, saleItemId, description, quantity, availableCents]) => ({
        returnItemId,
        saleItemId,
        description,
        quantity,
        availableCents,
      }),
    ),
  }));
}

export function recordSaleReturn(input: {
  saleItemId: number[];
  quantity: string;
}): Promise<void> {
  if (!validId(input.saleItemId) || !validIntegerText(input.quantity, false)) {
    return Promise.reject(new Error("SALE_RETURN_INVALID"));
  }
  return invoke("record_sale_return", input);
}

export function recordSaleRefund(input: {
  returnItemId: number[];
  amountCents: string;
  accountId: number[];
  context: ReturnContext;
}): Promise<void> {
  if (
    !validId(input.returnItemId) ||
    !validIntegerText(input.amountCents, false) ||
    !validId(input.accountId) ||
    !validContext(input.context)
  ) {
    return Promise.reject(new Error("SALE_RETURN_INVALID"));
  }
  return invoke("record_sale_refund", input);
}

export async function previewSaleCancellation(
  saleId: number[],
): Promise<CancellationPreview> {
  if (!validId(saleId)) throw new Error("SALE_RETURN_INVALID");
  const wire = await invoke<unknown>("preview_sale_cancellation", { saleId });
  if (!validPreview(wire)) throw new Error("SALE_RETURN_RESPONSE_INVALID");
  return {
    saleId: wire[0],
    returns: wire[1].map(([saleItemId, quantity, returnAmountCents]) => ({
      saleItemId,
      quantity,
      returnAmountCents,
    })),
    refunds: wire[2].map(([kind, id, amountCents]) => ({
      target: targetFromWire(kind, id),
      amountCents,
    })),
  };
}

export function cancelPaidSale(input: {
  preview: CancellationPreview;
  routes: CancellationRefundRoute[];
}): Promise<void> {
  const { preview, routes } = input;
  if (
    !validId(preview.saleId) ||
    !routes.every(
      (route) =>
        validId(route.target.id) &&
        validId(route.accountId) &&
        validContext(route.context) &&
        (route.target.kind === "existing_return_item" ||
          route.target.kind === "cancellation_return_for_sale_item"),
    )
  ) {
    return Promise.reject(new Error("SALE_RETURN_INVALID"));
  }
  const previewWire: CancellationPreviewWire = [
    preview.saleId,
    preview.returns.map(({ saleItemId, quantity, returnAmountCents }) => [
      saleItemId,
      quantity,
      returnAmountCents,
    ]),
    preview.refunds.map(({ target, amountCents }) => [
      ...targetToWire(target),
      amountCents,
    ]),
  ];
  const routesWire: CancellationRouteWire[] = routes.map(
    ({ target, accountId, context }) => [
      ...targetToWire(target),
      accountId,
      context,
    ],
  );
  if (!validPreview(previewWire)) {
    return Promise.reject(new Error("SALE_RETURN_INVALID"));
  }
  return invoke("cancel_paid_sale", {
    preview: previewWire,
    routes: routesWire,
  });
}
