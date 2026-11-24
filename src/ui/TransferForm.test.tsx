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
import TransferForm from "./TransferForm";
import * as entryApi from "./entryApi";
import * as transferApi from "./transferApi";
import type { EntryAccount } from "./entryApi";

vi.mock("./entryApi", () => ({
  listAccounts: vi.fn(),
}));

vi.mock("./transferApi", () => ({
  createTransfer: vi.fn(),
}));

const sourceId = Array.from({ length: 16 }, (_, index) => index + 1);
const destinationId = Array.from({ length: 16 }, (_, index) => index + 33);
const source: EntryAccount = {
  id: sourceId,
  name: "Conta de origem sintética",
};
const destination: EntryAccount = {
  id: destinationId,
  name: "Conta de destino sintética",
};

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

test("mostra carregamento e a lista vazia orienta o cadastro de contas", async () => {
  let resolveAccounts!: (value: EntryAccount[]) => void;
  vi.mocked(entryApi.listAccounts).mockReturnValue(
    new Promise((resolve) => {
      resolveAccounts = resolve;
    }),
  );
  render(<TransferForm />);

  expect(screen.getByRole("status").textContent).toContain("Carregando contas");
  resolveAccounts([]);
  expect(
    await screen.findByText(
      "Cadastre contas para registrar uma transferência.",
    ),
  ).toBeTruthy();
  expect(
    (
      screen.getByRole("button", {
        name: "Registrar transferência",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
});

test("falha ao carregar contas mostra erro genérico e permite tentar novamente", async () => {
  const user = userEvent.setup();
  vi.mocked(entryApi.listAccounts)
    .mockRejectedValueOnce("SQL secreto")
    .mockResolvedValueOnce([source, destination]);
  render(<TransferForm />);

  expect((await screen.findByRole("alert")).textContent).toContain(
    "Não foi possível carregar as contas. Tente novamente.",
  );
  expect(screen.queryByText("SQL secreto")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Tentar novamente" }));
  expect(
    await screen.findByRole("combobox", { name: "Conta de origem" }),
  ).toBeTruthy();
  expect(entryApi.listAccounts).toHaveBeenCalledTimes(2);
});

test("retry mantém o foco durante a carga e o devolve ao resultado", async () => {
  const user = userEvent.setup();
  let rejectRetry!: (reason?: unknown) => void;
  let resolveRetry!: (value: EntryAccount[]) => void;
  vi.mocked(entryApi.listAccounts)
    .mockRejectedValueOnce("SQL secreto")
    .mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        rejectRetry = reject;
      }),
    )
    .mockReturnValueOnce(
      new Promise((resolve) => {
        resolveRetry = resolve;
      }),
    );
  render(<TransferForm />);

  await screen.findByRole("alert");
  await user.click(screen.getByRole("button", { name: "Tentar novamente" }));
  expect(document.activeElement).toBe(screen.getByRole("status"));

  rejectRetry("SQL secreto");
  await waitFor(() => {
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Tentar novamente" }),
    );
  });

  await user.click(screen.getByRole("button", { name: "Tentar novamente" }));
  expect(document.activeElement).toBe(screen.getByRole("status"));
  resolveRetry([source, destination]);
  const sourceSelect = await screen.findByRole("combobox", {
    name: "Conta de origem",
  });
  await waitFor(() => expect(document.activeElement).toBe(sourceSelect));
});

test("retry sem contas deixa o foco na orientação de cadastro", async () => {
  const user = userEvent.setup();
  vi.mocked(entryApi.listAccounts)
    .mockRejectedValueOnce("SQL secreto")
    .mockResolvedValueOnce([]);
  render(<TransferForm />);

  await screen.findByRole("alert");
  await user.click(screen.getByRole("button", { name: "Tentar novamente" }));
  expect(document.activeElement).toBe(screen.getByRole("status"));

  const emptyStatus = await screen.findByText(
    "Cadastre contas para registrar uma transferência.",
  );
  await waitFor(() => expect(document.activeElement).toBe(emptyStatus));
});

test("retry não rouba o foco se a pessoa navegar antes do retorno", async () => {
  const user = userEvent.setup();
  let resolveRetry!: (value: EntryAccount[]) => void;
  vi.mocked(entryApi.listAccounts)
    .mockRejectedValueOnce("SQL secreto")
    .mockReturnValueOnce(
      new Promise((resolve) => {
        resolveRetry = resolve;
      }),
    );
  render(
    <>
      <button type="button">Outra ação</button>
      <TransferForm />
    </>,
  );

  await screen.findByRole("alert");
  await user.click(screen.getByRole("button", { name: "Tentar novamente" }));
  expect(document.activeElement).toBe(screen.getByRole("status"));
  await user.tab({ shift: true });
  const otherAction = screen.getByRole("button", { name: "Outra ação" });
  expect(document.activeElement).toBe(otherAction);

  resolveRetry([source, destination]);
  await screen.findByRole("combobox", { name: "Conta de origem" });
  await waitFor(() => expect(document.activeElement).toBe(otherAction));
});

test("erro de atualização após lista vazia mantém retry acessível", async () => {
  const user = userEvent.setup();
  vi.mocked(entryApi.listAccounts)
    .mockResolvedValueOnce([])
    .mockRejectedValueOnce("SQL secreto")
    .mockResolvedValueOnce([source, destination]);
  const view = render(<TransferForm accountRefreshKey={0} />);

  expect(
    await screen.findByText(
      "Cadastre contas para registrar uma transferência.",
    ),
  ).toBeTruthy();
  view.rerender(<TransferForm accountRefreshKey={1} />);
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Não foi possível atualizar as contas. Tente novamente.",
  );
  await user.click(screen.getByRole("button", { name: "Tentar novamente" }));
  expect(
    await screen.findByRole("combobox", { name: "Conta de origem" }),
  ).toBeTruthy();
  expect(screen.queryByText("SQL secreto")).toBeNull();
});

