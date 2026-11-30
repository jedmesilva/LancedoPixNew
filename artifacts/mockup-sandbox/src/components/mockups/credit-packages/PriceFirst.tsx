import { useState } from "react";
import "./_group.css";
import "./PriceFirst.css";

type CreditPackage = {
  id: string;
  priceCents: number;
  bonusCents: number;
  tag: string | null;
};

const packages: CreditPackage[] = [
  { id: "pack-10", priceCents: 1_000, bonusCents: 0, tag: null },
  { id: "pack-20", priceCents: 2_000, bonusCents: 500, tag: null },
  { id: "pack-50", priceCents: 5_000, bonusCents: 2_000, tag: "Mais popular" },
  { id: "pack-100", priceCents: 10_000, bonusCents: 5_000, tag: null },
];

function money(cents: number) {
  return (cents / 100).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

function CloseIcon() {
  return (
    <svg
      width="19"
      height="19"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}

export function PriceFirst() {
  const [selectedId, setSelectedId] = useState("pack-50");
  const [showConfirmation, setShowConfirmation] = useState(false);
  const [isOpen, setIsOpen] = useState(true);
  const selected = packages.find((item) => item.id === selectedId) ?? packages[2];
  const totalCents = selected.priceCents + selected.bonusCents;

  function moveSelection(index: number, direction: number) {
    const nextIndex = (index + direction + packages.length) % packages.length;
    setSelectedId(packages[nextIndex].id);
  }

  return (
    <main className="pf-stage">
      <div className="pf-backdrop" aria-hidden="true" />
      {isOpen ? (
        <section
          className="pf-sheet"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pf-title"
        >
          {showConfirmation ? (
            <div className="pf-confirmation">
              <div className="pf-confirm-mark" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none">
                  <path d="M5 12.5 9.3 17 19 7" />
                </svg>
              </div>
              <p className="pf-eyebrow">PRÓXIMO PASSO · SIMULAÇÃO</p>
              <h2 id="pf-title">Revise sua recarga</h2>
              <p className="pf-confirm-intro">
                Confira os valores antes de continuar.
              </p>
              <div className="pf-receipt">
                <div className="pf-receipt-line pf-receipt-pay">
                  <span>Valor pago</span>
                  <strong>{money(selected.priceCents)}</strong>
                </div>
                <div className="pf-receipt-line">
                  <span>Créditos do pacote</span>
                  <span>{money(selected.priceCents)}</span>
                </div>
                {selected.bonusCents > 0 && (
                  <div className="pf-receipt-line">
                    <span>Bônus</span>
                    <span>+ {money(selected.bonusCents)}</span>
                  </div>
                )}
                <div className="pf-receipt-line pf-receipt-total">
                  <span>Total em créditos</span>
                  <strong>{money(totalCents)}</strong>
                </div>
              </div>
              <p className="pf-simulation-note" role="status">
                Esta é apenas uma simulação. Nenhuma cobrança ou transferência
                Pix será realizada.
              </p>
              <button
                className="pf-secondary-action"
                type="button"
                onClick={() => setShowConfirmation(false)}
              >
                Voltar aos pacotes
              </button>
            </div>
          ) : (
            <>
              <header className="pf-header">
                <div className="pf-heading">
                  <p className="pf-eyebrow">RECARGA DE CRÉDITOS</p>
                  <h2 id="pf-title">Quanto você quer pagar?</h2>
                  <p className="pf-subtitle">
                    Compare o valor que sai da sua carteira.
                  </p>
                </div>
                <button
                  className="pf-close"
                  type="button"
                  aria-label="Fechar recarga"
                  onClick={() => setIsOpen(false)}
                >
                  <CloseIcon />
                </button>
              </header>

              <div className="pf-column-labels" aria-hidden="true">
                <span>VOCÊ PAGA</span>
                <span>ENTRA NA CARTEIRA</span>
              </div>
              <div
                className="pf-package-list"
                role="radiogroup"
                aria-label="Escolha quanto pagar pelo pacote de créditos"
              >
                {packages.map((item, index) => {
                  const isSelected = item.id === selectedId;
                  const total = item.priceCents + item.bonusCents;
                  return (
                    <button
                      key={item.id}
                      className="pf-package"
                      type="button"
                      role="radio"
                      aria-checked={isSelected}
                      tabIndex={isSelected ? 0 : -1}
                      onClick={() => setSelectedId(item.id)}
                      onKeyDown={(event) => {
                        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
                        event.preventDefault();
                        const direction = event.key === "ArrowDown" ? 1 : -1;
                        const nextIndex =
                          (index + direction + packages.length) % packages.length;
                        moveSelection(index, direction);
                        event.currentTarget.parentElement
                          ?.querySelectorAll<HTMLElement>('[role="radio"]')
                          [nextIndex]?.focus();
                      }}
                    >
                      <span className="pf-radio" aria-hidden="true" />
                      <span className="pf-price-column">
                        <span className="pf-price">{money(item.priceCents)}</span>
                        <span className="pf-payment-label">valor do pacote</span>
                      </span>
                      <span className="pf-receive-column">
                        {item.tag && <span className="pf-popular">{item.tag}</span>}
                        <span className="pf-total">{money(total)}</span>
                        <span className="pf-credit-label">em créditos</span>
                        {item.bonusCents > 0 && (
                          <span className="pf-bonus">
                            + {money(item.bonusCents)} de bônus
                          </span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>

              <section className="pf-summary" aria-live="polite">
                <div className="pf-summary-heading">
                  <span>Resumo da escolha</span>
                  <span className="pf-summary-selected">Selecionado</span>
                </div>
                <div className="pf-summary-values">
                  <div>
                    <span>Você paga</span>
                    <strong>{money(selected.priceCents)}</strong>
                  </div>
                  <span className="pf-summary-arrow" aria-hidden="true">→</span>
                  <div className="pf-summary-received">
                    <span>Você recebe</span>
                    <strong>{money(totalCents)}</strong>
                  </div>
                </div>
              </section>

              <button
                className="pf-continue"
                type="button"
                onClick={() => setShowConfirmation(true)}
              >
                Continuar · {money(selected.priceCents)}
              </button>
              <p className="pf-disclaimer">
                Pix simulado. Nenhuma cobrança ou transferência será feita.
              </p>
            </>
          )}
        </section>
      ) : (
        <section className="pf-closed" role="status">
          <p>Recarga fechada</p>
          <button type="button" onClick={() => setIsOpen(true)}>
            Abrir pacotes
          </button>
        </section>
      )}
    </main>
  );
}
