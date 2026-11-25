import { useEffect, useRef, useState, type FormEvent } from "react";
import { listAccounts, type EntryAccount } from "./entryApi";
import { parseEntryAmountCents } from "./entryInput";
import {
  cancelPaidSale,
  listReturnableSales,
  previewSaleCancellation,
  recordSaleRefund,
  recordSaleReturn,
  type CancellationPreview,
  type CancellationRefundRoute,
  type CancellationTarget,
  type ReturnableSale,
  type ReturnContext,
} from "./returnsApi";

type ReturnsFormProps = { accountRefreshKey?: number };

function formatCents(cents: string) {
  const amount = BigInt(cents);
  const whole = new Intl.NumberFormat("pt-BR").format(amount / 100n);
  return `R$ ${whole},${(amount % 100n).toString().padStart(2, "0")}`;
}

function saleReference(saleId: number[]) {
  return saleId
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
    .slice(-8);
}

function idKey(id: number[]) {
  return id.join(",");
}

function targetKey(target: CancellationTarget) {
  return `${target.kind}:${idKey(target.id)}`;
}

function targetDescription(sale: ReturnableSale, target: CancellationTarget) {
  if (target.kind === "existing_return_item") {
    return (
      sale.refunds.find(
        (refund) => idKey(refund.returnItemId) === idKey(target.id),
      )?.description ?? "Item devolvido"
    );
  }
  return (
    sale.items.find((item) => idKey(item.saleItemId) === idKey(target.id))
      ?.description ?? "Item da venda"
  );
}

function isPositiveQuantity(value: string, maximum: string) {
  if (!/^[1-9][0-9]*$/.test(value)) return false;
  try {
    return BigInt(value) <= BigInt(maximum);
  } catch {
    return false;
  }
}

type SaleReturnsCardProps = {
  sale: ReturnableSale;
  accounts: EntryAccount[];
  disabled: boolean;
  accountError: boolean;
  onMutation: (
    operation: () => Promise<void>,
    message: string,
  ) => Promise<void>;
  onPreview: (saleId: number[]) => Promise<CancellationPreview | null>;
};

