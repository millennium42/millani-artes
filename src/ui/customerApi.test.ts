import { invoke } from "@tauri-apps/api/core";
import { afterEach, expect, test, vi } from "vitest";
import { createCustomer } from "./customerApi";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
}));

afterEach(() => {
  vi.resetAllMocks();
});

test("envia somente nome e telefone ao comando local", async () => {
  vi.mocked(invoke).mockResolvedValue(undefined);

  await createCustomer({
    name: "  Cliente Árvore 🪴  ",
    phone: "(11) 91234-5678",
  });

  expect(invoke).toHaveBeenCalledWith("create_customer", {
    name: "  Cliente Árvore 🪴  ",
    phone: "(11) 91234-5678",
  });
});

test("propaga o erro estático para tratamento acessível", async () => {
  vi.mocked(invoke).mockRejectedValue("CUSTOMER_PHONE_INVALID");

  await expect(createCustomer({ name: "Cliente", phone: null })).rejects.toBe(
    "CUSTOMER_PHONE_INVALID",
  );
});
