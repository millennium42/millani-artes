// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import CustomerForm from "./CustomerForm";
import * as customerApi from "./customerApi";

vi.mock("./customerApi", () => ({
  createCustomer: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

async function fillForm(
  user: ReturnType<typeof userEvent.setup>,
  values: { name?: string; phone?: string } = {},
) {
  await user.type(
    screen.getByRole("textbox", { name: "Nome do cliente" }),
    values.name ?? "Cliente sintético",
  );
  if (values.phone !== undefined) {
    await user.type(
      screen.getByRole("textbox", { name: "Telefone (opcional)" }),
      values.phone,
    );
  }
}

test("expõe rótulos, ajuda e ordem de teclado para o cadastro", async () => {
  const user = userEvent.setup();
  render(<CustomerForm />);

  const name = screen.getByRole("textbox", { name: "Nome do cliente" });
  const phone = screen.getByRole("textbox", { name: "Telefone (opcional)" });
  const submit = screen.getByRole("button", { name: "Salvar cliente" });

  expect(phone.getAttribute("aria-describedby")).toContain(
    "customer-phone-help",
  );
  expect(phone.getAttribute("autocomplete")).toBe("off");
  await user.tab();
  expect(document.activeElement).toBe(name);
  await user.tab();
  expect(document.activeElement).toBe(phone);
  await user.tab();
  expect(document.activeElement).toBe(submit);
});

test("envia telefone ausente como null e preserva texto literal válido", async () => {
  const user = userEvent.setup();
  vi.mocked(customerApi.createCustomer).mockResolvedValue(undefined);
  render(<CustomerForm />);

  await fillForm(user, { name: "  Cliente Árvore 🪴  " });
  await user.click(screen.getByRole("button", { name: "Salvar cliente" }));

  expect(customerApi.createCustomer).toHaveBeenCalledWith({
    name: "  Cliente Árvore 🪴  ",
    phone: null,
  });
  expect(await screen.findByText("Cliente cadastrado.")).toBeTruthy();
  expect(
    (
      screen.getByRole("textbox", {
        name: "Nome do cliente",
      }) as HTMLInputElement
    ).value,
  ).toBe("");
});

test("envia telefone opcional sem reformatá-lo", async () => {
  const user = userEvent.setup();
  vi.mocked(customerApi.createCustomer).mockResolvedValue(undefined);
  render(<CustomerForm />);

  await fillForm(user, { phone: "(11) 91234-5678" });
  await user.click(screen.getByRole("button", { name: "Salvar cliente" }));

  expect(customerApi.createCustomer).toHaveBeenCalledWith({
    name: "Cliente sintético",
    phone: "(11) 91234-5678",
  });
});

test("associa e foca erros estáticos do servidor sem apagar os campos", async () => {
  const user = userEvent.setup();
  vi.mocked(customerApi.createCustomer).mockRejectedValueOnce(
    "CUSTOMER_NAME_INVALID",
  );
  render(<CustomerForm />);
  await fillForm(user, { name: "\u2003\u2003", phone: "(11) 91234-5678" });

  await user.click(screen.getByRole("button", { name: "Salvar cliente" }));

  const name = screen.getByRole("textbox", { name: "Nome do cliente" });
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Digite um nome para o cliente.",
  );
  expect(name.getAttribute("aria-invalid")).toBe("true");
  expect((name as HTMLInputElement).value).toBe("\u2003\u2003");
  await waitFor(() => expect(document.activeElement).toBe(name));

  vi.mocked(customerApi.createCustomer).mockRejectedValueOnce(
    "CUSTOMER_PHONE_INVALID",
  );
  await user.clear(name);
  await user.type(name, "Cliente válido");
  await user.click(screen.getByRole("button", { name: "Salvar cliente" }));

  const phone = screen.getByRole("textbox", { name: "Telefone (opcional)" });
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Informe o telefone no formato (DD) 9XXXX-XXXX ou deixe em branco.",
  );
  expect(phone.getAttribute("aria-invalid")).toBe("true");
  await waitFor(() => expect(document.activeElement).toBe(phone));
});

test("anuncia envio, bloqueia submissão duplicada e sanitiza falha", async () => {
  const user = userEvent.setup();
  let finish: (() => void) | undefined;
  vi.mocked(customerApi.createCustomer).mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  render(<CustomerForm />);
  await fillForm(user);

  const form = screen
    .getByRole("button", { name: "Salvar cliente" })
    .closest("form");
  expect(form).not.toBeNull();
  await user.click(screen.getByRole("button", { name: "Salvar cliente" }));
  expect(screen.getByRole("status").textContent).toContain("Salvando cliente");
  fireEvent.submit(form as HTMLFormElement);
  expect(customerApi.createCustomer).toHaveBeenCalledTimes(1);
  finish?.();
  expect(await screen.findByText("Cliente cadastrado.")).toBeTruthy();

  vi.mocked(customerApi.createCustomer).mockRejectedValueOnce(
    "PRIVATE phone/path/sql",
  );
  await fillForm(user);
  await user.click(screen.getByRole("button", { name: "Salvar cliente" }));
  const error = await screen.findByRole("alert");
  expect(error.textContent).toContain(
    "Não foi possível salvar o cliente. Tente novamente.",
  );
  expect(error.textContent).not.toContain("PRIVATE");
});
