"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { track } from "@/lib/track"
import type { SecaoLetra } from "@/lib/composer/refrao"

// ── Revelação da letra no passo 5 do wizard (30/11/2026) ──
//
// O momento em que a pessoa decide comprar. Antes era um "resumo": título
// frio, três barrinhas cinza durante a espera e o refrão num quadro com o
// resto borrado. Dos 7 que viram o refrão pelo anúncio pamela-v4, 2 chegaram
// ao pagamento. Decisão do Audrei: transformar em celebração e abrir a LETRA
// INTEIRA (não só o refrão).
//
// Três atos:
//   1. <ComposicaoSuspense>: enquanto a IA escreve (5-10s), coração pulsando
//      e frases com o nome de quem recebe — a espera vira expectativa.
//   2. <RevelacaoLetra>: uma chuva curta de confete e corações (uma vez só),
//      título com o nome e a letra aparecendo linha a linha, refrão em
//      destaque, nome de quem recebe em rosa.
//   3. Frases do "imagina tocando" + preço de entrada, logo antes do botão.
//
// LIMITE DE VERDADE (não remover): antes de pagar NÃO existe música, só a
// letra. Nada aqui pode dizer ou sugerir "ouça a sua música" — ver a memória
// do criativo de anúncio. "Fica pronta em minutos" é a mesma promessa que já
// estava nesta tela.
//
// SEM `filter: blur` na entrada das linhas (02/12/2026). No Safari do iPhone
// algumas linhas ficavam BORRADAS para sempre depois da animação — a pessoa
// via parte da própria letra embaçada, como se estivesse escondida de
// propósito (era o que a tela antiga fazia). Opacidade + deslize bastam.
//
// Copiar a letra antes de pagar: seleção, menu de copiar e Ctrl+C ficam
// desligados no quadro da letra. É só um freio — print de tela continua
// possível e não há como impedir —, mas tira o "copiar e colar" fácil.
//
// Movimento: só CSS, sem biblioteca. Quem pediu ao sistema menos animação
// (prefers-reduced-motion) vê tudo parado e a letra inteira de uma vez.

// Destaca o nome de quem recebe a música dentro da letra, como no anúncio:
// ver o nome de quem ama dentro da letra é o que mais prende. Só destaca o que
// estiver ESCRITO na letra — música própria não tem nome, e a IA às vezes não
// usa. Nome composto ("Vovó Lúcia") destaca cada parte que aparecer.
const LIGA_NOME = new Set(["de", "da", "do", "das", "dos", "e"])
export function letraComNome(letra: string, nome: string): React.ReactNode {
  const partes = nome.trim().split(/\s+/).filter((p) => p.length >= 3 && !LIGA_NOME.has(p.toLowerCase()))
  if (!partes.length) return letra
  const esc = partes.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).sort((a, b) => b.length - a.length)
  const re = new RegExp(`(?<![\\p{L}])(${esc.join("|")})(?![\\p{L}])`, "giu")
  const out: React.ReactNode[] = []
  let ultimo = 0
  for (const m of letra.matchAll(re)) {
    const i = m.index ?? 0
    if (i > ultimo) out.push(letra.slice(ultimo, i))
    out.push(<strong key={i} className="text-pink-400 font-bold">{m[0]}</strong>)
    ultimo = i + m[0].length
  }
  if (!out.length) return letra
  if (ultimo < letra.length) out.push(letra.slice(ultimo))
  return out
}

const primeiroNome = (nome: string) => nome.trim().split(/\s+/)[0] ?? ""

