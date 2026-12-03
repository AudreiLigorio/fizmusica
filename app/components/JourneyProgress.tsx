"use client"

// Fotos não aparecem aqui de propósito: elas entram DEPOIS do pagamento, na
// área do cliente. A barra mostra só o que o cliente percorre até comprar.
//
// Desde 03/12/2026 são as MESMAS 4 etapas do rótulo "Etapa N de 4" do /criar
// (história → estilo → letra → pagamento). Antes eram Ocasião · Experiência ·
// Finalização · Aproveite, e o wizard inteiro ficava no 1: a barra dizia
// "1 Ocasião" enquanto a página dizia "Etapa 3 de 4 · Sua letra".
// `current={5}` = tudo concluído (tela de sucesso).
const STEPS = [
  { n: 1, label: "História"  },
  { n: 2, label: "Estilo"    },
  { n: 3, label: "Letra"     },
  { n: 4, label: "Pagamento" },
] as const

type JourneyStep = 1 | 2 | 3 | 4 | 5

export default function JourneyProgress({ current }: { current: JourneyStep }) {
  return (
    <div className="flex items-start justify-center py-4 px-3">
      {STEPS.map((step, i) => {
        const done   = step.n < current
        const active = step.n === current

        return (
          <div key={step.n} className="flex items-start">
            {/* Step */}
            <div className="flex flex-col items-center" style={{ minWidth: 46 }}>
              <div className={`w-7 h-7 rounded-full flex items-center justify-center text-[13px] font-semibold transition-all ${
                done   ? "text-white" :
                active ? "text-white animate-pulse-ring" :
                         "border border-white/12 bg-white/[0.03] text-white/30"
              }`} style={done || active ? { background: "var(--pink)" } : undefined}>
                {done ? (
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M20 6 9 17l-5-5" />
                  </svg>
                ) : step.n}
              </div>
              <span className={`text-[13px] mt-2 text-center leading-tight transition-all ${
                active ? "font-semibold text-white" :
                done   ? "font-medium text-white/55" :
                         "text-white/30"
              }`} style={{ maxWidth: 52 }}>
                {step.label}
              </span>
            </div>

            {/* Conector */}
            {i < STEPS.length - 1 && (
              <div className="h-[2px] mt-[13px] mx-1 rounded-full transition-all" style={{
                minWidth: 24,
                flex: 1,
                background: done ? "var(--pink)" : "rgba(255,255,255,0.08)"
              }} />
            )}
          </div>
        )
      })}
    </div>
  )
}
