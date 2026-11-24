import { useEffect, useRef, useState, type FormEvent } from "react";
import { listAccounts, type EntryAccount } from "./entryApi";
import { parseEntryAmountCents } from "./entryInput";
import { createTransfer } from "./transferApi";

const AMOUNT_HELP =
  "Use vírgula decimal, no máximo duas casas e sem separador de milhares.";

type TransferFormProps = { accountRefreshKey?: number };
type ContextKey = "home" | "factory" | "";

export default function TransferForm({
  accountRefreshKey = 0,
}: TransferFormProps) {
  const [accounts, setAccounts] = useState<EntryAccount[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [sourceAccountKey, setSourceAccountKey] = useState("");
  const [destinationAccountKey, setDestinationAccountKey] = useState("");
  const [amount, setAmount] = useState("");
  const [context, setContext] = useState<ContextKey>("");
  const [amountError, setAmountError] = useState("");
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [focusTarget, setFocusTarget] = useState<"alert" | "source" | null>(
    null,
  );
  const isSubmittingRef = useRef(false);
  const retryFocusPendingRef = useRef(false);
  const retryStatusFocusPendingRef = useRef(false);
  const retryFocusAllowedRef = useRef(false);
  const currentLoadKeyRef = useRef("");
  const hasLoadedAccountsRef = useRef(false);
  const sourceAccountRef = useRef<HTMLSelectElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const alertRef = useRef<HTMLParagraphElement>(null);
  const loadingStatusRef = useRef<HTMLParagraphElement>(null);
  const emptyStatusRef = useRef<HTMLParagraphElement>(null);
  const retryButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const loadKey = `${accountRefreshKey}:${reloadKey}`;
    currentLoadKeyRef.current = loadKey;
    let active = true;
    setIsLoading(true);
    setLoadError(false);
    void listAccounts()
      .then((result) => {
        if (active && currentLoadKeyRef.current === loadKey) {
          if (retryFocusPendingRef.current)
            retryFocusAllowedRef.current =
              document.activeElement === loadingStatusRef.current;
          setAccounts(result);
          hasLoadedAccountsRef.current = true;
        }
      })
      .catch(() => {
        if (active && currentLoadKeyRef.current === loadKey) {
          if (retryFocusPendingRef.current)
            retryFocusAllowedRef.current =
              document.activeElement === loadingStatusRef.current;
          setLoadError(true);
        }
      })
      .finally(() => {
        if (active && currentLoadKeyRef.current === loadKey)
          setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [accountRefreshKey, reloadKey]);

  useEffect(() => {
    if (isSubmitting || focusTarget === null) return;
    if (focusTarget === "alert") alertRef.current?.focus();
    if (focusTarget === "source") sourceAccountRef.current?.focus();
    setFocusTarget(null);
  }, [focusTarget, isSubmitting]);

  useEffect(() => {
    if (!retryFocusPendingRef.current) return;
    if (isLoading) {
      if (retryStatusFocusPendingRef.current) {
        loadingStatusRef.current?.focus();
        retryStatusFocusPendingRef.current = false;
      }
      return;
    }
    retryFocusPendingRef.current = false;
    if (!retryFocusAllowedRef.current) return;
    retryFocusAllowedRef.current = false;
    if (loadError) retryButtonRef.current?.focus();
    else if (accounts.length > 0) sourceAccountRef.current?.focus();
    else emptyStatusRef.current?.focus();
  }, [accounts.length, isLoading, loadError]);

  function retryAccounts() {
    retryFocusPendingRef.current = true;
    retryStatusFocusPendingRef.current = true;
    retryFocusAllowedRef.current = false;
    setLoadError(false);
    setIsLoading(true);
    setReloadKey((key) => key + 1);
  }

  function clearMessages() {
    setAmountError("");
    setFormError("");
    setNotice("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (
      isSubmittingRef.current ||
      sourceAccountKey === "" ||
      destinationAccountKey === "" ||
      context === ""
    ) {
      return;
    }

    clearMessages();
    const amountCents = parseEntryAmountCents(amount);
    if (amountCents === null) {
      setAmountError(AMOUNT_HELP);
      amountRef.current?.focus();
      return;
    }

    const sourceAccount = accounts.find(
      (account) => account.id.join(",") === sourceAccountKey,
    );
    const destinationAccount = accounts.find(
      (account) => account.id.join(",") === destinationAccountKey,
    );
    if (!sourceAccount || !destinationAccount) return;

    isSubmittingRef.current = true;
    setIsSubmitting(true);
    try {
      await createTransfer({
        sourceAccountId: sourceAccount.id,
        destinationAccountId: destinationAccount.id,
        amountCents,
        context,
      });
      setSourceAccountKey("");
      setDestinationAccountKey("");
      setAmount("");
      setContext("");
      setNotice("Transferência registrada.");
      setFocusTarget("source");
    } catch {
      setFormError(
        "Não foi possível registrar a transferência. Tente novamente.",
      );
      setFocusTarget("alert");
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  }

  if (isLoading && !hasLoadedAccountsRef.current) {
    return (
      <section className="setup-section" aria-labelledby="transfer-heading">
        <h2 id="transfer-heading">Registrar uma transferência</h2>
        <p
          ref={loadingStatusRef}
          className="form-status"
          role="status"
          aria-live="polite"
          tabIndex={-1}
        >
          Carregando contas…
        </p>
      </section>
    );
  }

  if (loadError && !hasLoadedAccountsRef.current) {
    return (
      <section className="setup-section" aria-labelledby="transfer-heading">
        <h2 id="transfer-heading">Registrar uma transferência</h2>
        <p className="form-error" role="alert">
          Não foi possível carregar as contas. Tente novamente.
        </p>
        <button type="button" ref={retryButtonRef} onClick={retryAccounts}>
          Tentar novamente
        </button>
      </section>
    );
  }

  if (accounts.length === 0) {
    return (
      <section className="setup-section" aria-labelledby="transfer-heading">
        <h2 id="transfer-heading">Registrar uma transferência</h2>
        {isLoading && (
          <p
            ref={loadingStatusRef}
            className="form-status"
            role="status"
            aria-live="polite"
            tabIndex={-1}
          >
            Atualizando contas…
          </p>
        )}
        {loadError && (
          <>
            <p className="form-error" role="alert">
              Não foi possível atualizar as contas. Tente novamente.
            </p>
            <button type="button" ref={retryButtonRef} onClick={retryAccounts}>
              Tentar novamente
            </button>
          </>
        )}
        <p
          ref={emptyStatusRef}
          className="form-status"
          role="status"
          tabIndex={-1}
        >
          Cadastre contas para registrar uma transferência.
        </p>
        <button type="button" disabled>
          Registrar transferência
        </button>
      </section>
    );
  }

  return (
    <section className="setup-section" aria-labelledby="transfer-heading">
      <h2 id="transfer-heading">Registrar uma transferência</h2>
      {isLoading && (
        <p
          ref={loadingStatusRef}
          className="form-status"
          role="status"
          aria-live="polite"
          tabIndex={-1}
        >
          Atualizando contas…
        </p>
      )}
      {loadError && (
        <>
          <p className="form-error" role="alert">
            Não foi possível atualizar as contas. Tente novamente.
          </p>
          <button type="button" ref={retryButtonRef} onClick={retryAccounts}>
            Tentar novamente
          </button>
        </>
      )}
      <form onSubmit={submit}>
        <fieldset disabled={isSubmitting}>
          <div className="field">
            <label htmlFor="transfer-source-account">Conta de origem</label>
            <select
              ref={sourceAccountRef}
              id="transfer-source-account"
              name="sourceAccount"
              required
              value={sourceAccountKey}
              onChange={(event) => {
                setSourceAccountKey(event.target.value);
                clearMessages();
              }}
            >
              <option value="" disabled>
                Selecione a conta de origem
              </option>
              {accounts.map((account) => (
                <option key={account.id.join(",")} value={account.id.join(",")}>
                  {account.name}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="transfer-destination-account">
              Conta de destino
            </label>
            <select
              id="transfer-destination-account"
              name="destinationAccount"
              required
              value={destinationAccountKey}
              onChange={(event) => {
                setDestinationAccountKey(event.target.value);
                clearMessages();
              }}
              aria-describedby="transfer-destination-help"
            >
              <option value="" disabled>
                Selecione a conta de destino
              </option>
              {accounts.map((account) => (
                <option key={account.id.join(",")} value={account.id.join(",")}>
                  {account.name}
                </option>
              ))}
            </select>
            <p className="field-help" id="transfer-destination-help">
              Escolha uma conta diferente da origem.
            </p>
          </div>

          <div className="field">
            <label htmlFor="transfer-amount">Valor (R$)</label>
            <input
              ref={amountRef}
              id="transfer-amount"
              name="amount"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              required
              value={amount}
              aria-invalid={amountError !== ""}
              aria-describedby={
                amountError
                  ? "transfer-amount-help transfer-amount-error"
                  : "transfer-amount-help"
              }
              onChange={(event) => {
                setAmount(event.target.value);
                clearMessages();
              }}
            />
            <p className="field-help" id="transfer-amount-help">
              {AMOUNT_HELP}
            </p>
            {amountError && (
              <p
                className="field-error"
                id="transfer-amount-error"
                role="alert"
              >
                {amountError}
              </p>
            )}
          </div>

          <div className="field">
            <label htmlFor="transfer-context">Contexto</label>
            <select
              id="transfer-context"
              name="context"
              required
              value={context}
              onChange={(event) => {
                setContext(event.target.value as ContextKey);
                clearMessages();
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
            <p ref={alertRef} className="form-error" role="alert" tabIndex={-1}>
              {formError}
            </p>
          )}
          <button type="submit">
            {isSubmitting ? "Registrando…" : "Registrar transferência"}
          </button>
        </fieldset>
      </form>
      {isSubmitting && (
        <p className="form-status" role="status" aria-live="polite">
          Registrando transferência…
        </p>
      )}
      {notice && (
        <p className="form-status success" role="status" aria-live="polite">
          {notice}
        </p>
      )}
    </section>
  );
}