const CSS = `
@keyframes fm-rv-pulsa { 0%,100% { transform: scale(1); } 50% { transform: scale(1.14); } }
@keyframes fm-rv-anel { 0% { transform: scale(.6); opacity: .55; } 100% { transform: scale(1.9); opacity: 0; } }
@keyframes fm-rv-frase { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
@keyframes fm-rv-linha { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
@keyframes fm-rv-titulo { from { opacity: 0; transform: scale(.94); } to { opacity: 1; transform: none; } }
@keyframes fm-rv-cai { 0% { transform: translate3d(0,-12vh,0) rotate(0); opacity: 1; } 85% { opacity: 1; } 100% { transform: translate3d(var(--dx),105vh,0) rotate(var(--rot)); opacity: 0; } }
@keyframes fm-rv-sobe { 0% { transform: translate3d(0,0,0) scale(.4); opacity: 0; } 15% { opacity: 1; } 100% { transform: translate3d(var(--dx),-70vh,0) scale(1.1); opacity: 0; } }
.fm-rv-espera { background: radial-gradient(circle at 50% 35%, rgba(240,25,107,0.18), rgba(217,70,239,0.05) 60%, transparent); }
.fm-rv-coracao { animation: fm-rv-pulsa 1.1s ease-in-out infinite; }
.fm-rv-anel { animation: fm-rv-anel 1.6s ease-out infinite; }
.fm-rv-frase { animation: fm-rv-frase .45s ease-out both; }
.fm-rv-titulo { animation: fm-rv-titulo .6s cubic-bezier(.2,.9,.3,1.2) both; }
.fm-rv-linha { animation: fm-rv-linha .55s ease-out both; }
.fm-rv-confete { position: absolute; top: 0; animation: fm-rv-cai var(--dur) cubic-bezier(.25,.6,.45,1) var(--delay) both; }
.fm-rv-flutua { position: absolute; bottom: 0; animation: fm-rv-sobe var(--dur) ease-out var(--delay) both; }
@media (prefers-reduced-motion: reduce) {
  .fm-rv-coracao, .fm-rv-anel, .fm-rv-frase, .fm-rv-titulo, .fm-rv-linha { animation: none !important; }
  .fm-rv-festa { display: none !important; }
}
`

/* ───────────── Ato 1: enquanto a IA escreve ───────────── */

export function ComposicaoSuspense({ nome }: { nome: string }) {
  const n = primeiroNome(nome)
  const frases = useMemo(
    () => [
      n ? `Lendo a história de vocês…` : "Lendo a sua história…",
      n ? `Procurando a rima perfeita pra ${n}…` : "Procurando a rima perfeita…",
      "Escrevendo o refrão…",
      "Está ficando lindo…",
    ],
    [n]
  )
  const [i, setI] = useState(0)
  useEffect(() => {
    const t = setInterval(() => setI((x) => Math.min(x + 1, frases.length - 1)), 2600)
    return () => clearInterval(t)
  }, [frases.length])

  return (
    // Fundo na classe fm-rv-espera, NUNCA em style inline: o tema claro
    // esconde (display:none) todo elemento com "radial-gradient" no style —
    // a regra é pros brilhos decorativos do fundo escuro (globals.css) — e
    // levava junto este quadro inteiro. A tela da letra ficava vazia enquanto
    // a IA escrevia (Audrei, 03/12/2026).
    <div className="fm-rv-espera rounded-3xl px-5 py-10 mb-5 text-center relative overflow-hidden"
         style={{ border: "1px solid rgba(240,25,107,0.28)" }}>
      <style>{CSS}</style>
      <div className="relative mx-auto mb-6 w-20 h-20 flex items-center justify-center">
        <span className="fm-rv-anel absolute inset-0 rounded-full" style={{ border: "2px solid rgba(240,25,107,0.6)" }} />
        <span className="fm-rv-anel absolute inset-0 rounded-full" style={{ border: "2px solid rgba(217,70,239,0.5)", animationDelay: ".8s" }} />
        <span className="fm-rv-coracao text-5xl" aria-hidden="true">💗</span>
      </div>
      <p className="text-lg font-bold text-white">Compondo a sua música</p>
      <p key={i} className="fm-rv-frase text-[15px] text-white/65 mt-1.5 min-h-[24px]" aria-live="polite">{frases[i]}</p>
    </div>
  )
}

/* ───────────── Ato 2: a festa (uma vez só) ───────────── */