test("erro de atualização com contas carregadas mantém formulário e retry", async () => {
  const user = userEvent.setup();
  vi.mocked(entryApi.listAccounts)
    .mockResolvedValueOnce([source, destination])
    .mockRejectedValueOnce("SQL secreto")
    .mockResolvedValueOnce([source, destination]);
  const view = render(<TransferForm accountRefreshKey={0} />);
  expect(
    await screen.findByRole("combobox", { name: "Conta de origem" }),
  ).toBeTruthy();

  view.rerender(<TransferForm accountRefreshKey={1} />);
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Não foi possível atualizar as contas. Tente novamente.",
  );
  expect(
    screen.getByRole("combobox", { name: "Conta de destino" }),
  ).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Tentar novamente" }));
  expect(
    await screen.findByRole("combobox", { name: "Conta de origem" }),
  ).toBeTruthy();
  expect(screen.queryByText("SQL secreto")).toBeNull();
});

test("labels e teclado seguem origem, destino, valor, contexto e envio", async () => {
  const user = userEvent.setup();
  vi.mocked(entryApi.listAccounts).mockResolvedValue([source, destination]);
  render(<TransferForm />);

  const sourceSelect = (await screen.findByRole("combobox", {
    name: "Conta de origem",
  })) as HTMLSelectElement;
  const destinationSelect = screen.getByRole("combobox", {
    name: "Conta de destino",
  });
  const amount = screen.getByRole("textbox", { name: "Valor (R$)" });
  const context = screen.getByRole("combobox", { name: "Contexto" });
  const submit = screen.getByRole("button", {
    name: "Registrar transferência",
  });

  sourceSelect.focus();
  expect(document.activeElement).toBe(sourceSelect);
  await user.tab();
  expect(document.activeElement).toBe(destinationSelect);
  await user.tab();
  expect(document.activeElement).toBe(amount);
  await user.tab();
  expect(document.activeElement).toBe(context);
  await user.tab();
  expect(document.activeElement).toBe(submit);
});

