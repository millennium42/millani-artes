import { beforeEach, expect, test, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { createCustomer } from "./customerApi";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

beforeEach(() => vi.resetAllMocks());

test("encaminha nome e telefone opcional ao comando estreito", async () => {
  vi.mocked(invoke).mockResolvedValue(undefined);

  await createCustomer({ name: "  Ana  ", phone: null });

  expect(invoke).toHaveBeenCalledWith("create_customer", {
    name: "  Ana  ",
    phone: null,
  });
});

test("preserva literalmente o telefone informado", async () => {
  vi.mocked(invoke).mockResolvedValue(undefined);

  await createCustomer({ name: "Ana", phone: "(11) 91234-5678" });

  expect(invoke).toHaveBeenCalledWith("create_customer", {
    name: "Ana",
    phone: "(11) 91234-5678",
  });
});
