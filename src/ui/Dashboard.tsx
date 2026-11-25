import { useCallback, useEffect, useRef, useState } from "react";
import { readDashboardSnapshot, type DashboardSnapshot } from "./dashboardApi";

function formatCents(cents: string) {
  const amount = BigInt(cents);
  const negative = amount < 0n;
  const absolute = negative ? -amount : amount;
  const whole = new Intl.NumberFormat("pt-BR").format(absolute / 100n);
  const fraction = (absolute % 100n).toString().padStart(2, "0");
  return `${negative ? "-" : ""}R$ ${whole},${fraction}`;
}

function Metric({ label, cents }: { label: string; cents: string }) {
  return (
    <div className="dashboard-card">
      <dt>{label}</dt>
      <dd>{formatCents(cents)}</dd>
    </div>
  );
}

export default function Dashboard() {
  const [snapshot, setSnapshot] = useState<DashboardSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const loadingRef = useRef(false);
  // shortcut: rows are stateless; add domain IDs if row-local actions or state are introduced.
  const accountOccurrences = new Map<string, number>();

  const reload = useCallback(async () => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    setError(false);
    try {
      setSnapshot(await readDashboardSnapshot());
    } catch {
      setError(true);
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  return (
    <section
      className="dashboard"
      aria-labelledby="dashboard-title"
      aria-busy={loading}
    >
      <div className="dashboard-header">
        <div>
          <h2 id="dashboard-title">Resumo financeiro</h2>
          <p className="intro">Projeções atuais do caixa e das obrigações.</p>
        </div>
        <button type="button" onClick={() => void reload()} disabled={loading}>
          {loading
            ? "Carregando…"
            : error
              ? "Tentar novamente"
              : "Atualizar resumo"}
        </button>
      </div>

      {loading && snapshot === null && (
        <p className="form-status" role="status" aria-live="polite">
          Carregando resumo financeiro…
        </p>
      )}
      {error && (
        <p className="form-error" role="alert">
          Não foi possível carregar o resumo financeiro.
        </p>
      )}

      {snapshot && (
        <>
          <dl className="dashboard-grid">
            <Metric label="Saldo total" cents={snapshot.totalBalanceCents} />
            <Metric label="Entradas de hoje" cents={snapshot.todayEntryCents} />
            <Metric label="Saídas de hoje" cents={snapshot.todayExitCents} />
            <Metric
              label="Vendas brutas do mês"
              cents={snapshot.monthSalesCents}
            />
            <Metric label="A receber" cents={snapshot.receivableDueCents} />
            <Metric label="A pagar" cents={snapshot.payableDueCents} />
            <Metric
              label="Resultado da Fábrica"
              cents={snapshot.factoryResultCents}
            />
            <Metric label="Gastos da Casa" cents={snapshot.homeExpensesCents} />
          </dl>
          <section
            className="dashboard-accounts"
            aria-labelledby="dashboard-accounts-title"
          >
            <h3 id="dashboard-accounts-title">Saldo por conta</h3>
            {snapshot.accountBalances.length === 0 ? (
              <p>Nenhuma conta cadastrada ainda.</p>
            ) : (
              <ul>
                {snapshot.accountBalances.map((account) => {
                  const occurrence =
                    accountOccurrences.get(account.accountName) ?? 0;
                  accountOccurrences.set(account.accountName, occurrence + 1);
                  return (
                    <li key={`${account.accountName}-${occurrence}`}>
                      <span>{account.accountName}</span>
                      <strong>{formatCents(account.balanceCents)}</strong>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </>
      )}
    </section>
  );
}
