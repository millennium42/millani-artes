import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { parseEntryAmountCents } from "./entryInput";
import {
  addFreeSaleItem,
  addProductSaleItem,
  finalizeSale,
  listSaleAccounts,
  listSaleCatalog,
  readSale,
  removeSaleItem,
  type SaleAccount,
  type SaleCustomer,
  type SaleDraft,
  type SaleProduct,
} from "./saleApi";
import {
  formatSaleCents,
  parseSaleDiscount,
  parseSaleDueAtMs,
  parseSaleQuantity,
  saleLineTotalCents,
  type SaleDiscount,
} from "./saleInput";

const DRAFT_KEY = "millani-artes.sale-draft-id";
const TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || "local";

type PaymentDraft = {
  key: number;
  accountKey: string;
  amount: string;
  context: "home" | "factory" | "";
};

function storedSaleId(): number[] | null {
  try {
    const value = localStorage.getItem(DRAFT_KEY);
    if (!value) return null;
    const id = value.split(",").map(Number);
    if (
      id.length === 16 &&
      id.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)
    ) {
      return id;
    }
    localStorage.removeItem(DRAFT_KEY);
    return null;
  } catch {
    return null;
  }
}

function forgetSaleId() {
  try {
    localStorage.removeItem(DRAFT_KEY);
  } catch {
    // A closed sale remains unusable even if browser storage is unavailable.
  }
}

function errorMessage(error: unknown): string {
  if (error === "SALE_PRODUCT_NOT_FOUND") {
    return "O produto não está mais disponível. Atualize o catálogo e tente novamente.";
  }
  if (error === "SALE_NOT_OPEN") {
    return "Esta venda não está mais aberta. Atualize o carrinho para conferir o estado.";
  }
  return "Não foi possível salvar a venda. Confira os dados e tente novamente.";
}

