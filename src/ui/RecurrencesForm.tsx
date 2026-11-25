import { useEffect, useRef, useState, type FormEvent } from "react";
import { listAccounts, type EntryAccount } from "./entryApi";
import { parseEntryAmountCents } from "./entryInput";
import {
  createFixedRecurrence,
  createVariableRecurrence,
  generateFixedObligation,
  generateVariableObligation,
  listRecurrencePeriod,
  markObligationOverdue,
  payRecurrence,
  supplyObligationAmount,
  type RecurrenceContext,
  type RecurrenceKind,
  type RecurrencePeriodItem,
  type RecurrenceState,
} from "./recurrenceApi";

const MONTHS = [
  "Janeiro",
  "Fevereiro",
  "Março",
  "Abril",
  "Maio",
  "Junho",
  "Julho",
  "Agosto",
  "Setembro",
  "Outubro",
  "Novembro",
  "Dezembro",
];

const STATE_LABELS: Record<RecurrenceState, string> = {
  awaiting_value: "Aguardando valor",
  payable: "A pagar",
  paid: "Paga",
  overdue: "Vencida",
};

type RecurrencesFormProps = { accountRefreshKey?: number };

function currentBrtPeriod() {
  const date = new Date(Date.now() - 10_800_000);
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1 };
}

function validPeriod(year: string, month: string) {
  const yearNumber = Number(year);
  const monthNumber = Number(month);
  return Number.isInteger(yearNumber) &&
    yearNumber >= 1 &&
    yearNumber <= 9999 &&
    Number.isInteger(monthNumber) &&
    monthNumber >= 1 &&
    monthNumber <= 12
    ? { year: yearNumber, month: monthNumber }
    : null;
}

function formatCents(cents: string) {
  const value = BigInt(cents);
  const whole = new Intl.NumberFormat("pt-BR").format(value / 100n);
  const fraction = (value % 100n).toString().padStart(2, "0");
  return `R$ ${whole},${fraction}`;
}

function formatDueDate(dueAtMs: string) {
  const value = BigInt(dueAtMs);
  if (
    value < BigInt(Number.MIN_SAFE_INTEGER) ||
    value > BigInt(Number.MAX_SAFE_INTEGER)
  ) {
    return "data inválida";
  }
  const date = new Date(Number(value) - 10_800_000);
  if (Number.isNaN(date.getTime())) return "data inválida";
  const [year, month, day] = date.toISOString().slice(0, 10).split("-");
  return `${day}/${month}/${year}`;
}

function dueHasPassed(dueAtMs: string) {
  return BigInt(dueAtMs) < BigInt(Date.now());
}