test("ignora submissões sem seleções exigidas mesmo se o evento for disparado diretamente", async () => {
  const user = userEvent.setup();
  vi.mocked(entryApi.listAccounts).mockResolvedValue([source, destination]);
  render(<TransferForm />);
  const sourceSelect = await screen.findByRole("combobox", {
    name: "Conta de origem",
  });
  const destinationSelect = screen.getByRole("combobox", {
    name: "Conta de destino",
  });
  const form = sourceSelect.closest("form");
  expect(form).not.toBeNull();

  fireEvent.submit(form as HTMLFormElement);
  await user.selectOptions(sourceSelect, sourceId.join(","));
  fireEvent.submit(form as HTMLFormElement);
  await user.selectOptions(destinationSelect, destinationId.join(","));
  fireEvent.submit(form as HTMLFormElement);
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Contexto" }),
    "home",
  );
  fireEvent.submit(form as HTMLFormElement);

  expect(transferApi.createTransfer).not.toHaveBeenCalled();
  expect((await screen.findByRole("alert")).textContent).toContain(
    "Use vírgula decimal",
  );
});

test("formato inválido foca o valor e não chama o backend", async () => {
  const user = userEvent.setup();
  vi.mocked(entryApi.listAccounts).mockResolvedValue([source, destination]);
  render(<TransferForm />);
  await user.selectOptions(
    await screen.findByRole("combobox", { name: "Conta de origem" }),
    sourceId.join(","),
  );
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Conta de destino" }),
    destinationId.join(","),
  );
  const amount = screen.getByRole("textbox", { name: "Valor (R$)" });
  await user.type(amount, "1.234");
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Contexto" }),
    "home",
  );
  await user.click(
    screen.getByRole("button", { name: "Registrar transferência" }),
  );

  expect((await screen.findByRole("alert")).textContent).toContain(
    "Use vírgula decimal",
  );
  expect(document.activeElement).toBe(amount);
  expect(transferApi.createTransfer).not.toHaveBeenCalled();
});

test("valor zero chega à regra autoritativa e erro opaco preserva os campos", async () => {
  const user = userEvent.setup();
  vi.mocked(entryApi.listAccounts).mockResolvedValue([source, destination]);
  vi.mocked(transferApi.createTransfer).mockRejectedValueOnce(
    "TRANSFER_INVALID",
  );
  render(<TransferForm />);
  const sourceSelect = await screen.findByRole("combobox", {
    name: "Conta de origem",
  });
  await user.selectOptions(sourceSelect, sourceId.join(","));
  const destinationSelect = screen.getByRole("combobox", {
    name: "Conta de destino",
  });
  await user.selectOptions(destinationSelect, destinationId.join(","));
  const amount = screen.getByRole("textbox", {
    name: "Valor (R$)",
  }) as HTMLInputElement;
  await user.type(amount, "0");
  const context = screen.getByRole("combobox", {
    name: "Contexto",
  }) as HTMLSelectElement;
  await user.selectOptions(context, "home");
  await user.click(
    screen.getByRole("button", { name: "Registrar transferência" }),
  );

  expect(transferApi.createTransfer).toHaveBeenCalledWith({
    sourceAccountId: sourceId,
    destinationAccountId: destinationId,
    amountCents: "0",
    context: "home",
  });
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain(
    "Não foi possível registrar a transferência. Tente novamente.",
  );
  expect(alert.textContent).not.toContain("TRANSFER_INVALID");
  expect(amount.value).toBe("0");
  expect((sourceSelect as HTMLSelectElement).value).toBe(sourceId.join(","));
  expect((destinationSelect as HTMLSelectElement).value).toBe(
    destinationId.join(","),
  );
  expect(context.value).toBe("home");
  await waitFor(() => expect(document.activeElement).toBe(alert));
});