function SaleReturnsCard({
  sale,
  accounts,
  disabled,
  accountError,
  onMutation,
  onPreview,
}: SaleReturnsCardProps) {
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [refundAmounts, setRefundAmounts] = useState<Record<string, string>>(
    {},
  );
  const [refundAccounts, setRefundAccounts] = useState<Record<string, string>>(
    {},
  );
  const [refundContexts, setRefundContexts] = useState<
    Record<string, ReturnContext | "">
  >({});
  const [preview, setPreview] = useState<CancellationPreview | null>(null);
  const [cancelAccount, setCancelAccount] = useState("");
  const [cancelContexts, setCancelContexts] = useState<
    Record<string, ReturnContext | "">
  >({});
  const [localError, setLocalError] = useState("");
  const [previewLoading, setPreviewLoading] = useState(false);
  const reference = saleReference(sale.saleId);

  async function submitReturn(
    event: FormEvent<HTMLFormElement>,
    itemId: number[],
    maximum: string,
    description: string,
  ) {
    event.preventDefault();
    const quantity = quantities[idKey(itemId)] ?? "1";
    if (!isPositiveQuantity(quantity, maximum)) {
      setLocalError(
        `Informe uma quantidade inteira de 1 a ${maximum} para ${description}.`,
      );
      return;
    }
    setLocalError("");
    await onMutation(
      () => recordSaleReturn({ saleItemId: itemId, quantity }),
      `Devolução de ${description} registrada.`,
    );
  }

  async function submitRefund(
    event: FormEvent<HTMLFormElement>,
    returnItemId: number[],
    description: string,
    availableCents: string,
  ) {
    event.preventDefault();
    const key = idKey(returnItemId);
    const amountCents = parseEntryAmountCents(
      refundAmounts[key] ?? formatCents(availableCents).replace("R$ ", ""),
    );
    const accountId = refundAccounts[key]?.split(",").map(Number) ?? [];
    const context = refundContexts[key] ?? "";
    if (
      !amountCents ||
      BigInt(amountCents) <= 0n ||
      BigInt(amountCents) > BigInt(availableCents)
    ) {
      setLocalError(
        `Informe um valor positivo até ${formatCents(availableCents)} para o reembolso de ${description}.`,
      );
      return;
    }
    if (accountId.length !== 16 || !context) {
      setLocalError(
        `Escolha uma conta e um contexto para o reembolso de ${description}.`,
      );
      return;
    }
    setLocalError("");
    await onMutation(
      () => recordSaleRefund({ returnItemId, amountCents, accountId, context }),
      `Reembolso de ${description} registrado.`,
    );
  }

  async function loadCancellationPreview() {
    setPreviewLoading(true);
    setLocalError("");
    const result = await onPreview(sale.saleId);
    setPreview(result);
    setCancelAccount("");
    setCancelContexts({});
    setPreviewLoading(false);
  }

  async function confirmCancellation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!preview) return;
    const routes: CancellationRefundRoute[] = [];
    for (const refund of preview.refunds) {
      const context = cancelContexts[targetKey(refund.target)] ?? "";
      if (!context || !cancelAccount) {
        setLocalError(
          "Escolha uma conta e um contexto para cada reembolso do cancelamento.",
        );
        return;
      }
      routes.push({
        target: refund.target,
        accountId: cancelAccount.split(",").map(Number),
        context,
      });
    }
    setLocalError("");
    const submittedPreview = preview;
    setPreview(null);
    await onMutation(
      () => cancelPaidSale({ preview: submittedPreview, routes }),
      "Cancelamento integral registrado.",
    );
  }

  return (
    <li className="return-sale">
      <div>
        <h3>Venda …{reference}</h3>
        <p>Total: {formatCents(sale.totalCents)}</p>
      </div>

      {sale.items.length > 0 && (
        <ul className="sale-items">
          {sale.items.map((item) => {
            const key = idKey(item.saleItemId);
            return (
              <li key={key}>
                <div>
                  <h4>{item.description}</h4>
                  <p>
                    Disponível para devolução: {item.availableQuantity} de{" "}
                    {item.soldQuantity}
                  </p>
                </div>
                <form
                  className="return-row-action"
                  onSubmit={(event) =>
                    void submitReturn(
                      event,
                      item.saleItemId,
                      item.availableQuantity,
                      item.description,
                    )
                  }
                >
                  <label htmlFor={`return-quantity-${reference}-${key}`}>
                    Quantidade para devolver de {item.description}
                  </label>
                  <input
                    id={`return-quantity-${reference}-${key}`}
                    type="number"
                    inputMode="numeric"
                    min="1"
                    max={item.availableQuantity}
                    step="1"
                    value={quantities[key] ?? "1"}
                    onChange={(event) =>
                      setQuantities((current) => ({
                        ...current,
                        [key]: event.target.value,
                      }))
                    }
                  />
                  <button type="submit" disabled={disabled}>
                    Registrar devolução de {item.description}
                  </button>
                </form>
              </li>
            );
          })}
        </ul>
      )}

      {sale.refunds.length > 0 && (
        <div className="return-refunds">
          <h4>Reembolsos disponíveis</h4>
          {sale.refunds.map((refund) => {
            const key = idKey(refund.returnItemId);
            return (
              <form
                className="return-row-action"
                key={key}
                onSubmit={(event) =>
                  void submitRefund(
                    event,
                    refund.returnItemId,
                    refund.description,
                    refund.availableCents,
                  )
                }
              >
                <p>
                  {refund.description} · {refund.quantity} devolvido(s) ·
                  Disponível para reembolso:{" "}
                  {formatCents(refund.availableCents)}
                </p>
                <label htmlFor={`refund-amount-${reference}-${key}`}>
                  Valor do reembolso de {refund.description} (R$)
                </label>
                <input
                  id={`refund-amount-${reference}-${key}`}
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  value={
                    refundAmounts[key] ??
                    formatCents(refund.availableCents).replace("R$ ", "")
                  }
                  onChange={(event) =>
                    setRefundAmounts((current) => ({
                      ...current,
                      [key]: event.target.value,
                    }))
                  }
                />
                <label htmlFor={`refund-account-${reference}-${key}`}>
                  Conta do reembolso de {refund.description}
                </label>
                <select
                  id={`refund-account-${reference}-${key}`}
                  value={refundAccounts[key] ?? ""}
                  disabled={disabled || accountError || accounts.length === 0}
                  onChange={(event) =>
                    setRefundAccounts((current) => ({
                      ...current,
                      [key]: event.target.value,
                    }))
                  }
                >
                  <option value="">Selecione uma conta</option>
                  {accounts.map((account) => (
                    <option key={idKey(account.id)} value={idKey(account.id)}>
                      {account.name}
                    </option>
                  ))}
                </select>
                <label htmlFor={`refund-context-${reference}-${key}`}>
                  Contexto do reembolso de {refund.description}
                </label>
                <select
                  id={`refund-context-${reference}-${key}`}
                  value={refundContexts[key] ?? ""}
                  disabled={disabled}
                  onChange={(event) =>
                    setRefundContexts((current) => ({
                      ...current,
                      [key]: event.target.value as ReturnContext | "",
                    }))
                  }
                >
                  <option value="">Selecione um contexto</option>
                  <option value="home">Casa</option>
                  <option value="factory">Fábrica</option>
                </select>
                <button
                  type="submit"
                  disabled={disabled || accountError || accounts.length === 0}
                >
                  Registrar reembolso de {refund.description}
                </button>
              </form>
            );
          })}
        </div>
      )}

      <button
        type="button"
        disabled={disabled || previewLoading}
        onClick={() => void loadCancellationPreview()}
      >
        {previewLoading
          ? "Calculando cancelamento…"
          : "Pré-visualizar cancelamento integral"}
      </button>

      {preview && (
        <section
          className="return-cancellation-preview"
          aria-label="Prévia do cancelamento"
        >
          <h4>Prévia do cancelamento integral</h4>
          <p>Devoluções previstas</p>
          {preview.returns.length === 0 ? (
            <p>Nenhuma quantidade restante para devolver.</p>
          ) : (
            <ul>
              {preview.returns.map((item) => (
                <li key={idKey(item.saleItemId)}>
                  {targetDescription(sale, {
                    kind: "cancellation_return_for_sale_item",
                    id: item.saleItemId,
                  })}{" "}
                  · {item.quantity} · {formatCents(item.returnAmountCents)}
                </li>
              ))}
            </ul>
          )}
          <p>Reembolsos previstos</p>
          {preview.refunds.length === 0 ? (
            <p>Nenhuma saída de reembolso será criada.</p>
          ) : (
            <>
              <ul>
                {preview.refunds.map((refund) => (
                  <li key={targetKey(refund.target)}>
                    {targetDescription(sale, refund.target)} ·{" "}
                    {formatCents(refund.amountCents)}
                  </li>
                ))}
              </ul>
              <div className="field">
                <label htmlFor={`cancel-account-${reference}`}>
                  Conta dos reembolsos do cancelamento
                </label>
                <select
                  id={`cancel-account-${reference}`}
                  value={cancelAccount}
                  disabled={disabled || accountError || accounts.length === 0}
                  onChange={(event) => setCancelAccount(event.target.value)}
                >
                  <option value="">Selecione uma conta</option>
                  {accounts.map((account) => (
                    <option key={idKey(account.id)} value={idKey(account.id)}>
                      {account.name}
                    </option>
                  ))}
                </select>
              </div>
              {preview.refunds.map((refund) => {
                const key = targetKey(refund.target);
                const description = targetDescription(sale, refund.target);
                return (
                  <div className="field" key={key}>
                    <label htmlFor={`cancel-context-${reference}-${key}`}>
                      Contexto do reembolso de {description}
                    </label>
                    <select
                      id={`cancel-context-${reference}-${key}`}
                      value={cancelContexts[key] ?? ""}
                      disabled={disabled}
                      onChange={(event) =>
                        setCancelContexts((current) => ({
                          ...current,
                          [key]: event.target.value as ReturnContext | "",
                        }))
                      }
                    >
                      <option value="">Selecione um contexto</option>
                      <option value="home">Casa</option>
                      <option value="factory">Fábrica</option>
                    </select>
                  </div>
                );
              })}
            </>
          )}
          <form onSubmit={(event) => void confirmCancellation(event)}>
            <button
              type="submit"
              disabled={
                disabled ||
                (preview.refunds.length > 0 &&
                  (accountError || accounts.length === 0))
              }
            >
              Confirmar cancelamento integral
            </button>
          </form>
        </section>
      )}
      {localError && (
        <p className="form-error" role="alert">
          {localError}
        </p>
      )}
    </li>
  );
}

