import { invoke } from "@tauri-apps/api/core";
import type { CreateEntryInput } from "./entryApi";

export type CreateTransferInput = Pick<
  CreateEntryInput,
  "amountCents" | "context"
> & {
  sourceAccountId: number[];
  destinationAccountId: number[];
};

export function createTransfer(input: CreateTransferInput): Promise<void> {
  return invoke("create_transfer", {
    sourceAccountId: input.sourceAccountId,
    destinationAccountId: input.destinationAccountId,
    amountCents: input.amountCents,
    context: input.context,
  });
}