// Pseudoaleatório determinístico: Math.random no render quebra a hidratação e
// a regra de pureza do lint. O índice basta pra espalhar.
const r = (i: number, k: number) => {
  const x = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453
  return x - Math.floor(x)
}
const CORES = ["#f0196b", "#d946ef", "#facc15", "#ffffff", "#fb7185", "#a855f7"]

function Festa() {
  const [viva, setViva] = useState(true)
  useEffect(() => {
    const t = setTimeout(() => setViva(false), 4200)
    return () => clearTimeout(t)
  }, [])
  if (!viva) return null
  return (
    <div aria-hidden="true" className="fm-rv-festa pointer-events-none fixed inset-0 z-[60] overflow-hidden">
      {Array.from({ length: 34 }, (_, i) => {
        const w = 6 + r(i, 1) * 6
        return (
          <span key={`c${i}`} className="fm-rv-confete"
                style={{
                  left: `${r(i, 2) * 100}%`, width: w, height: w * (r(i, 3) > 0.5 ? 0.45 : 1),
                  background: CORES[i % CORES.length], borderRadius: r(i, 4) > 0.6 ? "999px" : "2px",
                  ["--dx" as string]: `${(r(i, 5) - 0.5) * 120}px`, ["--rot" as string]: `${(r(i, 6) - 0.5) * 900}deg`,
                  ["--dur" as string]: `${2.2 + r(i, 7) * 1.3}s`, ["--delay" as string]: `${r(i, 8) * 0.5}s`,
                }} />
        )
      })}
      {Array.from({ length: 12 }, (_, i) => (
        <span key={`h${i}`} className="fm-rv-flutua"
              style={{
                left: `${8 + r(i, 9) * 84}%`, fontSize: 18 + r(i, 10) * 16,
                ["--dx" as string]: `${(r(i, 11) - 0.5) * 80}px`,
                ["--dur" as string]: `${2.4 + r(i, 12) * 1.2}s`, ["--delay" as string]: `${0.15 + r(i, 13) * 0.6}s`,
              }}>
          {["💗", "💖", "✨", "🎵"][i % 4]}
        </span>
      ))}
    </div>
  )
}

/* ───────────── Atos 2 e 3: a letra e o "imagina" ───────────── */

