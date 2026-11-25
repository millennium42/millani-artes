// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import CustomerForm from "./CustomerForm";
import * as customerApi from "./customerApi";

vi.mock("./customerApi", () => ({ createCustomer: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

test("labels e ordem de teclado seguem nome, telefone e envio", async () => {
  const user = userEvent.setup();
  render(<CustomerForm />);
  const name = screen.getByRole("textbox", { name: "Nome do cliente" });
  const phone = screen.getByRole("textbox", { name: "Telefone (opcional)" });
  const submit = screen.getByRole("button", { name: "Salvar cliente" });

  expect(phone.getAttribute("aria-describedby")).toContain(
    "customer-phone-help",
  );
  await user.tab();
  expect(document.activeElement).toBe(name);
  await user.tab();
  expect(document.activeElement).toBe(phone);
  await user.tab();
  expect(document.activeElement).toBe(submit);
});

test("salva nome literal e telefone ausente como null", async () => {
  const user = userEvent.setup();
  vi.mocked(customerApi.createCustomer).mockResolvedValue(undefined);
  render(<CustomerForm />);
  await user.type(
    screen.getByRole("textbox", { name: "Nome do cliente" }),
    "  Ana  ",
  );
  await user.click(screen.getByRole("button", { name: "Salvar cliente" }));

  expect(customerApi.createCustomer).toHaveBeenCalledWith({
    name: "  Ana  ",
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

test("nome inválido mantém o texto e devolve foco ao campo", async () => {
  const user = userEvent.setup();
  vi.mocked(customerApi.createCustomer).mockRejectedValueOnce(
    "CUSTOMER_NAME_INVALID",
  );
  render(<CustomerForm />);
  const name = screen.getByRole("textbox", { name: "Nome do cliente" });
  await user.type(name, "   ");
  await user.click(screen.getByRole("button", { name: "Salvar cliente" }));

  expect((await screen.findByRole("alert")).textContent).toContain(
    "Digite um nome para o cliente.",
  );
  expect(document.activeElement).toBe(name);
  expect((name as HTMLInputElement).value).toBe("   ");
});

test("preserva o telefone literal e só limpa os campos após sucesso", async () => {
  const user = userEvent.setup();
  vi.mocked(customerApi.createCustomer).mockResolvedValue(undefined);
  render(<CustomerForm />);
  await user.type(
    screen.getByRole("textbox", { name: "Nome do cliente" }),
    "Ana",
  );
  await user.type(
    screen.getByRole("textbox", { name: "Telefone (opcional)" }),
    "(11) 91234-5678",
  );
  await user.click(screen.getByRole("button", { name: "Salvar cliente" }));

  expect(customerApi.createCustomer).toHaveBeenCalledWith({
    name: "Ana",
    phone: "(11) 91234-5678",
  });
  expect(await screen.findByText("Cliente cadastrado.")).toBeTruthy();
});

test("erro de telefone mantém os valores e foca o campo inválido", async () => {
  const user = userEvent.setup();
  vi.mocked(customerApi.createCustomer).mockRejectedValueOnce(
    "CUSTOMER_PHONE_INVALID",
  );
  render(<CustomerForm />);
  const name = screen.getByRole("textbox", { name: "Nome do cliente" });
  const phone = screen.getByRole("textbox", { name: "Telefone (opcional)" });
  await user.type(name, "Ana");
  await user.type(phone, "11 99999-9999");
  await user.click(screen.getByRole("button", { name: "Salvar cliente" }));

  expect((await screen.findByRole("alert")).textContent).toContain(
    "Use o formato (DD) 9XXXX-XXXX, por exemplo (11) 91234-5678.",
  );
  expect(document.activeElement).toBe(phone);
  expect((name as HTMLInputElement).value).toBe("Ana");
  expect((phone as HTMLInputElement).value).toBe("11 99999-9999");
});

test("erro interno vira mensagem genérica e permite retry sem expor PII", async () => {
  const user = userEvent.setup();
  vi.mocked(customerApi.createCustomer)
    .mockRejectedValueOnce("SQL path=C:\\private\\db.sqlite Ana")
    .mockResolvedValueOnce(undefined);
  render(<CustomerForm />);
  const name = screen.getByRole("textbox", { name: "Nome do cliente" });
  const phone = screen.getByRole("textbox", { name: "Telefone (opcional)" });
  await user.type(name, "Ana");
  await user.type(phone, "(11) 91234-5678");
  await user.click(screen.getByRole("button", { name: "Salvar cliente" }));
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Não foi possível salvar o cliente. Tente novamente.",
  );
  expect(document.activeElement).toBe(screen.getByRole("alert"));
  expect(screen.getByRole("alert").textContent).not.toContain("private");
  expect(screen.getByRole("alert").textContent).not.toContain("Ana");
  expect((name as HTMLInputElement).value).toBe("Ana");
  expect((phone as HTMLInputElement).value).toBe("(11) 91234-5678");

  await user.click(screen.getByRole("button", { name: "Salvar cliente" }));
  expect(await screen.findByText("Cliente cadastrado.")).toBeTruthy();
  expect(customerApi.createCustomer).toHaveBeenCalledTimes(2);
});

test("ignora um segundo envio enquanto o primeiro está pendente", async () => {
  const user = userEvent.setup();
  let finish: (() => void) | undefined;
  vi.mocked(customerApi.createCustomer).mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  render(<CustomerForm />);
  const name = screen.getByRole("textbox", { name: "Nome do cliente" });
  await user.type(name, "Ana");
  const form = name.closest("form");
  if (!form) throw new Error("CUSTOMER_FORM_MISSING");
  fireEvent.submit(form);
  fireEvent.submit(form);

  expect(customerApi.createCustomer).toHaveBeenCalledTimes(1);
  expect((await screen.findByRole("status")).textContent).toContain(
    "Salvando cliente…",
  );
  finish?.();
  expect(await screen.findByText("Cliente cadastrado.")).toBeTruthy();
});
