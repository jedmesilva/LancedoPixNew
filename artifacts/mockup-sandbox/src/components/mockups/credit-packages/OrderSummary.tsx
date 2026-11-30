import { useRef, useState, type KeyboardEvent } from "react";
import "./_group.css";
import "./OrderSummary.css";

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
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}

export function OrderSummary() {
  const [selectedId, setSelectedId] = useState("pack-50");
  const [simulationStarted, setSimulationStarted] = useState(false);
  const [isOpen, setIsOpen] = useState(true);
  const radioRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const selected = packages.find((item) => item.id === selectedId) ?? packages[2];
  const totalCents = selected.priceCents + selected.bonusCents;

  function handleRadioKeyDown(
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) {
    if (!["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight"].includes(event.key)) {
      return;
    }
    event.preventDefault();
    const direction = event.key === "ArrowUp" || event.key === "ArrowLeft" ? -1 : 1;
    const nextIndex = (index + direction + packages.length) % packages.length;
    const nextPackage = packages[nextIndex];
    setSelectedId(nextPackage.id);
    setSimulationStarted(false);
    radioRefs.current[nextIndex]?.focus();
  }

  return (
    <main className="os-stage">
      <div className="os-atmosphere" aria-hidden="true" />
      {isOpen ? (
        <section
          className="os-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="os-title"
        >
          <header className="os-header">
            <div>
              <p className="os-kicker"><span /> RECARGA DA CARTEIRA</p>
              <h1 id="os-title">Adicionar créditos</h1>
              <p className="os-subtitle">Escolha o valor. Confira o resumo. Pronto.</p>
            </div>
            <button
              className="os-close"
              type="button"
              aria-label="Fechar"
              onClick={() => setIsOpen(false)}
            >
              <CloseIcon />
            </button>
          </header>

          <div className="os-flow">
            <div className="os-choice">
              <div className="os-section-heading">
                <span className="os-step">01</span>
                <div>
                  <h2>Escolha um pacote</h2>
                  <p>Um toque para selecionar</p>
                </div>
              </div>
              <div
                className="os-packages"
                role="radiogroup"
                aria-label="Pacotes de créditos"
              >
                {packages.map((item, index) => {
                  const isSelected = selected.id === item.id;
                  const received = item.priceCents + item.bonusCents;
                  return (
                    <button
                      key={item.id}
                      ref={(element) => {
                        radioRefs.current[index] = element;
                      }}
                      className="os-package"
                      type="button"
                      role="radio"
                      aria-checked={isSelected}
                      tabIndex={isSelected ? 0 : -1}
                      onClick={() => {
                        setSelectedId(item.id);
                        setSimulationStarted(false);
                      }}
                      onKeyDown={(event) => handleRadioKeyDown(event, index)}
                    >
                      <span className="os-package-topline">
                        {item.tag ? (
                          <span className="os-popular">{item.tag}</span>
                        ) : (
                          <span className="os-pay-label">VOCÊ PAGA</span>
                        )}
                        <span className="os-radio" aria-hidden="true" />
                      </span>
                      <span className="os-price">{money(item.priceCents)}</span>
                      <span className="os-receive">
                        <span>Recebe</span>
                        <strong>{money(received)}</strong>
                      </span>
                      <span className={item.bonusCents > 0 ? "os-bonus" : "os-no-bonus"}>
                        {item.bonusCents > 0
                          ? `+${money(item.bonusCents)} de bônus`
                          : "Sem bônus"}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <aside className="os-summary" aria-live="polite" aria-atomic="true">
              <div className="os-summary-top">
                <div className="os-section-heading os-summary-heading">
                  <span className="os-step os-step-inverse">02</span>
                  <div>
                    <h2>Resumo do pedido</h2>
                    <p>Pacote de créditos</p>
                  </div>
                </div>
                <span className="os-summary-mark" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none">
                    <path d="M5 12.5 9.2 17 19 7" />
                  </svg>
                </span>
              </div>

              <dl className="os-breakdown">
                <div className="os-breakdown-row">
                  <dt>Valor pago</dt>
                  <dd>{money(selected.priceCents)}</dd>
                </div>
                <div className="os-breakdown-row">
                  <dt>Bônus</dt>
                  <dd className={selected.bonusCents > 0 ? "os-value-bonus" : ""}>
                    {selected.bonusCents > 0 ? `+${money(selected.bonusCents)}` : "—"}
                  </dd>
                </div>
                <div className="os-total-row">
                  <dt>Total em créditos</dt>
                  <dd>{money(totalCents)}</dd>
                </div>
              </dl>

              {simulationStarted ? (
                <div className="os-sim-result" role="status">
                  <strong>Etapa seguinte simulada</strong>
                  <span>Nenhum Pix será gerado e nenhuma cobrança ou transferência acontecerá.</span>
                  <button type="button" onClick={() => setSimulationStarted(false)}>
                    Voltar aos pacotes
                  </button>
                </div>
              ) : (
                <>
                  <button
                    className="os-continue"
                    type="button"
                    onClick={() => setSimulationStarted(true)}
                  >
                    <span>Continuar · {money(selected.priceCents)}</span>
                    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                      <path d="M5 12h13M13 6l6 6-6 6" />
                    </svg>
                  </button>
                  <p className="os-simulation-note">
                    Continuação simulada. Nenhuma cobrança será feita.
                  </p>
                </>
              )}
            </aside>
          </div>
        </section>
      ) : (
        <button className="os-reopen" type="button" onClick={() => setIsOpen(true)}>
          Adicionar créditos
        </button>
      )}
    </main>
  );
}
