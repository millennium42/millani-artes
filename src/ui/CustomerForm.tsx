import { useEffect, useRef, useState, type FormEvent } from "react";
import { createCustomer } from "./customerApi";

const PHONE_HELP = "Opcional. Se informado, use o formato (DD) 9XXXX-XXXX.";

type FocusTarget = "alert" | "name" | "phone" | null;

type CustomerFormProps = {
  onSubmittingChange?: (isSubmitting: boolean) => void;
};

export default function CustomerForm({
  onSubmittingChange,
}: CustomerFormProps) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [nameError, setNameError] = useState("");
  const [phoneError, setPhoneError] = useState("");
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [focusTarget, setFocusTarget] = useState<FocusTarget>(null);
  const isSubmittingRef = useRef(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const phoneRef = useRef<HTMLInputElement>(null);
  const alertRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (isSubmitting || focusTarget === null) return;
    if (focusTarget === "alert") alertRef.current?.focus();
    if (focusTarget === "name") nameRef.current?.focus();
    if (focusTarget === "phone") phoneRef.current?.focus();
    setFocusTarget(null);
  }, [focusTarget, isSubmitting]);

  function clearMessages() {
    setNameError("");
    setPhoneError("");
    setFormError("");
    setNotice("");
    setFocusTarget(null);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSubmittingRef.current) return;

    clearMessages();
    isSubmittingRef.current = true;
    setIsSubmitting(true);
    onSubmittingChange?.(true);
    try {
      await createCustomer({ name, phone: phone === "" ? null : phone });
      setName("");
      setPhone("");
      setNotice("Cliente cadastrado.");
    } catch (error) {
      if (error === "CUSTOMER_NAME_INVALID") {
        setNameError("Digite um nome para o cliente.");
        setFocusTarget("name");
      } else if (error === "CUSTOMER_PHONE_INVALID") {
        setPhoneError(
          "Informe o telefone no formato (DD) 9XXXX-XXXX ou deixe em branco.",
        );
        setFocusTarget("phone");
      } else {
        setFormError("Não foi possível salvar o cliente. Tente novamente.");
        setFocusTarget("alert");
      }
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
      onSubmittingChange?.(false);
    }
  }

  return (
    <section className="setup-section" aria-labelledby="customer-heading">
      <h2 id="customer-heading">Cadastrar cliente</h2>
      <p className="intro">
        Cadastre o cliente antes de concluir uma venda com valor pendente.
      </p>
      <form onSubmit={submit}>
        <fieldset disabled={isSubmitting}>
          <div className="field">
            <label htmlFor="customer-name">Nome do cliente</label>
            <input
              ref={nameRef}
              id="customer-name"
              name="name"
              type="text"
              autoComplete="off"
              required
              value={name}
              aria-invalid={nameError !== ""}
              aria-describedby={
                nameError !== "" ? "customer-name-error" : undefined
              }
              onChange={(event) => {
                setName(event.target.value);
                clearMessages();
              }}
            />
            {nameError && (
              <p className="field-error" id="customer-name-error" role="alert">
                {nameError}
              </p>
            )}
          </div>

          <div className="field">
            <label htmlFor="customer-phone">Telefone (opcional)</label>
            <input
              ref={phoneRef}
              id="customer-phone"
              name="phone"
              type="tel"
              inputMode="tel"
              autoComplete="off"
              value={phone}
              aria-invalid={phoneError !== ""}
              aria-describedby={
                phoneError !== ""
                  ? "customer-phone-help customer-phone-error"
                  : "customer-phone-help"
              }
              onChange={(event) => {
                setPhone(event.target.value);
                clearMessages();
              }}
            />
            <p className="field-help" id="customer-phone-help">
              {PHONE_HELP}
            </p>
            {phoneError && (
              <p className="field-error" id="customer-phone-error" role="alert">
                {phoneError}
              </p>
            )}
          </div>

          {formError && (
            <p ref={alertRef} className="form-error" role="alert" tabIndex={-1}>
              {formError}
            </p>
          )}

          <button type="submit">
            {isSubmitting ? "Salvando…" : "Salvar cliente"}
          </button>
        </fieldset>
      </form>
      {isSubmitting && (
        <p
          className="form-status"
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          Salvando cliente…
        </p>
      )}
      {notice && (
        <p
          className="form-status success"
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          {notice}
        </p>
      )}
    </section>
  );
}