export default function RecurrencesForm({
  accountRefreshKey = 0,
}: RecurrencesFormProps) {
  const initialPeriod = currentBrtPeriod();
  const [periodYear, setPeriodYear] = useState(String(initialPeriod.year));
  const [periodMonth, setPeriodMonth] = useState(String(initialPeriod.month));
  const [kind, setKind] = useState<RecurrenceKind>("fixed");
  const [name, setName] = useState("");
  const [amount, setAmount] = useState("");
  const [context, setContext] = useState<RecurrenceContext | "">("");
  const [dueDay, setDueDay] = useState("1");
  const [accounts, setAccounts] = useState<EntryAccount[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState("");
  const [rows, setRows] = useState<RecurrencePeriodItem[]>([]);
  const [variableAmounts, setVariableAmounts] = useState<
    Record<string, string>
  >({});
  const [isLoading, setIsLoading] = useState(true);
  const [accountsLoading, setAccountsLoading] = useState(true);
  const [accountError, setAccountError] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [needsConfirmation, setNeedsConfirmation] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [accountReloadKey, setAccountReloadKey] = useState(0);
  const isSubmittingRef = useRef(false);
  const currentAccountLoadKeyRef = useRef("");
  const currentPeriodLoadKeyRef = useRef("");

  useEffect(() => {
    const loadKey = `${accountRefreshKey}:${accountReloadKey}`;
    currentAccountLoadKeyRef.current = loadKey;
    let active = true;
    setAccountsLoading(true);
    setAccountError(false);
    void listAccounts()
      .then((result) => {
        if (active && currentAccountLoadKeyRef.current === loadKey) {
          setAccounts(result);
        }
      })
      .catch(() => {
        if (active && currentAccountLoadKeyRef.current === loadKey) {
          setAccountError(true);
        }
      })
      .finally(() => {
        if (active && currentAccountLoadKeyRef.current === loadKey) {
          setAccountsLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [accountRefreshKey, accountReloadKey]);

  useEffect(() => {
    const loadKey = `${periodYear}:${periodMonth}:${reloadKey}`;
    currentPeriodLoadKeyRef.current = loadKey;
    let active = true;
    const period = validPeriod(periodYear, periodMonth);
    if (!period) {
      setRows([]);
      setLoadError("Informe uma competência válida.");
      setIsLoading(false);
      return () => {
        active = false;
      };
    }
    setIsLoading(true);
    setLoadError("");
    void listRecurrencePeriod(period.year, period.month)
      .then((result) => {
        if (active && currentPeriodLoadKeyRef.current === loadKey) {
          setRows(result);
        }
      })
      .catch(() => {
        if (active && currentPeriodLoadKeyRef.current === loadKey) {
          setLoadError("Não foi possível carregar a competência.");
        }
      })
      .finally(() => {
        if (active && currentPeriodLoadKeyRef.current === loadKey) {
          setIsLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [periodYear, periodMonth, reloadKey]);

  async function refreshAfterWrite() {
    setReloadKey((value) => value + 1);
  }

  async function runWrite(action: () => Promise<void>, success: string) {
    if (isSubmittingRef.current || needsConfirmation) return;
    setFormError("");
    setNotice("");
    isSubmittingRef.current = true;
    setIsSubmitting(true);
    try {
      await action();
      setNotice(success);
      await refreshAfterWrite();
    } catch {
      setNeedsConfirmation(true);
      setFormError(
        "O resultado não foi confirmado. Confira a competência antes de tentar novamente.",
      );
      await refreshAfterWrite();
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  }

  function selectedPeriodOrError() {
    const period = validPeriod(periodYear, periodMonth);
    if (!period) {
      setFormError("Informe ano entre 1 e 9999 e mês entre 1 e 12.");
      return null;
    }
    return period;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmittingRef.current || needsConfirmation || context === "") return;
    setFormError("");
    const period = selectedPeriodOrError();
    const parsedDay = Number(dueDay);
    if (
      name.trim() === "" ||
      !Number.isInteger(parsedDay) ||
      parsedDay < 1 ||
      parsedDay > 31
    ) {
      setFormError("Informe nome e dia de vencimento entre 1 e 31.");
      return;
    }
    if (kind === "fixed") {
      const amountCents = parseEntryAmountCents(amount);
      if (amountCents === null || BigInt(amountCents) <= 0n) {
        setFormError("Informe um valor mensal positivo em reais.");
        return;
      }
      if (!period) return;
      await runWrite(
        () =>
          createFixedRecurrence({
            name,
            amountCents,
            context,
            dueDay: parsedDay,
            periodYear: period.year,
            periodMonth: period.month,
          }),
        "Recorrência criada e competência gerada.",
      );
    } else {
      if (!period) return;
      await runWrite(
        () =>
          createVariableRecurrence({
            name,
            context,
            dueDay: parsedDay,
            periodYear: period.year,
            periodMonth: period.month,
          }),
        "Recorrência criada e competência aguardando valor.",
      );
    }
  }

  function generate(row: RecurrencePeriodItem) {
    const period = selectedPeriodOrError();
    if (!period || row.obligation) return;
    return runWrite(
      () =>
        row.kind === "fixed"
          ? generateFixedObligation({
              recurrenceId: row.recurrenceId,
              periodYear: period.year,
              periodMonth: period.month,
            })
          : generateVariableObligation({
              recurrenceId: row.recurrenceId,
              periodYear: period.year,
              periodMonth: period.month,
            }),
      "Competência gerada.",
    );
  }

  function supplyAmount(row: RecurrencePeriodItem) {
    const obligation = row.obligation;
    if (obligation?.state !== "awaiting_value") return;
    const value = variableAmounts[row.recurrenceId.join(",")] ?? "";
    const amountCents = parseEntryAmountCents(value);
    if (amountCents === null || BigInt(amountCents) <= 0n) {
      setFormError("Informe um valor positivo em reais.");
      return;
    }
    return runWrite(
      () =>
        supplyObligationAmount({
          obligationId: obligation.obligationId,
          amountCents,
        }),
      "Valor informado.",
    );
  }

  function markOverdue(row: RecurrencePeriodItem) {
    const obligation = row.obligation;
    if (obligation?.state !== "payable") return;
    if (!dueHasPassed(obligation.dueAtMs)) return;
    return runWrite(
      () => markObligationOverdue({ obligationId: obligation.obligationId }),
      "Obrigação marcada como vencida.",
    );
  }

  function pay(row: RecurrencePeriodItem) {
    const obligation = row.obligation;
    const account = accounts.find(
      (candidate) => candidate.id.join(",") === selectedAccountId,
    );
    if (
      !obligation ||
      (obligation.state !== "payable" && obligation.state !== "overdue") ||
      !account
    ) {
      return;
    }
    return runWrite(
      () =>
        payRecurrence({
          obligationId: obligation.obligationId,
          accountId: account.id,
        }),
      "Obrigação paga.",
    );
  }

  const writesDisabled =
    isSubmitting || isLoading || needsConfirmation || loadError !== "";

  return (
    <section
      className="setup-section recurrence-section"
      aria-labelledby="recurrence-heading"
    >
      <h2 id="recurrence-heading">Recorrências</h2>
      <p className="intro">
        Organize obrigações mensais e registre pagamentos.
      </p>

      <div className="recurrence-period">
        <div className="field">
          <label htmlFor="recurrence-year">Ano da competência</label>
          <input
            id="recurrence-year"
            type="number"
            min="1"
            max="9999"
            value={periodYear}
            onChange={(event) => setPeriodYear(event.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="recurrence-month">Mês da competência</label>
          <select
            id="recurrence-month"
            value={periodMonth}
            onChange={(event) => setPeriodMonth(event.target.value)}
          >
            {MONTHS.map((month, index) => (
              <option key={month} value={index + 1}>
                {month}
              </option>
            ))}
          </select>
        </div>
      </div>

      <form onSubmit={submit}>
        <fieldset disabled={writesDisabled} className="recurrence-fields">
          <div className="field">
            <label htmlFor="recurrence-name">Nome da recorrência</label>
            <input
              id="recurrence-name"
              type="text"
              autoComplete="off"
              required
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="recurrence-kind">Tipo de recorrência</label>
            <select
              id="recurrence-kind"
              value={kind}
              onChange={(event) =>
                setKind(event.target.value as RecurrenceKind)
              }
            >
              <option value="fixed">Fixa</option>
              <option value="variable">Variável</option>
            </select>
          </div>
          {kind === "fixed" && (
            <div className="field">
              <label htmlFor="recurrence-amount">Valor mensal (R$)</label>
              <input
                id="recurrence-amount"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                required
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
              />
            </div>
          )}
          <div className="field">
            <label htmlFor="recurrence-context">Contexto</label>
            <select
              id="recurrence-context"
              required
              value={context}
              onChange={(event) =>
                setContext(event.target.value as RecurrenceContext | "")
              }
            >
              <option value="" disabled>
                Selecione um contexto
              </option>
              <option value="home">Casa</option>
              <option value="factory">Fábrica</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="recurrence-due-day">Dia de vencimento</label>
            <input
              id="recurrence-due-day"
              type="number"
              min="1"
              max="31"
              required
              value={dueDay}
              onChange={(event) => setDueDay(event.target.value)}
            />
          </div>
          <button type="submit">Criar recorrência</button>
        </fieldset>
      </form>

      {accountError ? (
        <div>
          <p className="form-error" role="alert">
            Não foi possível carregar as contas.
          </p>
          <button
            type="button"
            onClick={() => setAccountReloadKey((value) => value + 1)}
          >
            Atualizar contas
          </button>
        </div>
      ) : accountsLoading ? (
        <p className="form-status" role="status" aria-live="polite">
          Carregando contas…
        </p>
      ) : accounts.length === 0 ? (
        <p className="field-help">Cadastre uma conta para pagar obrigações.</p>
      ) : (
        <div className="field recurrence-account">
          <label htmlFor="recurrence-account">Conta para pagamento</label>
          <select
            id="recurrence-account"
            value={selectedAccountId}
            onChange={(event) => setSelectedAccountId(event.target.value)}
          >
            <option value="">Selecione uma conta</option>
            {accounts.map((account) => (
              <option key={account.id.join(",")} value={account.id.join(",")}>
                {account.name}
              </option>
            ))}
          </select>
        </div>
      )}

      {isLoading ? (
        <p className="form-status" role="status" aria-live="polite">
          Carregando competência…
        </p>
      ) : loadError ? (
        <div>
          <p className="form-error" role="alert" tabIndex={-1}>
            {loadError}
          </p>
          <button
            type="button"
            onClick={() => setReloadKey((value) => value + 1)}
          >
            Atualizar competência
          </button>
          <button
            type="button"
            onClick={() => setAccountReloadKey((value) => value + 1)}
          >
            Atualizar contas
          </button>
        </div>
      ) : rows.length === 0 ? (
        <p className="form-status">Nenhuma recorrência cadastrada.</p>
      ) : (
        <ul className="recurrence-list">
          {rows.map((row) => {
            const obligation = row.obligation;
            const rowKey = row.recurrenceId.join(",");
            return (
              <li key={rowKey}>
                <div>
                  <h3>{row.name}</h3>
                  <p>
                    {row.kind === "fixed" ? "Fixa" : "Variável"} · dia{" "}
                    {row.dueDay} · {row.context === "home" ? "Casa" : "Fábrica"}
                  </p>
                  {obligation ? (
                    <p>
                      Vencimento: {formatDueDate(obligation.dueAtMs)} ·{" "}
                      {STATE_LABELS[obligation.state]}
                      {obligation.amountCents
                        ? ` · ${formatCents(obligation.amountCents)}`
                        : ""}
                    </p>
                  ) : (
                    <p>Sem obrigação nesta competência.</p>
                  )}
                </div>
                {!obligation ? (
                  <button
                    type="button"
                    disabled={writesDisabled}
                    onClick={() => void generate(row)}
                  >
                    Gerar competência para {row.name}
                  </button>
                ) : obligation.state === "awaiting_value" ? (
                  <div className="recurrence-row-action">
                    <label htmlFor={`recurrence-value-${rowKey}`}>
                      Valor de {row.name} (R$)
                    </label>
                    <input
                      id={`recurrence-value-${rowKey}`}
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      value={variableAmounts[rowKey] ?? ""}
                      onChange={(event) =>
                        setVariableAmounts((current) => ({
                          ...current,
                          [rowKey]: event.target.value,
                        }))
                      }
                    />
                    <button
                      type="button"
                      disabled={writesDisabled}
                      onClick={() => void supplyAmount(row)}
                    >
                      Informar valor de {row.name}
                    </button>
                  </div>
                ) : obligation.state === "payable" ||
                  obligation.state === "overdue" ? (
                  <div className="recurrence-row-action">
                    {obligation.state === "payable" &&
                      dueHasPassed(obligation.dueAtMs) && (
                        <button
                          type="button"
                          disabled={writesDisabled}
                          onClick={() => void markOverdue(row)}
                        >
                          Marcar vencida {row.name}
                        </button>
                      )}
                    <button
                      type="button"
                      disabled={
                        writesDisabled ||
                        selectedAccountId === "" ||
                        accountsLoading ||
                        accountError
                      }
                      onClick={() => void pay(row)}
                    >
                      Pagar {row.name}
                    </button>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {formError && (
        <p className="form-error" role="alert">
          {formError}
        </p>
      )}
      {needsConfirmation && !isLoading && !loadError && (
        <button type="button" onClick={() => setNeedsConfirmation(false)}>
          Conferi a competência atualizada; permitir nova tentativa
        </button>
      )}
      {notice && (
        <p className="form-status success" role="status" aria-live="polite">
          {notice}
        </p>
      )}
      {isSubmitting && (
        <p className="form-status" role="status" aria-live="polite">
          Salvando recorrência…
        </p>
      )}
    </section>
  );
}
