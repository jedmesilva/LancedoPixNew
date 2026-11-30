import { useState } from "react";
import "./_group.css";
import "./CreditFirst.css";

type CreditPackage = {
  id: string;
  priceCents: number;
  bonusCents: number;
  tag: string | null;
};

const packages: CreditPackage[] = [
  { id: "credit-10", priceCents: 1_000, bonusCents: 0, tag: null },
  { id: "credit-20", priceCents: 2_000, bonusCents: 500, tag: null },
  { id: "credit-50", priceCents: 5_000, bonusCents: 2_000, tag: "Mais popular" },
  { id: "credit-100", priceCents: 10_000, bonusCents: 5_000, tag: null },
];

function money(cents: number) {
  return (cents / 100).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function CloseIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="m6 6 12 12M18 6 6 18" />
    </svg>
  );
}

function WalletMark() {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true">
      <path d="M6 9.5A3.5 3.5 0 0 1 9.5 6H25a2 2 0 0 1 2 2v17H8a4 4 0 0 1-4-4V9.5Z" />
      <path d="M4 11h19a4 4 0 0 1 4 4v2H18a3 3 0 0 1 0-6h9" />
      <circle cx="19" cy="14" r=".8" />
    </svg>
  );
}

export function CreditFirst() {
  const [selectedId, setSelectedId] = useState("credit-50");
  const [showSimulation, setShowSimulation] = useState(false);
  const [isOpen, setIsOpen] = useState(true);
  const selected = packages.find((item) => item.id === selectedId) ?? packages[2];
  const totalCents = selected.priceCents + selected.bonusCents;

  function moveSelection(index: number, direction: number) {
    const next = (index + direction + packages.length) % packages.length;
    setSelectedId(packages[next].id);
  }

  if (!isOpen) {
    return (
      <main className="cf-stage">
        <button className="cf-reopen" type="button" onClick={() => setIsOpen(true)}>
          <WalletMark />
          <span>Adicionar créditos</span>
        </button>
      </main>
    );
  }

  return (
    <main className="cf-stage">
      <div className="cf-scrim" aria-hidden="true" />
      <section
        className="cf-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cf-title"
      >
        <div className="cf-handle" aria-hidden="true" />
        <header className="cf-header">
          <div className="cf-heading">
            <span className="cf-eyebrow">
              <WalletMark />
              Lance do Pix <span className="cf-dot" /> CARTEIRA
            </span>
            <h1 id="cf-title">{showSimulation ? "Prévia da recarga" : "Adicionar créditos"}</h1>
            <p>
              {showSimulation
                ? "Confira o valor que seria enviado à sua carteira."
                : "Escolha quanto quer receber para seus lances."}
            </p>
          </div>
          <button
            className="cf-close"
            type="button"
            aria-label="Fechar"
            onClick={() => setIsOpen(false)}
          >
            <CloseIcon />
          </button>
        </header>

        {!showSimulation ? (
          <>
            <section className="cf-balance" aria-live="polite" aria-atomic="true">
              <div className="cf-balance-top">
                <span className="cf-balance-label">TOTAL EM CRÉDITOS</span>
                <span className="cf-balance-icon" aria-hidden="true">
                  <WalletMark />
                </span>
              </div>
              <div className="cf-total">{money(totalCents)}</div>
              <div className="cf-breakdown">
                <span>{money(selected.priceCents)} em créditos comprados</span>
                {selected.bonusCents > 0 && (
                  <span className="cf-bonus">+ {money(selected.bonusCents)} bônus</span>
                )}
              </div>
            </section>

            <div className="cf-pick-heading">
              <h2>Escolha seu pacote</h2>
              <span>4 opções</span>
            </div>
            <div className="cf-packages" role="radiogroup" aria-label="Pacotes de créditos">
              {packages.map((item, index) => {
                const itemTotal = item.priceCents + item.bonusCents;
                const isSelected = item.id === selectedId;
                return (
                  <button
                    key={item.id}
                    className="cf-package"
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    tabIndex={isSelected ? 0 : -1}
                    onClick={() => setSelectedId(item.id)}
                    onKeyDown={(event) => {
                      if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"].includes(event.key)) {
                        return;
                      }
                      event.preventDefault();
                      const direction =
                        event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : -1;
                      const next = (index + direction + packages.length) % packages.length;
                      moveSelection(index, direction);
                      event.currentTarget.parentElement
                        ?.querySelectorAll<HTMLElement>('[role="radio"]')
                        [next]?.focus();
                    }}
                  >
                    <span className="cf-package-top">
                      <span className="cf-radio" aria-hidden="true" />
                      {item.tag && <span className="cf-popular">{item.tag}</span>}
                    </span>
                    <span className="cf-package-total">{money(itemTotal)}</span>
                    <span className="cf-package-caption">em créditos</span>
                    <span className="cf-package-price">
                      Paga {money(item.priceCents)}
                      {item.bonusCents > 0 && (
                        <span className="cf-included">
                          + {money(item.bonusCents)} bônus
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="cf-checkout">
              <button
                className="cf-continue"
                type="button"
                onClick={() => setShowSimulation(true)}
              >
                <span>Ver simulação</span>
                <span className="cf-continue-price">{money(selected.priceCents)}</span>
                <svg viewBox="0 0 20 20" aria-hidden="true">
                  <path d="M4 10h11m-4-4 4 4-4 4" />
                </svg>
              </button>
              <p className="cf-disclaimer">
                Simulação apenas. <strong>Nenhuma cobrança será feita.</strong>
              </p>
            </div>
          </>
        ) : (
          <div className="cf-preview" role="status">
            <div className="cf-preview-mark" aria-hidden="true">
              <WalletMark />
            </div>
            <span className="cf-preview-kicker">RECARGA SIMULADA</span>
            <p className="cf-preview-total">{money(totalCents)}</p>
            <p className="cf-preview-label">seriam recebidos em créditos</p>
            <div className="cf-preview-receipt">
              <div>
                <span>Valor do pacote</span>
                <strong>{money(selected.priceCents)}</strong>
              </div>
              {selected.bonusCents > 0 && (
                <div>
                  <span>Bônus</span>
                  <strong>{money(selected.bonusCents)}</strong>
                </div>
              )}
              <div className="cf-receipt-total">
                <span>Total em créditos</span>
                <strong>{money(totalCents)}</strong>
              </div>
            </div>
            <p className="cf-no-charge">
              Nenhuma cobrança, transferência ou confirmação bancária será realizada.
            </p>
            <button
              className="cf-back"
              type="button"
              onClick={() => setShowSimulation(false)}
            >
              Voltar aos pacotes
            </button>
          </div>
        )}
      </section>
    </main>
  );
}
