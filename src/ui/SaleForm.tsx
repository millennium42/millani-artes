import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { listAccounts, type EntryAccount } from "./entryApi";
import {
  addFreeSaleItem,
  addProductSaleItem,
  finalizeSale,
  listSalesCatalog,
  removeSaleItem,
  type SaleCustomerOption,
  type SaleItemSnapshot,
  type SaleProductOption,
  type SalePaymentInput,
} from "./saleApi";
import {
  formatSaleCentsInput,
  parseSaleAmountCents,
  parseSalePercentageBasisPoints,
  parseSaleQuantity,
} from "./saleInput";

type SaleFormProps = {
  isActive?: boolean;
  onSubmittingChange?: (isSubmitting: boolean) => void;
};

type PaymentDraft = {
  id: number;
  accountId: string;
  amount: string;
  context: "home" | "factory" | "";
};

type WriteResult<T> = { ok: true; value: T } | { ok: false };

function formatMoney(cents: string | bigint): string {
  const amount = typeof cents === "bigint" ? cents : BigInt(cents);
  return `R$ ${amount / 100n},${(amount % 100n).toString().padStart(2, "0")}`;
}

function errorMessage(error: unknown): string {
  if (error === "SALE_ITEM_INVALID")
    return "Confira descrição, quantidade, preço e desconto do item.";
  if (error === "SALE_PRODUCT_NOT_FOUND")
    return "O produto não está mais disponível. Atualize o catálogo.";
  if (error === "SALE_NOT_OPEN")
    return "Esta venda não está mais aberta. Feche e reabra o aplicativo para começar outra venda.";
  if (error === "SALE_PAYMENT_EXCEEDS_TOTAL")
    return "O valor recebido não pode superar o total da venda.";
  if (error === "SALE_PENDING_TERMS_REQUIRED")
    return "Informe o cliente e o vencimento do saldo pendente.";
  return "Não foi possível salvar a venda. Tente novamente.";
}

