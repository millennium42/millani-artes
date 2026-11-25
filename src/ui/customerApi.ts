import { invoke } from "@tauri-apps/api/core";

export type CreateCustomerInput = {
  name: string;
  phone: string | null;
};

export function createCustomer(input: CreateCustomerInput): Promise<void> {
  return invoke("create_customer", {
    name: input.name,
    phone: input.phone,
  });
}