test("falha genérica preserva a entrada e sucesso só limpa após retorno", async () => {
  const user = userEvent.setup();
  let resolveTransfer!: () => void;
  vi.mocked(entryApi.listAccounts).mockResolvedValue([source, destination]);
  vi.mocked(transferApi.createTransfer).mockReturnValue(
    new Promise((resolve) => {
      resolveTransfer = resolve;
    }),
  );
  render(<TransferForm />);
  const sourceSelect = (await screen.findByRole("combobox", {
    name: "Conta de origem",
  })) as HTMLSelectElement;
  await user.selectOptions(sourceSelect, sourceId.join(","));
  const destinationSelect = screen.getByRole("combobox", {
    name: "Conta de destino",
  }) as HTMLSelectElement;
  await user.selectOptions(destinationSelect, destinationId.join(","));
  const amount = screen.getByRole("textbox", {
    name: "Valor (R$)",
  }) as HTMLInputElement;
  await user.type(amount, "12,34");
  const context = screen.getByRole("combobox", {
    name: "Contexto",
  }) as HTMLSelectElement;
  await user.selectOptions(context, "factory");
  const submit = screen.getByRole("button", {
    name: "Registrar transferência",
  });
  await user.click(submit);

  expect(submit.matches(":disabled")).toBe(true);
  expect(transferApi.createTransfer).toHaveBeenCalledWith({
    sourceAccountId: sourceId,
    destinationAccountId: destinationId,
    amountCents: "1234",
    context: "factory",
  });
  expect(screen.getByRole("status").textContent).toContain(
    "Registrando transferência",
  );
  resolveTransfer();
  expect(await screen.findByText("Transferência registrada.")).toBeTruthy();
  expect(sourceSelect.value).toBe("");
  expect(destinationSelect.value).toBe("");
  expect(amount.value).toBe("");
  expect(context.value).toBe("");
  await waitFor(() => expect(document.activeElement).toBe(sourceSelect));
});

test("não repete envio enquanto a transferência anterior está pendente", async () => {
  const user = userEvent.setup();
  let resolveTransfer!: () => void;
  vi.mocked(entryApi.listAccounts).mockResolvedValue([source, destination]);
  vi.mocked(transferApi.createTransfer).mockReturnValue(
    new Promise((resolve) => {
      resolveTransfer = resolve;
    }),
  );
  render(<TransferForm />);
  const sourceSelect = await screen.findByRole("combobox", {
    name: "Conta de origem",
  });
  await user.selectOptions(sourceSelect, sourceId.join(","));
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Conta de destino" }),
    destinationId.join(","),
  );
  await user.type(screen.getByRole("textbox", { name: "Valor (R$)" }), "2,50");
  await user.selectOptions(
    screen.getByRole("combobox", { name: "Contexto" }),
    "home",
  );
  const form = sourceSelect.closest("form");
  expect(form).not.toBeNull();

  await user.click(
    screen.getByRole("button", { name: "Registrar transferência" }),
  );
  fireEvent.submit(form as HTMLFormElement);
  expect(transferApi.createTransfer).toHaveBeenCalledTimes(1);
  resolveTransfer();
  expect(await screen.findByText("Transferência registrada.")).toBeTruthy();
});

test("erro de envio conserva os campos e não revela diagnóstico interno", async () => {
  const user = userEvent.setup();
  vi.mocked(entryApi.listAccounts).mockResolvedValue([source, destination]);
  vi.mocked(transferApi.createTransfer).mockRejectedValueOnce("SQL secreto");
  render(<TransferForm />);
  const sourceSelect = (await screen.findByRole("combobox", {
    name: "Conta de origem",
  })) as HTMLSelectElement;
  await user.selectOptions(sourceSelect, sourceId.join(","));
  const destinationSelect = screen.getByRole("combobox", {
    name: "Conta de destino",
  }) as HTMLSelectElement;
  await user.selectOptions(destinationSelect, destinationId.join(","));
  const amount = screen.getByRole("textbox", {
    name: "Valor (R$)",
  }) as HTMLInputElement;
  await user.type(amount, "7,50");
  const context = screen.getByRole("combobox", {
    name: "Contexto",
  }) as HTMLSelectElement;
  await user.selectOptions(context, "home");
  await user.click(
    screen.getByRole("button", { name: "Registrar transferência" }),
  );

  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain(
    "Não foi possível registrar a transferência. Tente novamente.",
  );
  expect(alert.textContent).not.toContain("SQL secreto");
  expect(amount.value).toBe("7,50");
  expect(sourceSelect.value).toBe(sourceId.join(","));
  expect(destinationSelect.value).toBe(destinationId.join(","));
  expect(context.value).toBe("home");
  await waitFor(() => expect(document.activeElement).toBe(alert));
});