export default function SaleForm({
  isActive = true,
  onSubmittingChange,
}: SaleFormProps) {
  const [products, setProducts] = useState<SaleProductOption[]>([]);
  const [customers, setCustomers] = useState<SaleCustomerOption[]>([]);
  const [accounts, setAccounts] = useState<EntryAccount[]>([]);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [saleId, setSaleId] = useState<number[] | null>(null);
  const [items, setItems] = useState<SaleItemSnapshot[]>([]);
  const [itemSource, setItemSource] = useState("");
  const [description, setDescription] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [unitPrice, setUnitPrice] = useState("");
  const [discountKind, setDiscountKind] = useState<"amount" | "percentage">(
    "amount",
  );
  const [discountValue, setDiscountValue] = useState("0,00");
  const [paymentRows, setPaymentRows] = useState<PaymentDraft[]>([]);
  const [customerId, setCustomerId] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const [itemError, setItemError] = useState("");
  const [formError, setFormError] = useState("");
  const [pendingTermsError, setPendingTermsError] = useState(false);
  const [notice, setNotice] = useState("");
  const isBusyRef = useRef(false);
  const nextPaymentId = useRef(0);
  const focusNewPaymentAccountRef = useRef(false);
  const focusPaymentAccount = useCallback(
    (element: HTMLSelectElement | null) => {
      if (!element || !focusNewPaymentAccountRef.current) return;
      element.focus();
      focusNewPaymentAccountRef.current = false;
    },
    [],
  );
  const catalogRequestId = useRef(0);
  const alertRef = useRef<HTMLParagraphElement>(null);
  const itemErrorRef = useRef<HTMLParagraphElement>(null);

  const loadCatalog = useCallback(async () => {
    const requestId = ++catalogRequestId.current;
    setIsLoading(true);
    setLoadError(false);
    try {
      const [catalog, listedAccounts] = await Promise.all([
        listSalesCatalog(),
        listAccounts(),
      ]);
      if (requestId !== catalogRequestId.current) return;
      setProducts(catalog.products);
      setCustomers(catalog.customers);
      setAccounts(listedAccounts);
      setHasLoaded(true);
    } catch {
      if (requestId === catalogRequestId.current) setLoadError(true);
    } finally {
      if (requestId === catalogRequestId.current) setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (isActive) void loadCatalog();
  }, [isActive, loadCatalog]);

  useEffect(() => {
    if (formError !== "") alertRef.current?.focus();
  }, [formError]);

  useEffect(() => {
    if (itemError !== "") itemErrorRef.current?.focus();
  }, [itemError]);

  const totalCents = items.reduce(
    (total, item) => total + BigInt(item.totalCents),
    0n,
  );
  const parsedPayments = paymentRows.map((row) =>
    parseSaleAmountCents(row.amount),
  );
  const paymentTotal = parsedPayments.every((amount) => amount !== null)
    ? parsedPayments.reduce(
        (total, amount) => total + BigInt(amount ?? "0"),
        0n,
      )
    : null;
  const receivedPreview = paymentTotal ?? 0n;
  const pendingPreview =
    totalCents > receivedPreview ? totalCents - receivedPreview : 0n;

  function clearMessages() {
    setItemError("");
    setFormError("");
    setPendingTermsError(false);
    setNotice("");
  }

  async function write<T>(
    operation: () => Promise<T>,
  ): Promise<WriteResult<T>> {
    isBusyRef.current = true;
    setIsBusy(true);
    onSubmittingChange?.(true);
    try {
      return { ok: true, value: await operation() };
    } catch (error) {
      setFormError(errorMessage(error));
      setPendingTermsError(error === "SALE_PENDING_TERMS_REQUIRED");
      return { ok: false };
    } finally {
      isBusyRef.current = false;
      setIsBusy(false);
      onSubmittingChange?.(false);
    }
  }

  async function addItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isBusyRef.current) return;
    clearMessages();

    const quantityValue = parseSaleQuantity(quantity);
    const unitPriceCents = parseSaleAmountCents(unitPrice);
    const parsedDiscount =
      discountKind === "amount"
        ? parseSaleAmountCents(discountValue)
        : parseSalePercentageBasisPoints(discountValue);
    if (!quantityValue || unitPriceCents === null || parsedDiscount === null) {
      setItemError(
        "Use quantidade inteira positiva e valores não negativos com até duas casas.",
      );
      return;
    }
    if (itemSource === "free" && description.trim() === "") {
      setItemError("Descreva o item livre.");
      return;
    }
    const product = products.find(
      (candidate) => candidate.id.join(",") === itemSource,
    );
    if (itemSource !== "free" && !product) {
      setItemError("Selecione um produto ativo ou escolha item livre.");
      return;
    }

    const input = {
      saleId,
      quantity: quantityValue,
      unitPriceCents,
      discountKind,
      discountValue: parsedDiscount,
    };
    const result = await write(() =>
      itemSource === "free"
        ? addFreeSaleItem({ ...input, description })
        : addProductSaleItem({ ...input, productId: product?.id ?? [] }),
    );
    if (!result.ok) return;
    setSaleId(result.value.saleId);
    setItems((current) => [...current, result.value.item]);
    setDescription("");
    setQuantity("1");
    setUnitPrice("");
    setDiscountKind("amount");
    setDiscountValue("0,00");
    setNotice("Item adicionado ao carrinho.");
  }

  async function removeItem(item: SaleItemSnapshot) {
    if (!saleId || isBusyRef.current) return;
    clearMessages();
    const result = await write(async () => {
      await removeSaleItem({ saleId, itemId: item.id });
      return true;
    });
    if (!result.ok) return;
    setItems((current) =>
      current.filter((candidate) => candidate.id !== item.id),
    );
    setNotice("Item removido do carrinho.");
  }

  function addPayment() {
    clearMessages();
    focusNewPaymentAccountRef.current = true;
    setPaymentRows((current) => [
      ...current,
      { id: nextPaymentId.current++, accountId: "", amount: "", context: "" },
    ]);
  }

  async function finishSale(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!saleId || items.length === 0 || isBusyRef.current) return;
    clearMessages();

    const payments: SalePaymentInput[] = [];
    for (const row of paymentRows) {
      const amountCents = parseSaleAmountCents(row.amount);
      const account = accounts.find(
        (candidate) => candidate.id.join(",") === row.accountId,
      );
      if (
        !account ||
        amountCents === null ||
        BigInt(amountCents) <= 0n ||
        row.context === ""
      ) {
        setFormError(
          "Complete conta, valor positivo e contexto em cada pagamento ou remova a linha.",
        );
        return;
      }
      payments.push({
        accountId: account.id,
        amountCents,
        context: row.context,
      });
    }

    const paidCents = payments.reduce(
      (total, payment) => total + BigInt(payment.amountCents),
      0n,
    );
    if (paidCents > 9_223_372_036_854_775_807n) {
      setFormError("A soma dos pagamentos excede o limite aceito.");
      return;
    }
    if (paidCents > totalCents) {
      setFormError("O valor recebido não pode superar o total da venda.");
      return;
    }

    const pendingCents = totalCents - paidCents;
    let pending: { customerId: number[]; dueDate: string } | null = null;
    if (pendingCents > 0n) {
      const customer = customers.find(
        (candidate) => candidate.id.join(",") === customerId,
      );
      if (!customer || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
        setPendingTermsError(true);
        setFormError(
          "Informe um cliente e uma data de vencimento para o saldo pendente.",
        );
        return;
      }
      pending = { customerId: customer.id, dueDate };
    }

    const result = await write(() =>
      finalizeSale({ saleId, payments, pending }),
    );
    if (!result.ok) return;
    setSaleId(null);
    setItems([]);
    setPaymentRows([]);
    setCustomerId("");
    setDueDate("");
    setNotice("Venda registrada.");
  }

  if (isLoading && !hasLoaded) {
    return (
      <section className="setup-section" aria-labelledby="sale-heading">
        <h2 id="sale-heading">Itens da venda</h2>
        <p className="form-status" role="status" aria-live="polite">
          Carregando produtos, clientes e contas…
        </p>
      </section>
    );
  }

  if (loadError && !hasLoaded) {
    return (
      <section className="setup-section" aria-labelledby="sale-heading">
        <h2 id="sale-heading">Itens da venda</h2>
        <p className="form-error" role="alert">
          Não foi possível carregar produtos, clientes e contas. Tente
          novamente.
        </p>
        <button type="button" onClick={() => void loadCatalog()}>
          Tentar carregar novamente
        </button>
      </section>
    );
  }

  return (
    <section className="setup-section sale-form" aria-labelledby="sale-heading">
      {formError && (
        <p
          ref={alertRef}
          id="sale-form-error"
          className="form-error"
          role="alert"
          tabIndex={-1}
        >
          {formError}
        </p>
      )}
      <div className="sale-columns">
        <div className="sale-column">
          <section className="sale-card" aria-labelledby="sale-heading">
            <h2 id="sale-heading">Itens da venda</h2>
            {isLoading && (
              <p className="form-status" role="status" aria-live="polite">
                Atualizando catálogo…
              </p>
            )}
            {loadError && (
              <p className="form-error" role="alert">
                Não foi possível atualizar o catálogo. Os dados carregados
                continuam disponíveis.
              </p>
            )}
            {products.length === 0 && (
              <p className="field-help">
                Nenhum produto ativo. Cadastre em Cadastros → Produtos ou use
                item livre.
              </p>
            )}
            {items.length === 0 ? (
              <p className="form-status">
                Adicione um produto ou item livre para iniciar a venda.
              </p>
            ) : (
              <ul className="sale-item-list">
                {items.map((item) => {
                  const label =
                    item.description ||
                    (item.productId ? "Produto sem descrição" : "Item livre");
                  return (
                    <li className="sale-item" key={item.id.join(",")}>
                      <div className="sale-item-details">
                        <strong>{label}</strong>
                        <span>
                          {item.quantity} × {formatMoney(item.unitPriceCents)}
                          {BigInt(item.discountCents) > 0n &&
                            ` · desconto ${formatMoney(item.discountCents)}`}
                        </span>
                      </div>
                      <strong>{formatMoney(item.totalCents)}</strong>
                      <button
                        type="button"
                        className="sale-remove-button"
                        aria-label={`Remover item ${label}`}
                        disabled={isBusy}
                        onClick={() => void removeItem(item)}
                      >
                        Remover
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            <p
              className="sale-total"
              role="status"
              aria-label="Total da venda"
              aria-live="polite"
            >
              Total da venda: {formatMoney(totalCents)}
            </p>
          </section>

          <section className="sale-card" aria-labelledby="sale-add-heading">
            <h2 id="sale-add-heading">Adicionar item</h2>
            <form onSubmit={addItem}>
              <fieldset disabled={isBusy}>
                <div className="field">
                  <label htmlFor="sale-product">Produto</label>
                  <select
                    id="sale-product"
                    required
                    value={itemSource}
                    onChange={(event) => {
                      const value = event.target.value;
                      setItemSource(value);
                      const selected = products.find(
                        (candidate) => candidate.id.join(",") === value,
                      );
                      if (selected)
                        setUnitPrice(
                          formatSaleCentsInput(selected.suggestedPriceCents),
                        );
                      clearMessages();
                    }}
                  >
                    <option value="" disabled>
                      Selecione um produto ou item livre
                    </option>
                    {products.map((product) => (
                      <option
                        key={product.id.join(",")}
                        value={product.id.join(",")}
                      >
                        {product.name} —{" "}
                        {formatMoney(product.suggestedPriceCents)}
                      </option>
                    ))}
                    <option value="free">Item livre</option>
                  </select>
                </div>
                {itemSource === "free" && (
                  <div className="field">
                    <label htmlFor="sale-description">Descrição do item</label>
                    <input
                      id="sale-description"
                      type="text"
                      autoComplete="off"
                      required
                      value={description}
                      onChange={(event) => {
                        setDescription(event.target.value);
                        clearMessages();
                      }}
                    />
                  </div>
                )}
                <div className="sale-fields">
                  <div className="field">
                    <label htmlFor="sale-quantity">Quantidade</label>
                    <input
                      id="sale-quantity"
                      type="text"
                      inputMode="numeric"
                      autoComplete="off"
                      value={quantity}
                      onChange={(event) => {
                        setQuantity(event.target.value);
                        clearMessages();
                      }}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="sale-unit-price">Preço unitário (R$)</label>
                    <input
                      id="sale-unit-price"
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      value={unitPrice}
                      onChange={(event) => {
                        setUnitPrice(event.target.value);
                        clearMessages();
                      }}
                    />
                  </div>
                </div>
                <div className="sale-fields">
                  <div className="field">
                    <label htmlFor="sale-discount-kind">Tipo de desconto</label>
                    <select
                      id="sale-discount-kind"
                      value={discountKind}
                      onChange={(event) => {
                        setDiscountKind(
                          event.target.value as "amount" | "percentage",
                        );
                        setDiscountValue("0,00");
                        clearMessages();
                      }}
                    >
                      <option value="amount">Valor (R$)</option>
                      <option value="percentage">Percentual</option>
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="sale-discount">Desconto</label>
                    <input
                      id="sale-discount"
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      aria-describedby="sale-discount-help"
                      value={discountValue}
                      onChange={(event) => {
                        setDiscountValue(event.target.value);
                        clearMessages();
                      }}
                    />
                    <p className="field-help" id="sale-discount-help">
                      {discountKind === "amount"
                        ? "Informe o valor em reais. O domínio valida o limite do desconto."
                        : "De 0 a 100%, com até duas casas decimais."}
                    </p>
                  </div>
                </div>
                {itemError && (
                  <p
                    ref={itemErrorRef}
                    className="form-error"
                    role="alert"
                    tabIndex={-1}
                  >
                    {itemError}
                  </p>
                )}
                <button type="submit">Adicionar ao carrinho</button>
              </fieldset>
            </form>
          </section>
        </div>

        <div className="sale-column">
          <section className="sale-card" aria-labelledby="sale-payment-heading">
            <h2 id="sale-payment-heading">Recebimentos</h2>
            <p className="intro">
              Adicione cada valor recebido no início. O restante pode ficar
              pendente.
            </p>
            {paymentRows.length === 0 && (
              <p className="form-status">Nenhum pagamento inicial informado.</p>
            )}
            {paymentRows.map((payment, index) => (
              <fieldset
                className="sale-payment"
                key={payment.id}
                disabled={isBusy}
              >
                <legend>Pagamento {index + 1}</legend>
                <div className="field">
                  <label htmlFor={`sale-payment-account-${index}`}>
                    Conta do pagamento
                  </label>
                  <select
                    id={`sale-payment-account-${index}`}
                    ref={
                      index === paymentRows.length - 1
                        ? focusPaymentAccount
                        : undefined
                    }
                    value={payment.accountId}
                    onChange={(event) => {
                      setPaymentRows((rows) =>
                        rows.map((row, rowIndex) =>
                          rowIndex === index
                            ? { ...row, accountId: event.target.value }
                            : row,
                        ),
                      );
                      clearMessages();
                    }}
                  >
                    <option value="">Selecione uma conta</option>
                    {accounts.map((account) => (
                      <option
                        key={account.id.join(",")}
                        value={account.id.join(",")}
                      >
                        {account.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sale-fields">
                  <div className="field">
                    <label htmlFor={`sale-payment-amount-${index}`}>
                      Valor do pagamento (R$)
                    </label>
                    <input
                      id={`sale-payment-amount-${index}`}
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      value={payment.amount}
                      onChange={(event) => {
                        setPaymentRows((rows) =>
                          rows.map((row, rowIndex) =>
                            rowIndex === index
                              ? { ...row, amount: event.target.value }
                              : row,
                          ),
                        );
                        clearMessages();
                      }}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor={`sale-payment-context-${index}`}>
                      Contexto do pagamento
                    </label>
                    <select
                      id={`sale-payment-context-${index}`}
                      value={payment.context}
                      onChange={(event) => {
                        setPaymentRows((rows) =>
                          rows.map((row, rowIndex) =>
                            rowIndex === index
                              ? {
                                  ...row,
                                  context: event.target
                                    .value as PaymentDraft["context"],
                                }
                              : row,
                          ),
                        );
                        clearMessages();
                      }}
                    >
                      <option value="">Selecione um contexto</option>
                      <option value="home">Casa</option>
                      <option value="factory">Fábrica</option>
                    </select>
                  </div>
                </div>
                <button
                  type="button"
                  className="sale-remove-button"
                  disabled={isBusy}
                  aria-label={`Remover pagamento ${index + 1}`}
                  onClick={() => {
                    setPaymentRows((rows) =>
                      rows.filter((_, rowIndex) => rowIndex !== index),
                    );
                    clearMessages();
                  }}
                >
                  Remover pagamento
                </button>
              </fieldset>
            ))}
            <button
              type="button"
              className="sale-secondary-button"
              disabled={isBusy}
              onClick={addPayment}
            >
              Adicionar pagamento
            </button>
            <div className="sale-totals" aria-live="polite">
              <p>Recebido no início: {formatMoney(receivedPreview)}</p>
              <p>Saldo pendente: {formatMoney(pendingPreview)}</p>
            </div>
          </section>

          {pendingPreview > 0n && (
            <section
              className="sale-card"
              aria-labelledby="sale-pending-heading"
            >
              <h2 id="sale-pending-heading">Saldo pendente</h2>
              <p className="intro">
                Para concluir com saldo pendente, selecione o cliente e a data
                de vencimento.
              </p>
              {customers.length === 0 && (
                <p className="field-help">
                  Cadastre um cliente em Cadastros → Clientes.
                </p>
              )}
              <div className="field">
                <label htmlFor="sale-customer">Cliente</label>
                <select
                  id="sale-customer"
                  value={customerId}
                  aria-invalid={pendingTermsError}
                  aria-describedby={
                    pendingTermsError ? "sale-form-error" : undefined
                  }
                  onChange={(event) => {
                    setCustomerId(event.target.value);
                    clearMessages();
                  }}
                >
                  <option value="">Selecione um cliente</option>
                  {customers.map((customer) => (
                    <option
                      key={customer.id.join(",")}
                      value={customer.id.join(",")}
                    >
                      {customer.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="sale-due-date">Vencimento</label>
                <input
                  id="sale-due-date"
                  type="date"
                  value={dueDate}
                  aria-invalid={pendingTermsError}
                  aria-describedby={
                    pendingTermsError
                      ? "sale-form-error sale-due-date-help"
                      : "sale-due-date-help"
                  }
                  onChange={(event) => {
                    setDueDate(event.target.value);
                    clearMessages();
                  }}
                />
                <p className="field-help" id="sale-due-date-help">
                  Considera 23:59:59 no horário de Brasília (UTC−3).
                </p>
              </div>
            </section>
          )}

          <section
            className="sale-card sale-finish"
            aria-labelledby="sale-finish-heading"
          >
            <h2 id="sale-finish-heading">Concluir venda</h2>
            <p>O total definitivo é confirmado pelo domínio ao salvar.</p>
            <form onSubmit={finishSale}>
              <fieldset disabled={isBusy || items.length === 0}>
                {notice && (
                  <p
                    className="form-status success"
                    role="status"
                    aria-live="polite"
                  >
                    {notice}
                  </p>
                )}
                <button type="submit">Concluir venda</button>
              </fieldset>
            </form>
            {isBusy && (
              <p className="form-status" role="status" aria-live="polite">
                Salvando venda…
              </p>
            )}
          </section>
        </div>
      </div>
    </section>
  );
}
