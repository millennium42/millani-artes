import { useEffect, useRef, useState, type FormEvent } from "react";
import { createAccount, type AccountTypeKey } from "./accountApi";
import { parseInitialBalanceCents } from "./accountInput";
import CategoryForm from "./CategoryForm";
import CustomerForm from "./CustomerForm";
import EntryForm from "./EntryForm";
import ExitForm from "./ExitForm";
import ProductForm from "./ProductForm";
import SaleForm from "./SaleForm";
import TransferForm from "./TransferForm";

type MenuKey = "registrations" | "movements";
type SectionKey =
  | "accounts"
  | "categories"
  | "customers"
  | "products"
  | "entries"
  | "exits"
  | "sales"
  | "transfers";

const accountTypes: ReadonlyArray<{ value: AccountTypeKey; label: string }> = [
  { value: "cash", label: "Dinheiro" },
  { value: "bank_pix", label: "Banco ou Pix" },
  { value: "card", label: "Cartão" },
  { value: "other", label: "Outro" },
];

const pageTitles: Record<SectionKey, string> = {
  accounts: "Contas",
  categories: "Categorias",
  customers: "Clientes",
  products: "Produtos",
  entries: "Entradas",
  exits: "Saídas",
  sales: "Vendas",
  transfers: "Transferências",
};

const BALANCE_HELP =
  "Use vírgula decimal, no máximo duas casas e sem separador de milhares.";

