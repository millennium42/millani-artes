import { invoke } from "@tauri-apps/api/core";
import { afterEach, expect, test, vi } from "vitest";
import { createTransfer } from "./transferApi";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

afterEach(() => {
  vi.resetAllMocks();
});

test("envia somente as duas contas, centavos textuais e contexto", async () => {
  vi.mocked(invoke).mockResolvedValue(undefined);
  const sourceAccountId = Array.from({ length: 16 }, (_, index) => index + 1);
  const destinationAccountId = Array.from(
    { length: 16 },
    (_, index) => 255 - index,
  );

  await createTransfer({
    sourceAccountId,
    destinationAccountId,
    amountCents: "9223372036854775807",
    context: "factory",
  });

  expect(invoke).toHaveBeenCalledWith("create_transfer", {
    sourceAccountId,
    destinationAccountId,
    amountCents: "9223372036854775807",
    context: "factory",
  });
  expect(invoke).toHaveBeenCalledTimes(1);
});