export default function SaleCart() {
  const [products, setProducts] = useState<SaleProduct[]>([]);
  const [customers, setCustomers] = useState<SaleCustomer[]>([]);
  const [accounts, setAccounts] = useState<SaleAccount[]>([]);
  const [saleId, setSaleId] = useState<number[] | null>(null);
  const [sale, setSale] = useState<SaleDraft | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [itemKind, setItemKind] = useState<"product" | "free">("product");
  const [productKey, setProductKey] = useState("");
  const [description, setDescription] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [unitPrice, setUnitPrice] = useState("");
  const [discountType, setDiscountType] =
    useState<SaleDiscount["type"]>("amount");
  const [discountValue, setDiscountValue] = useState("0");
  const [payments, setPayments] = useState<PaymentDraft[]>([]);
  const [customerKey, setCustomerKey] = useState("");
  const [dueAt, setDueAt] = useState("");
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");
  const [finalized, setFinalized] = useState<{
    totalCents: string;
    paidCents: string;
    pendingCents: string;
  } | null>(null);
  const busyRef = useRef(false);
  const keyRef = useRef(0);
  const alertRef = useRef<HTMLParagraphElement>(null);
  const firstItemRef = useRef<HTMLSelectElement>(null);

  useEffect(() => {
    if (formError) alertRef.current?.focus();
  }, [formError]);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setLoadError(false);
      if (reloadKey > 0) {
        setNotice("");
        setFinalized(null);
      }
      try {
        const [catalog, accountRows] = await Promise.all([
          listSaleCatalog(),
          listSaleAccounts(),
        ]);
        if (!active) return;
        setProducts(catalog.products);
        setCustomers(catalog.customers);
        setAccounts(accountRows);
        const id = storedSaleId();
        setSaleId(id);
        if (id) {
          const current = await readSale(id);
          if (!active) return;
          if (current?.status === "open") {
            setSale(current);
          } else {
            forgetSaleId();
            setSaleId(null);
            setSale(null);
            if (current) setNotice("A venda salva já foi encerrada.");
          }
        } else {
          setSale(null);
        }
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
  }, [reloadKey]);

  const selectedProduct = products.find(
    (product) => product.id.join(",") === productKey,
  );
  const parsedQuantity = parseSaleQuantity(quantity);
  const parsedUnitPrice = parseEntryAmountCents(unitPrice);
  const discount = parseSaleDiscount(discountType, discountValue);
  const previewTotal =
    parsedQuantity && parsedUnitPrice !== null && discount
      ? saleLineTotalCents(parsedQuantity, parsedUnitPrice, discount)
      : null;
  const saleTotal = useMemo(
    () =>
      sale?.items.reduce(
        (total, item) => total + BigInt(item.totalCents),
        0n,
      ) ?? 0n,
    [sale],
  );
  const paymentTotal = useMemo(() => {
    let total = 0n;
    for (const payment of payments) {
      const cents = parseEntryAmountCents(payment.amount);
      if (
        !payment.accountKey ||
        !payment.context ||
        cents === null ||
        BigInt(cents) <= 0n
      ) {
        return null;
      }
      total += BigInt(cents);
    }
    return total;
  }, [payments]);
  const residual = paymentTotal === null ? null : saleTotal - paymentTotal;

  function clearMessages() {
    setFormError("");
    setNotice("");
  }

  async function refreshSale(id: number[]) {
    const current = await readSale(id);
    if (current?.status === "open") {
      setSale(current);
      return current;
    }
    forgetSaleId();
    setSaleId(null);
    setSale(null);
    return null;
  }

  async function addItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busyRef.current) return;
    clearMessages();
    const parsedCount = parseSaleQuantity(quantity);
    const cents = parseEntryAmountCents(unitPrice);
    const parsedDiscount = parseSaleDiscount(discountType, discountValue);
    if (itemKind === "free" && description.trim() === "") {
      setFormError("Informe a descrição do item livre.");
      return;
    }
    if (!parsedCount || cents === null || !parsedDiscount) {
      setFormError(
        "Confira quantidade, preço e desconto. Use valores válidos em reais.",
      );
      return;
    }
    if (saleLineTotalCents(parsedCount, cents, parsedDiscount) === null) {
      setFormError("O desconto não pode superar o valor bruto do item.");
      return;
    }

    busyRef.current = true;
    setBusy(true);
    try {
      const existingId = saleId;
      const input = {
        saleId: existingId,
        quantity: parsedCount,
        unitPriceCents: cents,
        discount: parsedDiscount,
      };
      let createdId: number[];
      if (itemKind === "product") {
        if (!selectedProduct) {
          setFormError("Selecione um produto ativo do catálogo.");
          firstItemRef.current?.focus();
          return;
        }
        createdId = await addProductSaleItem({
          ...input,
          productId: selectedProduct.id,
        });
      } else {
        createdId = await addFreeSaleItem({ ...input, description });
      }
      if (
        createdId.length !== 16 ||
        createdId.some(
          (byte) => !Number.isInteger(byte) || byte < 0 || byte > 255,
        ) ||
        (existingId && createdId.join(",") !== existingId.join(","))
      ) {
        throw new Error("SALE_RESPONSE_INVALID");
      }
      let storageFailed = false;
      if (!existingId) {
        setSaleId(createdId);
        try {
          localStorage.setItem(DRAFT_KEY, createdId.join(","));
        } catch {
          storageFailed = true;
        }
      }
      await refreshSale(createdId);
      setDescription("");
      setProductKey("");
      setQuantity("1");
      setUnitPrice("");
      setDiscountValue("0");
      setNotice(
        storageFailed
          ? "Item salvo. Mantenha esta tela aberta: o rascunho não pôde ser guardado neste dispositivo."
          : "Item adicionado ao carrinho.",
      );
    } catch (error) {
      setFormError(errorMessage(error));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function removeItem(itemId: number[]) {
    if (!saleId || busyRef.current) return;
    clearMessages();
    busyRef.current = true;
    setBusy(true);
    try {
      await removeSaleItem(saleId, itemId);
      await refreshSale(saleId);
      setNotice("Item removido.");
    } catch (error) {
      setFormError(errorMessage(error));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function submitSale(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busyRef.current || !saleId || !sale || sale.items.length === 0) return;
    clearMessages();
    const parsedPayments = payments.map((payment) => {
      const account = accounts.find(
        (row) => row.id.join(",") === payment.accountKey,
      );
      const amountCents = parseEntryAmountCents(payment.amount);
      if (
        !account ||
        amountCents === null ||
        BigInt(amountCents) <= 0n ||
        !payment.context
      ) {
        return null;
      }
      return { accountId: account.id, amountCents, context: payment.context };
    });
    if (parsedPayments.some((payment) => payment === null)) {
      setFormError(
        "Complete conta, valor positivo e contexto em cada pagamento.",
      );
      return;
    }
    const paymentInputs = parsedPayments.filter(
      (payment): payment is NonNullable<typeof payment> => payment !== null,
    );
    const paidCents = paymentInputs.reduce(
      (sum, payment) => sum + BigInt(payment.amountCents),
      0n,
    );
    if (paidCents > saleTotal) {
      setFormError("Os pagamentos não podem superar o total da venda.");
      return;
    }
    const pendingCents = saleTotal - paidCents;
    let pending: { customerId: number[]; dueAtMs: string } | null = null;
    if (pendingCents > 0n) {
      const customer = customers.find(
        (row) => row.id.join(",") === customerKey,
      );
      const dueAtMs = parseSaleDueAtMs(dueAt);
      if (!customer || !dueAtMs) {
        setFormError(
          "Para o saldo pendente, informe cliente e data/hora de vencimento.",
        );
        return;
      }
      pending = { customerId: customer.id, dueAtMs };
    }

    busyRef.current = true;
    setBusy(true);
    try {
      const result = await finalizeSale({
        saleId,
        payments: paymentInputs,
        pending,
      });
      forgetSaleId();
      setSaleId(null);
      setSale(null);
      setPayments([]);
      setCustomerKey("");
      setDueAt("");
      setFinalized(result);
      setNotice("Venda finalizada.");
    } catch (error) {
      setFormError(errorMessage(error));
      if (error === "SALE_NOT_OPEN") setReloadKey((key) => key + 1);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  function addPayment() {
    setPayments((rows) => [
      ...rows,
      { key: keyRef.current++, accountKey: "", amount: "", context: "" },
    ]);
    clearMessages();
  }

  function updatePayment(key: number, changes: Partial<PaymentDraft>) {
    setPayments((rows) =>
      rows.map((row) => (row.key === key ? { ...row, ...changes } : row)),
    );
    clearMessages();
  }

  return (
    <section className="setup-section sale-cart" aria-labelledby="sale-heading">
      <h2 id="sale-heading">Montar uma venda</h2>
      <p className="intro">
        O carrinho guarda os itens até a finalização. Só pagamentos confirmados
        entram no caixa.
      </p>
      {loading && (
        <p className="form-status" role="status">
          Carregando catálogo e contas…
        </p>
      )}
      {loadError && (
        <>
          <p className="form-error" role="alert">
            Não foi possível carregar catálogo e contas.
          </p>
          <button type="button" onClick={() => setReloadKey((key) => key + 1)}>
            Tentar novamente
          </button>
        </>
      )}
      {!loading && !loadError && (
        <>
          <button
            type="button"
            onClick={() => setReloadKey((key) => key + 1)}
            disabled={busy}
          >
            Atualizar catálogo e contas
          </button>
          {products.length === 0 && (
            <p className="form-status">
              Cadastre um produto para começar uma venda.
            </p>
          )}
          {accounts.length === 0 && (
            <p className="form-status">
              Cadastre uma conta para registrar pagamentos.
            </p>
          )}
          <form onSubmit={addItem}>
            <fieldset disabled={busy || loadError}>
              <div className="field">
                <label htmlFor="sale-item-kind">Tipo de item</label>
                <select
                  id="sale-item-kind"
                  value={itemKind}
                  onChange={(event) =>
                    setItemKind(event.target.value as "product" | "free")
                  }
                >
                  <option value="product">Produto cadastrado</option>
                  <option value="free">Item livre</option>
                </select>
              </div>
              {itemKind === "product" ? (
                <div className="field">
                  <label htmlFor="sale-product">Produto ativo</label>
                  <select
                    ref={firstItemRef}
                    id="sale-product"
                    required
                    value={productKey}
                    onChange={(event) => {
                      setProductKey(event.target.value);
                      const product = products.find(
                        (row) => row.id.join(",") === event.target.value,
                      );
                      setUnitPrice(
                        product
                          ? formatSaleCents(product.suggestedPriceCents)
                          : "",
                      );
                      clearMessages();
                    }}
                  >
                    <option value="">Selecione um produto</option>
                    {products.map((product) => (
                      <option
                        key={product.id.join(",")}
                        value={product.id.join(",")}
                      >
                        {product.name}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div className="field">
                  <label htmlFor="sale-description">
                    Descrição do item livre
                  </label>
                  <input
                    id="sale-description"
                    required
                    value={description}
                    onChange={(event) => setDescription(event.target.value)}
                  />
                </div>
              )}
              <div className="sale-fields">
                <div className="field">
                  <label htmlFor="sale-quantity">Quantidade inteira</label>
                  <input
                    id="sale-quantity"
                    inputMode="numeric"
                    required
                    value={quantity}
                    onChange={(event) => setQuantity(event.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="sale-price">Preço unitário (R$)</label>
                  <input
                    id="sale-price"
                    inputMode="decimal"
                    required
                    value={unitPrice}
                    onChange={(event) => setUnitPrice(event.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="sale-discount-kind">Tipo de desconto</label>
                  <select
                    id="sale-discount-kind"
                    value={discountType}
                    onChange={(event) =>
                      setDiscountType(
                        event.target.value as SaleDiscount["type"],
                      )
                    }
                  >
                    <option value="amount">Valor (R$)</option>
                    <option value="percent">Percentual (%)</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="sale-discount">Valor do desconto</label>
                  <input
                    id="sale-discount"
                    inputMode="decimal"
                    required
                    value={discountValue}
                    onChange={(event) => setDiscountValue(event.target.value)}
                  />
                  <p className="field-help">
                    Percentual de 0 a 100, com até duas casas decimais.
                  </p>
                </div>
              </div>
              <p className="form-status" aria-live="polite">
                Prévia do item:{" "}
                {previewTotal === null
                  ? "—"
                  : `R$ ${formatSaleCents(previewTotal)}`}
              </p>
              <button type="submit">Adicionar item</button>
            </fieldset>
          </form>

          {sale && (
            <>
              <h3>Itens do carrinho</h3>
              {sale.items.length === 0 ? (
                <p className="form-status">Carrinho vazio.</p>
              ) : (
                <ul className="sale-items">
                  {sale.items.map((item) => {
                    const product =
                      item.productId &&
                      products.find(
                        (row) => row.id.join(",") === item.productId?.join(","),
                      );
                    return (
                      <li key={item.id.join(",")}>
                        <div>
                          <strong>{product?.name ?? item.description}</strong>
                          <p>
                            {item.quantity} × R${" "}
                            {formatSaleCents(item.unitPriceCents)} · desconto R${" "}
                            {formatSaleCents(item.discountCents)} · total R${" "}
                            {formatSaleCents(item.totalCents)}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void removeItem(item.id)}
                          disabled={busy}
                          aria-label={`Remover ${product?.name ?? item.description}`}
                        >
                          Remover
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
              <p className="sale-total">
                <strong>
                  Total: R$ {formatSaleCents(saleTotal.toString())}
                </strong>
              </p>
              {sale.items.length > 0 && (
                <form onSubmit={submitSale}>
                  <fieldset disabled={busy}>
                    <h3>Recebimentos na finalização</h3>
                    {payments.map((payment, index) => (
                      <div className="sale-payment" key={payment.key}>
                        <h4>Pagamento {index + 1}</h4>
                        <div className="field">
                          <label htmlFor={`sale-account-${payment.key}`}>
                            Conta
                          </label>
                          <select
                            id={`sale-account-${payment.key}`}
                            value={payment.accountKey}
                            onChange={(event) =>
                              updatePayment(payment.key, {
                                accountKey: event.target.value,
                              })
                            }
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
                        <div className="field">
                          <label htmlFor={`sale-payment-${payment.key}`}>
                            Valor recebido (R$)
                          </label>
                          <input
                            id={`sale-payment-${payment.key}`}
                            inputMode="decimal"
                            value={payment.amount}
                            onChange={(event) =>
                              updatePayment(payment.key, {
                                amount: event.target.value,
                              })
                            }
                          />
                        </div>
                        <div className="field">
                          <label htmlFor={`sale-context-${payment.key}`}>
                            Contexto
                          </label>
                          <select
                            id={`sale-context-${payment.key}`}
                            value={payment.context}
                            onChange={(event) =>
                              updatePayment(payment.key, {
                                context: event.target
                                  .value as PaymentDraft["context"],
                              })
                            }
                          >
                            <option value="">Selecione um contexto</option>
                            <option value="home">Casa</option>
                            <option value="factory">Fábrica</option>
                          </select>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setPayments((rows) =>
                              rows.filter((row) => row.key !== payment.key),
                            )
                          }
                        >
                          Remover pagamento
                        </button>
                      </div>
                    ))}
                    <button type="button" onClick={addPayment}>
                      Adicionar pagamento
                    </button>
                    {paymentTotal !== null && (
                      <p className="form-status">
                        Recebido: R$ {formatSaleCents(paymentTotal.toString())}
                      </p>
                    )}
                    {residual !== null && residual > 0n && (
                      <div className="sale-pending">
                        <h3>
                          Saldo a receber: R${" "}
                          {formatSaleCents(residual.toString())}
                        </h3>
                        <div className="field">
                          <label htmlFor="sale-customer">Cliente</label>
                          <select
                            id="sale-customer"
                            value={customerKey}
                            onChange={(event) =>
                              setCustomerKey(event.target.value)
                            }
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
                          <label htmlFor="sale-due-at">
                            Vencimento (data e hora · {TIME_ZONE})
                          </label>
                          <input
                            id="sale-due-at"
                            type="datetime-local"
                            value={dueAt}
                            onChange={(event) => setDueAt(event.target.value)}
                          />
                          <p className="field-help">
                            O horário informado usa o fuso local deste
                            computador.
                          </p>
                        </div>
                      </div>
                    )}
                    {residual !== null && residual < 0n && (
                      <p className="field-error" role="alert">
                        Os pagamentos superam o total da venda.
                      </p>
                    )}
                    <button
                      type="submit"
                      disabled={residual !== null && residual < 0n}
                    >
                      Finalizar venda
                    </button>
                  </fieldset>
                </form>
              )}
            </>
          )}
        </>
      )}
      {busy && (
        <p className="form-status" role="status" aria-live="polite">
          Salvando venda…
        </p>
      )}
      {formError && (
        <p ref={alertRef} className="form-error" role="alert" tabIndex={-1}>
          {formError}
        </p>
      )}
      {notice && (
        <p className="form-status success" role="status" aria-live="polite">
          {notice}
        </p>
      )}
      {finalized && (
        <p className="form-status">
          Total: R$ {formatSaleCents(finalized.totalCents)} · recebido: R${" "}
          {formatSaleCents(finalized.paidCents)} · a receber: R${" "}
          {formatSaleCents(finalized.pendingCents)}
        </p>
      )}
    </section>
  );
}