export default function App() {
  const [activeMenu, setActiveMenu] = useState<MenuKey>("registrations");
  const [activeSection, setActiveSection] = useState<SectionKey>("accounts");
  const [name, setName] = useState("");
  const [accountType, setAccountType] = useState<AccountTypeKey | "">("");
  const [balance, setBalance] = useState("");
  const [nameError, setNameError] = useState("");
  const [balanceError, setBalanceError] = useState("");
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isChildSubmitting, setIsChildSubmitting] = useState(false);
  const [accountRefreshKey, setAccountRefreshKey] = useState(0);
  const isNavigationLocked = isSubmitting || isChildSubmitting;
  const isSubmittingRef = useRef(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const balanceRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (nameError !== "" && !isSubmitting) nameRef.current?.focus();
  }, [nameError, isSubmitting]);

  function clearMessages() {
    setNameError("");
    setBalanceError("");
    setFormError("");
    setNotice("");
  }

  function selectMenu(menu: MenuKey) {
    setActiveMenu(menu);
    setActiveSection(menu === "registrations" ? "accounts" : "entries");
  }

  function selectSection(section: SectionKey) {
    setActiveSection(section);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmittingRef.current || accountType === "") return;

    clearMessages();
    const initialBalanceCents = parseInitialBalanceCents(balance);
    if (initialBalanceCents === null) {
      setBalanceError(BALANCE_HELP);
      balanceRef.current?.focus();
      return;
    }

    isSubmittingRef.current = true;
    setIsSubmitting(true);
    try {
      await createAccount({ name, accountType, initialBalanceCents });
      setName("");
      setAccountType("");
      setBalance("");
      setAccountRefreshKey((key) => key + 1);
      setNotice("Conta criada. Você pode cadastrar outra.");
    } catch (error) {
      if (error === "ACCOUNT_NAME_INVALID") {
        setNameError("Digite um nome para a conta.");
      } else {
        setFormError("Não foi possível salvar a conta. Tente novamente.");
      }
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  }

  return (
    <>
      <header className="app-header">
        <span className="app-brand">Millani Artes</span>
        <span className="app-subtitle">Gestão financeira local</span>
      </header>
      <div className="app-shell">
        <div className="app-navigation">
          <nav className="main-menu" aria-label="Menu principal">
            <button
              type="button"
              className={`menu-button${
                activeMenu === "registrations" ? " is-active" : ""
              }`}
              aria-pressed={activeMenu === "registrations"}
              disabled={isNavigationLocked}
              onClick={() => selectMenu("registrations")}
            >
              Cadastros
            </button>
            <button
              type="button"
              className={`menu-button${
                activeMenu === "movements" ? " is-active" : ""
              }`}
              aria-pressed={activeMenu === "movements"}
              disabled={isNavigationLocked}
              onClick={() => selectMenu("movements")}
            >
              Movimentações
            </button>
          </nav>
          <nav
            className="submenu"
            aria-label={
              activeMenu === "registrations"
                ? "Submenu de cadastros"
                : "Submenu de movimentações"
            }
          >
            {activeMenu === "registrations" ? (
              <>
                <button
                  type="button"
                  className="submenu-button"
                  aria-current={
                    activeSection === "accounts" ? "page" : undefined
                  }
                  disabled={isNavigationLocked}
                  onClick={() => selectSection("accounts")}
                >
                  Contas
                </button>
                <button
                  type="button"
                  className="submenu-button"
                  aria-current={
                    activeSection === "categories" ? "page" : undefined
                  }
                  disabled={isNavigationLocked}
                  onClick={() => selectSection("categories")}
                >
                  Categorias
                </button>
                <button
                  type="button"
                  className="submenu-button"
                  aria-current={
                    activeSection === "products" ? "page" : undefined
                  }
                  disabled={isNavigationLocked}
                  onClick={() => selectSection("products")}
                >
                  Produtos
                </button>
                <button
                  type="button"
                  className="submenu-button"
                  aria-current={
                    activeSection === "customers" ? "page" : undefined
                  }
                  disabled={isNavigationLocked}
                  onClick={() => selectSection("customers")}
                >
                  Clientes
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="submenu-button"
                  aria-current={activeSection === "sales" ? "page" : undefined}
                  disabled={isNavigationLocked}
                  onClick={() => selectSection("sales")}
                >
                  Vendas
                </button>
                <button
                  type="button"
                  className="submenu-button"
                  aria-current={
                    activeSection === "entries" ? "page" : undefined
                  }
                  disabled={isNavigationLocked}
                  onClick={() => selectSection("entries")}
                >
                  Entradas
                </button>
                <button
                  type="button"
                  className="submenu-button"
                  aria-current={activeSection === "exits" ? "page" : undefined}
                  disabled={isNavigationLocked}
                  onClick={() => selectSection("exits")}
                >
                  Saídas
                </button>
                <button
                  type="button"
                  className="submenu-button"
                  aria-current={
                    activeSection === "transfers" ? "page" : undefined
                  }
                  disabled={isNavigationLocked}
                  onClick={() => selectSection("transfers")}
                >
                  Transferências
                </button>
              </>
            )}
          </nav>
        </div>
        <main aria-labelledby="page-title">
          <h1 id="page-title">{pageTitles[activeSection]}</h1>
          <div className="content-panel" hidden={activeSection !== "accounts"}>
            <p className="intro">Cadastre uma ou mais contas para começar.</p>
            <form onSubmit={submit}>
              <fieldset disabled={isSubmitting}>
                <div className="field">
                  <label htmlFor="account-name">Nome da conta</label>
                  <input
                    ref={nameRef}
                    id="account-name"
                    name="name"
                    type="text"
                    autoComplete="off"
                    required
                    value={name}
                    aria-invalid={nameError !== ""}
                    aria-describedby={nameError ? "name-error" : undefined}
                    onChange={(event) => {
                      setName(event.target.value);
                      clearMessages();
                    }}
                  />
                  {nameError && (
                    <p className="field-error" id="name-error" role="alert">
                      {nameError}
                    </p>
                  )}
                </div>

                <div className="field">
                  <label htmlFor="account-type">Tipo de conta</label>
                  <select
                    id="account-type"
                    name="accountType"
                    required
                    value={accountType}
                    onChange={(event) => {
                      setAccountType(event.target.value as AccountTypeKey | "");
                      clearMessages();
                    }}
                  >
                    <option value="" disabled>
                      Selecione um tipo
                    </option>
                    {accountTypes.map((type) => (
                      <option key={type.value} value={type.value}>
                        {type.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="initial-balance">Saldo inicial (R$)</label>
                  <input
                    ref={balanceRef}
                    id="initial-balance"
                    name="initialBalance"
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    required
                    value={balance}
                    aria-invalid={balanceError !== ""}
                    aria-describedby={
                      balanceError
                        ? "balance-help balance-error"
                        : "balance-help"
                    }
                    onChange={(event) => {
                      setBalance(event.target.value);
                      clearMessages();
                    }}
                  />
                  <p className="field-help" id="balance-help">
                    {BALANCE_HELP}
                  </p>
                  {balanceError && (
                    <p className="field-error" id="balance-error" role="alert">
                      {balanceError}
                    </p>
                  )}
                </div>

                {formError && (
                  <p className="form-error" role="alert">
                    {formError}
                  </p>
                )}

                <button type="submit">
                  {isSubmitting ? "Salvando…" : "Salvar conta"}
                </button>
              </fieldset>
            </form>
            {isSubmitting && (
              <p className="form-status" role="status" aria-live="polite">
                Salvando…
              </p>
            )}
            {notice && (
              <p
                className="form-status success"
                role="status"
                aria-live="polite"
              >
                {notice}
              </p>
            )}
          </div>
          <div
            className="content-panel"
            hidden={activeSection !== "categories"}
          >
            <p className="intro">
              Cadastre categorias para organizar seus registros.
            </p>
            <CategoryForm onSubmittingChange={setIsChildSubmitting} />
          </div>
          <div className="content-panel" hidden={activeSection !== "products"}>
            <ProductForm onSubmittingChange={setIsChildSubmitting} />
          </div>
          <div className="content-panel" hidden={activeSection !== "customers"}>
            <CustomerForm onSubmittingChange={setIsChildSubmitting} />
          </div>
          <div className="content-panel" hidden={activeSection !== "entries"}>
            <EntryForm
              accountRefreshKey={accountRefreshKey}
              onSubmittingChange={setIsChildSubmitting}
            />
          </div>
          <div className="content-panel" hidden={activeSection !== "exits"}>
            <ExitForm
              accountRefreshKey={accountRefreshKey}
              onSubmittingChange={setIsChildSubmitting}
            />
          </div>
          <div className="content-panel" hidden={activeSection !== "transfers"}>
            <TransferForm
              accountRefreshKey={accountRefreshKey}
              onSubmittingChange={setIsChildSubmitting}
            />
          </div>
          <div className="content-panel" hidden={activeSection !== "sales"}>
            <SaleForm
              isActive={activeSection === "sales"}
              onSubmittingChange={setIsChildSubmitting}
            />
          </div>
        </main>
      </div>
    </>
  );
}
