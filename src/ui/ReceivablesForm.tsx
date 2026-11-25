import { useEffect, useRef, useState, type FormEvent } from "react";
import { listAccounts, type EntryAccount } from "./entryApi";
import { parseEntryAmountCents } from "./entryInput";
import { formatSaleCents } from "./saleInput";
import {
  listOpenReceivables,
  recordReceivableReceipt,
  type OpenReceivable,
} from "./receivableApi";

function receivableKey(receivable: OpenReceivable): string {
  return receivable.receivableId.join(",");
}

function accountKey(account: EntryAccount): string {
  return account.id.join(",");
}

function dueDate(dueAtMs: string): Date | undefined {
  const timestamp = Number(dueAtMs);
  if (!Number.isSafeInteger(timestamp)) return undefined;
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function saleReference(saleId: number[]): string {
  return saleId
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")
    .slice(-8);
}

function isKnownReceiptError(error: unknown): error is string {
  return (
    error === "RECEIPT_INVALID" ||
    error === "RECEIPT_NOT_FOUND" ||
    error === "RECEIPT_EXCEEDS_DUE" ||
    error === "RECEIPT_FAILED"
  );
}

type ReceivablesFormProps = { accountRefreshKey?: number };

export default function ReceivablesForm({
  accountRefreshKey = 0,
}: ReceivablesFormProps) {
  const [receivables, setReceivables] = useState<OpenReceivable[]>([]);
  const [accounts, setAccounts] = useState<EntryAccount[]>([]);
  const [receivableId, setReceivableId] = useState("");
  const [accountId, setAccountId] = useState("");
  const [amount, setAmount] = useState("");
  const [context, setContext] = useState<"" | "home" | "factory">("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [outcomeNeedsReview, setOutcomeNeedsReview] = useState(false);
  const [outcomeReviewReady, setOutcomeReviewReady] = useState(false);
  const submittingRef = useRef(false);
  const outcomeNeedsReviewRef = useRef(false);
  const accountsLoadedRef = useRef(false);
  const loadedAccountRefreshKeyRef = useRef(accountRefreshKey);
  const alertRef = useRef<HTMLParagraphElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setLoadError(false);
      try {
        const loadAccounts =
          reloadKey === 0 ||
          !accountsLoadedRef.current ||
          loadedAccountRefreshKeyRef.current !== accountRefreshKey;
        const [receivableRows, accountRows] = await Promise.all([
          listOpenReceivables(),
          !loadAccounts ? Promise.resolve<EntryAccount[]>([]) : listAccounts(),
        ]);
        if (!active) return;
        setReceivables(receivableRows);
        if (loadAccounts) {
          setAccounts(accountRows);
          accountsLoadedRef.current = true;
          loadedAccountRefreshKeyRef.current = accountRefreshKey;
        }
        if (outcomeNeedsReviewRef.current) setOutcomeReviewReady(true);
        setReceivableId((current) =>
          receivableRows.some((row) => receivableKey(row) === current)
            ? current
            : receivableRows[0]
              ? receivableKey(receivableRows[0])
              : "",
        );
      } catch {
        if (active) setLoadError(true);
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [accountRefreshKey, reloadKey]);

  useEffect(() => {
    if (formError) alertRef.current?.focus();
  }, [formError]);

  const selectedReceivable = receivables.find(
    (row) => receivableKey(row) === receivableId,
  );
  const selectedAccount = accounts.find((row) => accountKey(row) === accountId);

  function clearMessages() {
    setFormError("");
    setNotice("");
  }

  function clearReview() {
    if (!outcomeNeedsReview) clearMessages();
  }

  function acknowledgeOutcomeReview() {
    outcomeNeedsReviewRef.current = false;
    setOutcomeNeedsReview(false);
    setOutcomeReviewReady(false);
    clearMessages();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submittingRef.current || outcomeNeedsReview) return;
    clearMessages();

    const amountCents = parseEntryAmountCents(amount);
    if (
      !selectedReceivable ||
      !selectedAccount ||
      !context ||
      amountCents === null ||
      BigInt(amountCents) <= 0n ||
      BigInt(amountCents) > BigInt(selectedReceivable.remainingDueCents)
    ) {
      setFormError(
        "O valor deve ser positivo e não pode superar o saldo devido.",
      );
      amountRef.current?.focus();
      return;
    }

    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      await recordReceivableReceipt({
        receivableId: selectedReceivable.receivableId,
        accountId: selectedAccount.id,
        amountCents,
        context,
      });
      setAmount("");
      setNotice("Recebimento registrado.");
      outcomeNeedsReviewRef.current = false;
      setOutcomeNeedsReview(false);
      setOutcomeReviewReady(false);
      setReloadKey((key) => key + 1);
    } catch (error) {
      if (error === "RECEIPT_EXCEEDS_DUE" || error === "RECEIPT_NOT_FOUND") {
        setFormError(
          "O saldo mudou. Atualize a lista antes de tentar novamente.",
        );
        setReloadKey((key) => key + 1);
      } else if (isKnownReceiptError(error)) {
        setFormError(
          "Não foi possível registrar o recebimento. Tente novamente.",
        );
      } else {
        outcomeNeedsReviewRef.current = true;
        setOutcomeNeedsReview(true);
        setOutcomeReviewReady(false);
        setFormError(
          "O resultado não foi confirmado. A lista será atualizada; confira o saldo antes de tentar novamente.",
        );
        setReloadKey((key) => key + 1);
      }
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  }

  return (
    <section className="setup-section" aria-labelledby="receivables-heading">
      <h2 id="receivables-heading">Recebimentos</h2>
      <p className="intro">
        Localize uma pendência e registre uma parcela ou a quitação.
      </p>
      {notice && (
        <p className="form-status success" role="status" aria-live="polite">
          {notice}
        </p>
      )}
      {loading && (
        <p className="form-status" role="status" aria-live="polite">
          Carregando recebíveis e contas…
        </p>
      )}
      {loadError && (
        <>
          <p className="form-error" role="alert">
            Não foi possível carregar recebíveis e contas.
          </p>
          <button type="button" onClick={() => setReloadKey((key) => key + 1)}>
            Tentar novamente
          </button>
        </>
      )}
      {outcomeNeedsReview && outcomeReviewReady && !loadError && (
        <button type="button" onClick={acknowledgeOutcomeReview}>
          Conferi o saldo atualizado; permitir nova tentativa
        </button>
      )}
      {!loading && !loadError && receivables.length === 0 && (
        <p className="form-status">Nenhuma pendência aberta.</p>
      )}
      {!loadError && receivables.length > 0 && (
        <form onSubmit={submit}>
          <fieldset className="receivable-list" disabled={isSubmitting}>
            <legend>Pendências abertas</legend>
            {receivables.map((receivable) => {
              const due = dueDate(receivable.dueAtMs);
              return (
                <label
                  className="receivable-option"
                  key={receivableKey(receivable)}
                >
                  <input
                    type="radio"
                    name="receivableId"
                    value={receivableKey(receivable)}
                    checked={receivableId === receivableKey(receivable)}
                    onChange={() => {
                      setReceivableId(receivableKey(receivable));
                      clearReview();
                    }}
                  />
                  <span>
                    <strong>{receivable.customerName}</strong>
                    <br />
                    Venda …{saleReference(receivable.saleId)} · vence{" "}
                    <time dateTime={due?.toISOString()}>
                      {due?.toLocaleString() ?? "data inválida"}
                    </time>
                    <br />
                    Saldo: R$ {formatSaleCents(receivable.remainingDueCents)}
                  </span>
                </label>
              );
            })}
          </fieldset>
          <fieldset disabled={isSubmitting}>
            <div className="field">
              <label htmlFor="receipt-account">Conta de entrada</label>
              <select
                id="receipt-account"
                value={accountId}
                required
                onChange={(event) => {
                  setAccountId(event.target.value);
                  clearReview();
                }}
              >
                <option value="" disabled>
                  Selecione uma conta
                </option>
                {accounts.map((account) => (
                  <option key={accountKey(account)} value={accountKey(account)}>
                    {account.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="receipt-amount">Valor recebido (R$)</label>
              <input
                ref={amountRef}
                id="receipt-amount"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                required
                value={amount}
                aria-invalid={formError !== ""}
                aria-describedby={formError ? "receipt-error" : "receipt-help"}
                onChange={(event) => {
                  setAmount(event.target.value);
                  clearReview();
                }}
              />
              <p className="field-help" id="receipt-help">
                Use vírgula decimal, até duas casas e informe um valor positivo
                menor ou igual ao saldo devido.
              </p>
            </div>
            <div className="field">
              <label htmlFor="receipt-context">Contexto</label>
              <select
                id="receipt-context"
                value={context}
                required
                onChange={(event) => {
                  setContext(event.target.value as "" | "home" | "factory");
                  clearReview();
                }}
              >
                <option value="" disabled>
                  Selecione um contexto
                </option>
                <option value="home">Casa</option>
                <option value="factory">Fábrica</option>
              </select>
            </div>
            {formError && (
              <p
                ref={alertRef}
                className="form-error"
                id="receipt-error"
                role="alert"
                tabIndex={-1}
              >
                {formError}
              </p>
            )}
            <button type="submit" disabled={isSubmitting || outcomeNeedsReview}>
              {isSubmitting ? "Registrando…" : "Registrar recebimento"}
            </button>
          </fieldset>
        </form>
      )}
      {isSubmitting && (
        <p className="form-status" role="status" aria-live="polite">
          Registrando recebimento…
        </p>
      )}
    </section>
  );
}
