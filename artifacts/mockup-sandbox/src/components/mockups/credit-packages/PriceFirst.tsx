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
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}

export function PriceFirst() {
  const [selectedId, setSelectedId] = useState("pack-50");
  const [isOpen, setIsOpen] = useState(true);
  const [continued, setContinued] = useState(false);
  const selected = packages.find((item) => item.id === selectedId) ?? packages[2];

  return (
    <main className="credit-stage">
      <div className="credit-backdrop" aria-hidden="true" />
      {isOpen ? (
        <section
          className="credit-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pf-title"
        >
          <header className="mh cpm-head">
            <div className="cpm-head-copy">
              <h2 id="pf-title">Adicionar créditos</h2>
              <p className="cpm-sub">
                Adicione créditos para dar lances nos leilões.
              </p>
            </div>
            <button
              className="mx"
              type="button"
              aria-label="Fechar"
              onClick={() => setIsOpen(false)}
            >
              <CloseIcon />
            </button>
          </header>

          <div className="pf-column-labels" aria-hidden="true">
            <span>Você paga</span>
            <span>Você recebe</span>
          </div>
          <div
            className="cpm-list pf-package-list"
            role="radiogroup"
            aria-label="Escolha um pacote de créditos"
          >
            {packages.map((item, index) => {
              const isSelected = item.id === selectedId;
              const total = item.priceCents + item.bonusCents;

              return (
                <button
                  key={item.id}
                  className="cpm-card pf-card"
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  tabIndex={isSelected ? 0 : -1}
                  onClick={() => {
                    setSelectedId(item.id);
                    setContinued(false);
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") {
                      return;
                    }
                    event.preventDefault();
                    const direction = event.key === "ArrowDown" ? 1 : -1;
                    const nextIndex =
                      (index + direction + packages.length) % packages.length;
                    setSelectedId(packages[nextIndex].id);
                    setContinued(false);
                    event.currentTarget.parentElement
                      ?.querySelectorAll<HTMLElement>('[role="radio"]')
                      [nextIndex]?.focus();
                  }}
                >
                  {item.tag && <span className="cpm-tag">{item.tag}</span>}
                  <span className="cpm-radio" aria-hidden="true" />
                  <span className="pf-pay">
                    <span className="cpm-price">{money(item.priceCents)}</span>
                  </span>
                  <span className="pf-receive">
                    <span className="pf-received-amount">{money(total)}</span>
                    <span className="pf-credit-label">em créditos</span>
                    {item.bonusCents > 0 && (
                      <span className="cpm-bonus pf-bonus">
                        +{money(item.bonusCents)} de bônus
                      </span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>

          <button
            className="cta cpm-continue"
            type="button"
            onClick={() => setContinued(true)}
          >
            Continuar
          </button>
          <p className="pf-disclaimer" role="status" aria-live="polite">
            {continued
              ? "Continuando no fluxo simulado; nenhuma cobrança real será feita."
              : "Fluxo simulado; nenhuma cobrança real será feita."}
          </p>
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