export function RevelacaoLetra({
  secoes,
  refrao,
  nome,
  precoMinimo,
}: {
  secoes: SecaoLetra[]
  /** Fallback: letra que não pôde ser separada em seções. */
  refrao: string
  nome: string
  precoMinimo: number | null
}) {
  const n = primeiroNome(nome)

  // Refrão que se repete igual aparece por inteiro só da 1ª vez; nas outras
  // vira uma linha "♪ Refrão (repete)". A letra tem 30-40 linhas e o refrão
  // costuma voltar 3 vezes — sem isso a tela ficava longa e repetitiva.
  const blocos = useMemo(() => {
    const lista = secoes.length ? secoes : [{ rotulo: "Refrão", refrao: true, estrofes: [refrao.split("\n")] }]
    const vistos = new Set<string>()
    return lista.map((s) => {
      const chave = s.estrofes.map((e) => e.join("\n")).join("\n\n")
      const repete = s.refrao && vistos.has(chave)
      if (s.refrao) vistos.add(chave)
      return { ...s, repete }
    })
  }, [secoes, refrao])

  // Atraso da animação por linha: corrido na ordem da letra, com teto, pra
  // quem rola rápido não encontrar linha ainda invisível lá embaixo.
  let ordem = 0
  const atraso = () => `${Math.min(0.4 + ordem++ * 0.07, 2.2)}s`

  const frases = useMemo(
    () => [
      n ? `Imagina ${n} ouvindo isso pela primeira vez 💗` : "Imagina essa letra tocando no seu fone 🎧",
      "Agora com melodia, voz e produção de verdade 🎶",
      "Fica pronta em minutos depois do pagamento ✨",
    ],
    [n]
  )
  const [f, setF] = useState(0)
  useEffect(() => {
    const t = setInterval(() => setF((x) => (x + 1) % frases.length), 3400)
    return () => clearInterval(t)
  }, [frases.length])

  // Leu até o fim? Sinal pro admin de que a letra prende (não é degrau do
  // funil: o degrau continua sendo `previa_letra:revelada`).
  const fimRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = fimRef.current
    if (!el || typeof IntersectionObserver === "undefined") return
    const io = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting)) { track("previa_letra", "leu_tudo"); io.disconnect() }
    }, { threshold: 0.6 })
    io.observe(el)
    return () => io.disconnect()
  }, [])

  return (
    <div className="mb-5">
      <style>{CSS}</style>
      <Festa />

      <div className="fm-rv-titulo text-center mb-5">
        <p className="text-[13px] font-bold uppercase tracking-[0.18em] text-pink-400 mb-1.5">✨ A letra ficou pronta ✨</p>
        <h2 className="text-[26px] leading-tight font-extrabold text-white">
          {n ? <>A música pra <span className="text-pink-400">{n}</span> começou a nascer</> : "A sua música começou a nascer"}
        </h2>
        <p className="text-sm text-white/55 mt-2">Escrita agora, a partir da história que você contou.</p>
      </div>

      <div className="rounded-3xl px-5 py-6 select-none"
           onCopy={(e) => e.preventDefault()}
           onCut={(e) => e.preventDefault()}
           onContextMenu={(e) => e.preventDefault()}
           onDragStart={(e) => e.preventDefault()}
           style={{ background: "linear-gradient(180deg, rgba(240,25,107,0.10), rgba(217,70,239,0.04))", border: "1px solid rgba(240,25,107,0.32)", boxShadow: "0 0 40px rgba(236,72,153,0.14)", WebkitUserSelect: "none", WebkitTouchCallout: "none" }}>
        {blocos.map((s, si) => {
          if (s.repete) {
            return (
              <p key={si} className="fm-rv-linha text-[13px] font-semibold text-pink-300/80 my-5" style={{ animationDelay: atraso() }}>
                ♪ Refrão (repete)
              </p>
            )
          }
          return (
            <div key={si}
                 className={s.refrao ? "rounded-2xl px-4 py-3.5 my-4 -mx-1" : "my-4"}
                 style={s.refrao ? { background: "rgba(240,25,107,0.12)", border: "1px solid rgba(240,25,107,0.35)", boxShadow: "0 0 24px rgba(240,25,107,0.18)" } : undefined}>
              {s.rotulo && (
                <p className={`fm-rv-linha text-[11px] font-bold uppercase tracking-widest mb-2 ${s.refrao ? "text-pink-400" : "text-white/40"}`}
                   style={{ animationDelay: atraso() }}>
                  {s.refrao ? "♪ " : ""}{s.rotulo}
                </p>
              )}
              {s.estrofes.map((e, ei) => (
                <div key={ei} className={ei > 0 ? "mt-3" : ""}>
                  {e.map((linha, li) => (
                    <p key={li}
                       className={`fm-rv-linha ${s.refrao ? "text-[17px] font-bold text-white" : "text-[16px] font-medium text-white/85"}`}
                       style={{ lineHeight: 1.65, animationDelay: atraso() }}>
                      {letraComNome(linha, nome)}
                    </p>
                  ))}
                </div>
              ))}
            </div>
          )
        })}
        <div ref={fimRef} className="h-px" />
      </div>

      {/* Ato 3 — "imagina tocando". Promessa de verdade: a letra é o que
          existe agora; a música é feita depois do pagamento. */}
      <div className="text-center mt-6">
        <p key={f} className="fm-rv-frase text-[17px] font-bold text-white leading-snug min-h-[48px] flex items-center justify-center px-2">
          {frases[f]}
        </p>
        <p className="text-sm text-white/60 mt-2 leading-relaxed">
          {/* Sem "você ainda pode pedir ajustes": só o Premium tem ajustes
              inclusos (feat_revision), e a frase prometia a todos. Os
              planos, com o que cada um leva, vêm logo abaixo. */}
          {precoMinimo ? <>A partir de <strong className="text-white">R$ {precoMinimo.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}</strong>. </> : null}
          Escolha abaixo como quer a sua música.
        </p>
      </div>
    </div>
  )
}
