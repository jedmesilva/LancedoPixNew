import { useState } from "react";
import "./_group.css";

type CreditPackage = {
  id: string;
  priceCents: number;
  bonusCents: number;
  tag: string | null;
};

const packages: CreditPackage[] = [
  {
    id: "83cdac77-f8a5-4ec8-87bc-4d2f99653d9d",
    priceCents: 1_000,
    bonusCents: 0,
    tag: null,
  },
  {
    id: "d24a71d5-f8a3-42a6-bc03-82782cd86e9d",
    priceCents: 2_000,
    bonusCents: 500,
    tag: null,
  },
  {
    id: "55bfb87f-b239-44cd-90a1-2ed878899ef6",
    priceCents: 5_000,
    bonusCents: 2_000,
    tag: "Mais popular",
  },
  {
    id: "00cf8c28-d69a-424f-a3f0-83735d20824d",
    priceCents: 10_000,
    bonusCents: 5_000,
    tag: null,
  },
];

function packageMoney(cents: number) {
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

export function Current() {
  const [selectedId, setSelectedId] = useState(
    packages.find((item) => item.tag === "Mais popular")?.id ?? packages[0].id,
  );
  const selected = packages.find((item) => item.id === selectedId) ?? packages[0];

  function moveSelection(index: number, direction: number) {
    const next = (index + direction + packages.length) % packages.length;
    setSelectedId(packages[next].id);
  }

  return (
    <main className="credit-stage">
      <div className="credit-backdrop" aria-hidden="true" />
      <section
        className="credit-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="current-title"
      >
        <div className="mh cpm-head">
          <div className="cpm-head-copy">
            <h2 id="current-title">Adicionar créditos</h2>
            <p className="cpm-sub">
              Adicione créditos para dar lances nos leilões.
            </p>
          </div>
          <button className="mx" type="button" aria-label="Fechar">
            <CloseIcon />
          </button>
        </div>

        <div
          className="cpm-list"
          role="radiogroup"
          aria-label="Pacotes de créditos"
          aria-live="polite"
        >
          {packages.map((item, index) => (
            <button
              key={item.id}
              className="cpm-card"
              type="button"
              role="radio"
              aria-checked={item.id === selectedId}
              tabIndex={item.id === selectedId ? 0 : -1}
              onClick={() => setSelectedId(item.id)}
              onKeyDown={(event) => {
                if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
                event.preventDefault();
                const direction = event.key === "ArrowDown" ? 1 : -1;
                const next = (index + direction + packages.length) % packages.length;
                setSelectedId(packages[next].id);
                event.currentTarget.parentElement
                  ?.querySelectorAll<HTMLElement>('[role="radio"]')
                  [next]?.focus();
              }}
            >
              {item.tag && <span className="cpm-tag">{item.tag}</span>}
              <span className="cpm-radio" aria-hidden="true" />
              <span className="cpm-info">
                <span className="cpm-price">{packageMoney(item.priceCents)}</span>
                <span className="cpm-detail">
                  {packageMoney(item.priceCents + item.bonusCents)} em créditos
                </span>
              </span>
              {item.bonusCents > 0 && (
                <span className="cpm-bonus">
                  +{packageMoney(item.bonusCents)} de bônus
                </span>
              )}
            </button>
          ))}
        </div>

        <button className="cta cpm-continue" type="button">
          Adicionar {packageMoney(selected.priceCents)} em créditos
        </button>
        <p className="cpm-foot" aria-live="polite">
          Você recebe {packageMoney(selected.priceCents + selected.bonusCents)} em
          créditos.
        </p>
      </section>
    </main>
  );
}