export default function ReturnsForm({
  accountRefreshKey = 0,
}: ReturnsFormProps) {
  const [sales, setSales] = useState<ReturnableSale[]>([]);
  const [accounts, setAccounts] = useState<EntryAccount[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [accountsLoading, setAccountsLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [accountError, setAccountError] = useState(false);
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [needsConfirmation, setNeedsConfirmation] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [accountReloadKey, setAccountReloadKey] = useState(0);
  const hasReturnableSales = sales.length > 0;
  const isSubmittingRef = useRef(false);
  const needsConfirmationRef = useRef(false);
  const activeLoadKeyRef = useRef("");
  const activeAccountLoadKeyRef = useRef("");

  useEffect(() => {
    const loadKey = String(reloadKey);
    activeLoadKeyRef.current = loadKey;
    let active = true;
    setIsLoading(true);
    setLoadError("");
    void listReturnableSales()
      .then((result) => {
        if (active && activeLoadKeyRef.current === loadKey) setSales(result);
      })
      .catch(() => {
        if (active && activeLoadKeyRef.current === loadKey)
          setLoadError("Não foi possível carregar as devoluções.");
      })
      .finally(() => {
        if (active && activeLoadKeyRef.current === loadKey) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reloadKey]);

  useEffect(() => {
    const loadKey = `${accountRefreshKey}:${accountReloadKey}`;
    activeAccountLoadKeyRef.current = loadKey;
    if (!hasReturnableSales) {
      setAccounts([]);
      setAccountsLoading(false);
      setAccountError(false);
      return;
    }
    let active = true;
    setAccountsLoading(true);
    setAccountError(false);
    void listAccounts()
      .then((result) => {
        if (active && activeAccountLoadKeyRef.current === loadKey)
          setAccounts(result);
      })
      .catch(() => {
        if (active && activeAccountLoadKeyRef.current === loadKey)
          setAccountError(true);
      })
      .finally(() => {
        if (active && activeAccountLoadKeyRef.current === loadKey)
          setAccountsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [accountRefreshKey, accountReloadKey, hasReturnableSales]);

  async function mutate(
    operation: () => Promise<void>,
    successMessage: string,
  ) {
    if (isSubmittingRef.current || needsConfirmationRef.current || loadError)
      return;
    isSubmittingRef.current = true;
    setIsSubmitting(true);
    setFormError("");
    setNotice("");
    try {
      await operation();
      setNotice(successMessage);
      setReloadKey((key) => key + 1);
    } catch {
      needsConfirmationRef.current = true;
      setNeedsConfirmation(true);
      setFormError(
        "O resultado não foi confirmado. Atualizei a lista; confira o estado antes de tentar novamente.",
      );
      setReloadKey((key) => key + 1);
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  }

  async function previewCancellation(saleId: number[]) {
    try {
      return await previewSaleCancellation(saleId);
    } catch {
      setFormError(
        "Não foi possível preparar o cancelamento. Confirme se a venda está finalizada e quitada.",
      );
      return null;
    }
  }

  function acknowledgeUpdatedList() {
    needsConfirmationRef.current = false;
    setNeedsConfirmation(false);
    setFormError("");
  }

  const writesDisabled =
    isSubmitting || isLoading || Boolean(loadError) || needsConfirmation;

  return (
    <section className="setup-section">
      <h2>Devoluções e reembolsos</h2>
      <p className="intro">
        Registre quantidades devolvidas e confirme separadamente cada saída de
        reembolso.
      </p>
      <button
        type="button"
        onClick={() => setReloadKey((key) => key + 1)}
        disabled={isSubmitting}
      >
        Atualizar devoluções
      </button>
      <button
        type="button"
        onClick={() => setAccountReloadKey((key) => key + 1)}
        disabled={isSubmitting || accountsLoading}
      >
        Atualizar contas
      </button>
      {accountError && (
        <p className="form-error" role="alert">
          Não foi possível carregar as contas; reembolsos ficam desabilitados.
        </p>
      )}
      {isLoading ? (
        <p className="form-status" role="status" aria-live="polite">
          Carregando vendas elegíveis…
        </p>
      ) : loadError ? (
        <p className="form-error" role="alert">
          {loadError}
        </p>
      ) : sales.length === 0 ? (
        <p className="form-status">
          Nenhuma venda com quantidade ou reembolso pendente.
        </p>
      ) : (
        <ul className="return-sale-list">
          {sales.map((sale) => (
            <SaleReturnsCard
              key={idKey(sale.saleId)}
              sale={sale}
              accounts={accounts}
              accountError={accountError || accountsLoading}
              disabled={writesDisabled}
              onMutation={mutate}
              onPreview={previewCancellation}
            />
          ))}
        </ul>
      )}
      {formError && (
        <p className="form-error" role="alert">
          {formError}
        </p>
      )}
      {needsConfirmation && !isLoading && !loadError && (
        <button type="button" onClick={acknowledgeUpdatedList}>
          Conferi a lista atualizada; permitir nova tentativa
        </button>
      )}
      {notice && (
        <p className="form-status success" role="status" aria-live="polite">
          {notice}
        </p>
      )}
      {isSubmitting && (
        <p className="form-status" role="status" aria-live="polite">
          Salvando devolução ou reembolso…
        </p>
      )}
    </section>
  );
}
