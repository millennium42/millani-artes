import { invoke } from "@tauri-apps/api/core";

export type DashboardAccountBalance = {
  accountName: string;
  balanceCents: string;
};

export type DashboardSnapshot = {
  totalBalanceCents: string;
  accountBalances: DashboardAccountBalance[];
  todayEntryCents: string;
  todayExitCents: string;
  monthSalesCents: string;
  receivableDueCents: string;
  payableDueCents: string;
  factoryResultCents: string;
  homeExpensesCents: string;
};

type DashboardAccountWire = [string, string];
type DashboardSnapshotWire = [
  string,
  DashboardAccountWire[],
  string,
  string,
  string,
  string,
  string,
  string,
  string,
];

const I64_MIN = -(1n << 63n);
const I64_MAX = (1n << 63n) - 1n;

function validCents(value: unknown, signed: boolean): value is string {
  const expression = signed
    ? /^(0|[1-9][0-9]*|-[1-9][0-9]*)$/
    : /^(0|[1-9][0-9]*)$/;
  if (typeof value !== "string" || !expression.test(value)) return false;
  const parsed = BigInt(value);
  return parsed >= I64_MIN && parsed <= I64_MAX;
}

function validAccount(value: unknown): value is DashboardAccountWire {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    typeof value[0] === "string" &&
    value[0].trim().length > 0 &&
    validCents(value[1], true)
  );
}

function dashboardWire(value: unknown): value is DashboardSnapshotWire {
  return (
    Array.isArray(value) &&
    value.length === 9 &&
    validCents(value[0], true) &&
    Array.isArray(value[1]) &&
    value[1].every(validAccount) &&
    validCents(value[2], false) &&
    validCents(value[3], false) &&
    validCents(value[4], false) &&
    validCents(value[5], false) &&
    validCents(value[6], false) &&
    validCents(value[7], true) &&
    validCents(value[8], false)
  );
}

export async function readDashboardSnapshot(): Promise<DashboardSnapshot> {
  let wire: unknown;
  try {
    wire = await invoke<unknown>("read_dashboard_snapshot");
  } catch {
    throw new Error("DASHBOARD_LOAD_FAILED");
  }
  if (!dashboardWire(wire)) throw new Error("DASHBOARD_RESPONSE_INVALID");
  const [
    totalBalanceCents,
    accounts,
    todayEntryCents,
    todayExitCents,
    monthSalesCents,
    receivableDueCents,
    payableDueCents,
    factoryResultCents,
    homeExpensesCents,
  ] = wire;
  return {
    totalBalanceCents,
    accountBalances: accounts.map(([accountName, balanceCents]) => ({
      accountName,
      balanceCents,
    })),
    todayEntryCents,
    todayExitCents,
    monthSalesCents,
    receivableDueCents,
    payableDueCents,
    factoryResultCents,
    homeExpensesCents,
  };
}
