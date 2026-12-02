"use client"

import { useEffect, useState } from "react"
import MicButton from "../components/MicButton"
import type { WizardOccasion } from "@/lib/wizard"

// ── "Me ajude a contar a história" (02/12/2026) ──
//
// Desde a fase 2 do funil em 4 telas, TODO mundo começa no campo aberto
// ("Para quem é a música?" + a história). Quem não sabe por onde começar toca
// neste botão e o caminho guiado de sempre (tema → subtema → perguntas do
// admin) abre numa janela por cima, uma pergunta por vez. No fim a janela
// devolve tema, subtema e respostas para o CriarClient, que segue para o
// estilo. Os dados gravados são os mesmos de antes: `context`, `subcategory`
// e `answers` com os rótulos das perguntas do catálogo. Então a prévia, o
// pedido, a letra e o admin não mudam.
//
// `soTema`: usado pelo "Trocar" da ocasião quando a pessoa escreveu a
// história. Ela só troca o tema; as perguntas não aparecem, porque a
// história já está contada.

type Etapa = { tipo: "tema" } | { tipo: "sub" } | { tipo: "pergunta"; i: number } | { tipo: "nome" }

export type ResultadoAjuda = {
  context: string
  subcategory: string
  answers: Record<string, string>
  honoreeName: string
}

export default function AjudaHistoria(props: {
  temas: WizardOccasion[]
  /** Tema já sugerido (banner da home) ou escolhido antes: abre nele. */
  temaInicial?: string
  subInicial?: string
  respostasIniciais?: Record<string, string>
  honoreeName: string
  soTema?: boolean
  onConcluir: (r: ResultadoAjuda) => void
  onFechar: () => void
}) {
  const { temas } = props
  const [tema, setTema] = useState(() => (temas.some((t) => t.label === props.temaInicial) ? props.temaInicial! : ""))
  const [sub, setSub] = useState(props.subInicial ?? "")
  const [respostas, setRespostas] = useState<Record<string, string>>(props.respostasIniciais ?? {})
  const [nome, setNome] = useState(props.honoreeName)
  // Voltando do estilo (respostas já dadas), reabre na última pergunta: é de
  // onde a pessoa saiu. Com tema só sugerido (banner da home), na lista dele.
  const [etapa, setEtapa] = useState<Etapa>(() => {
    if (!tema) return { tipo: "tema" }
    const qs = temas.find((t) => t.label === tema)?.wizard_subcategories.find((s) => s.label === sub)?.wizard_questions ?? []
    const respondeu = qs.length > 0 && qs.every((q) => (props.respostasIniciais?.[q.label] ?? "").trim())
    return respondeu && !props.soTema ? { tipo: "pergunta", i: qs.length - 1 } : { tipo: "sub" }
  })
  const [erro, setErro] = useState("")
  const [interim, setInterim] = useState("")

  const temaObj = temas.find((t) => t.label === tema)
  const subObj = temaObj?.wizard_subcategories.find((s) => s.label === sub)
  const perguntasObj = subObj?.wizard_questions ?? []
  const perguntas = perguntasObj.map((q) => q.label)
  // O nome só é perguntado aqui se ainda não veio da tela de trás.
  const pedeNome = !props.soTema && props.honoreeName.trim().length < 2

  // Esc fecha; a página atrás não rola enquanto a janela está aberta.
  const { onFechar } = props
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onFechar() }
    window.addEventListener("keydown", onKey)
    const antes = document.body.style.overflow
    document.body.style.overflow = "hidden"
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = antes }
  }, [onFechar])

  // Barra de progresso: tema, subtema, cada pergunta e (se faltar) o nome.
  const total = 2 + (props.soTema ? 0 : perguntas.length || 2) + (pedeNome ? 1 : 0)
  const feito =
    etapa.tipo === "tema" ? 0 :
    etapa.tipo === "sub" ? 1 :
    etapa.tipo === "pergunta" ? 2 + etapa.i :
    total - 1
  const progresso = Math.min(100, Math.round(((feito + 0.5) / total) * 100))

  function concluir(r: Record<string, string>, nomeFinal: string) {
    props.onConcluir({ context: tema, subcategory: sub, answers: r, honoreeName: nomeFinal.trim() })
  }

  function escolherSub(label: string) {
    setErro("")
    // Outro subtema = outras perguntas: respostas antigas não servem.
    if (label !== sub) setRespostas({})
    setSub(label)
    const s = temaObj?.wizard_subcategories.find((x) => x.label === label)
    if (props.soTema) { props.onConcluir({ context: tema, subcategory: label, answers: {}, honoreeName: props.honoreeName }); return }
    if (s && s.wizard_questions.length) setEtapa({ tipo: "pergunta", i: 0 })
    else if (pedeNome) setEtapa({ tipo: "nome" })
    else props.onConcluir({ context: tema, subcategory: label, answers: {}, honoreeName: props.honoreeName })
  }

  function avancarPergunta(i: number, valorDireto?: string) {
    const q = perguntas[i]
    const obj = perguntasObj[i]
    // Escolha e campo curto (nome do bebê: "Lu") aceitam 1 caractere; texto
    // longo pede algumas palavras, como sempre pediu.
    const minimo = obj?.type === "select" || obj?.type === "text" ? 1 : 3
    const valor = valorDireto ?? respostas[q] ?? ""
    if (valor.trim().length < minimo) {
      setErro(obj?.type === "select" ? "Escolha uma das opções." : "Responda com algumas palavras para continuar.")
      return
    }
    setErro("")
    setInterim("")
    // Escolha responde e avança no mesmo toque: o estado ainda não tem a
    // resposta nova, então ela vai junto à mão.
    const atual = valorDireto !== undefined ? { ...respostas, [q]: valorDireto } : respostas
    if (i < perguntas.length - 1) setEtapa({ tipo: "pergunta", i: i + 1 })
    else if (pedeNome) setEtapa({ tipo: "nome" })
    else concluir(atual, props.honoreeName)
  }

  function voltar() {
    setErro("")
    if (etapa.tipo === "sub") setEtapa({ tipo: "tema" })
    else if (etapa.tipo === "pergunta") setEtapa(etapa.i > 0 ? { tipo: "pergunta", i: etapa.i - 1 } : { tipo: "sub" })
    else if (etapa.tipo === "nome") setEtapa(perguntas.length ? { tipo: "pergunta", i: perguntas.length - 1 } : { tipo: "sub" })
  }

  const botao = "w-full py-3.5 rounded-2xl text-base font-semibold text-white"
  const botaoEstilo = { background: "linear-gradient(135deg, #f0196b, #d946ef)", boxShadow: "0 4px 20px rgba(240,25,107,0.35)" }

  return (
    <div
      className="fixed inset-0 z-[80] flex items-end lg:items-center justify-center"
      style={{ background: "rgba(0,0,0,0.6)" }}
      onClick={props.onFechar}
      role="dialog"
      aria-modal="true"
      aria-label={props.soTema ? "Escolher a ocasião" : "Me ajude a contar a história"}
    >
      <style>{`@keyframes ah-sobe { from { transform: translateY(24px); opacity: 0 } to { transform: none; opacity: 1 } }`}</style>
      <div
        className="w-full lg:max-w-[480px] max-h-[92dvh] overflow-y-auto rounded-t-[24px] lg:rounded-[24px] px-5 pt-3 pb-6 text-white"
        style={{ background: "#07060d", border: "1px solid rgba(255,255,255,0.1)", animation: "ah-sobe .25s ease-out" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="w-10 h-1 rounded-full mx-auto mb-3 lg:hidden bg-white/20" />
        <div className="flex items-center gap-2 mb-2">
          {etapa.tipo !== "tema" ? (
            <button type="button" onClick={voltar} className="text-sm text-white/60 -ml-1 px-1 py-1">← Voltar</button>
          ) : <span className="w-1" />}
          <p className="flex-1 text-center text-[15px] font-semibold text-white/85">
            {props.soTema ? "Qual é a ocasião?" : "Me ajude a contar a história"}
          </p>
          <button type="button" onClick={props.onFechar} aria-label="Fechar" className="w-9 h-9 -mr-2 flex items-center justify-center text-white/60 text-xl">✕</button>
        </div>
        <div className="h-1.5 rounded-full bg-white/10 mb-5 overflow-hidden" aria-hidden="true">
          <div className="h-full rounded-full transition-all duration-300" style={{ width: `${progresso}%`, background: "linear-gradient(90deg, #f0196b, #d946ef)" }} />
        </div>

        {etapa.tipo === "tema" && (
          <>
            <h2 className="text-xl font-bold tracking-tight mb-1">Pra que é a música?</h2>
            <p className="text-sm text-white/60 mb-4">Escolha o que mais combina. Dá pra trocar depois.</p>
            <div className="grid grid-cols-2 gap-2">
              {temas.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => { if (t.label !== tema) { setSub(""); setRespostas({}) } setTema(t.label); setEtapa({ tipo: "sub" }) }}
                  className={`relative rounded-xl p-3 pr-7 border text-left transition-colors ${tema === t.label ? "border-pink-500 bg-pink-500/10" : "border-white/15 bg-black/30"}`}
                >
                  <span className="block text-lg leading-none mb-1.5">{t.emoji}</span>
                  <span className="block text-[15px] text-white leading-snug">{t.label}</span>
                  <span aria-hidden className="absolute right-2.5 top-1/2 -translate-y-1/2 text-pink-400 text-lg leading-none">›</span>
                </button>
              ))}
            </div>
          </>
        )}

        {etapa.tipo === "sub" && temaObj && (
          <>
            <h2 className="text-xl font-bold tracking-tight mb-4">{temaObj.emoji} {temaObj.label}</h2>
            <div className="grid gap-2">
              {temaObj.wizard_subcategories.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => escolherSub(s.label)}
                  className={`rounded-xl px-4 py-3 border text-left text-[15px] transition-colors ${sub === s.label ? "border-pink-500 bg-pink-500/10" : "border-white/15 bg-black/30"}`}
                >
                  {s.emoji} {s.label}
                </button>
              ))}
            </div>
          </>
        )}

        {etapa.tipo === "pergunta" && perguntas[etapa.i] && (
          <>
            <p className="text-sm text-pink-400 font-medium mb-2">Pergunta {etapa.i + 1} de {perguntas.length}</p>
            <label htmlFor="ajuda-resposta" className="block text-lg font-bold leading-snug mb-3">{perguntas[etapa.i]}</label>
            {(() => {
              const obj = perguntasObj[etapa.i]
              const q = perguntas[etapa.i]
              const opcoes = (obj?.opcoes ?? []).filter(Boolean)
              const setResp = (v: string) => setRespostas((r) => ({ ...r, [q]: v }))
              // Escolha (ex.: menino/menina): um toque responde e avança.
              if (obj?.type === "select" && opcoes.length) {
                return (
                  <div className="flex flex-col gap-2">
                    {opcoes.map((op) => (
                      <button key={op} type="button"
                              onClick={() => { setResp(op); avancarPergunta(etapa.i, op) }}
                              className={`rounded-xl px-4 py-3.5 border text-left text-base font-medium transition-colors ${respostas[q] === op ? "border-pink-500 bg-pink-500/10" : "border-white/15 bg-black/30"}`}>
                        {op}
                      </button>
                    ))}
                  </div>
                )
              }
              return (
                <>
            <div className="relative">
                  <textarea
                    id="ajuda-resposta"
                    key={perguntas[etapa.i]}
                    rows={obj?.type === "text" ? 2 : 4}
                    autoFocus
                    value={respostas[perguntas[etapa.i]] ?? ""}
                    onChange={(e) => { const v = e.target.value; setRespostas((r) => ({ ...r, [perguntas[etapa.i]]: v })) }}
                    placeholder="Escreva do seu jeito. Pode ser simples."
                    className="w-full bg-black/40 border border-white/10 rounded-2xl px-4 py-3 pb-14 text-base leading-relaxed outline-none focus:border-pink-500 resize-none transition-colors placeholder:text-white/35"
                  />
                  <div className="absolute bottom-3 right-3">
                    <MicButton
                      onResult={(t) => setRespostas((r) => {
                        const q = perguntas[etapa.i]
                        return { ...r, [q]: r[q] ? r[q].trimEnd() + " " + t : t }
                      })}
                      onInterim={setInterim}
                    />
                  </div>
                </div>
                {interim && <p className="text-sm text-pink-300/70 px-1 italic animate-pulse">🎤 {interim}…</p>}
                  {opcoes.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 mt-2">
                      {opcoes.map((op) => (
                        <button key={op} type="button" onClick={() => setResp(op)}
                                className="rounded-full px-3 py-1.5 text-[13px] border border-white/15 bg-black/30 text-white/80">
                          {op}
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )
            })()}
            {erro && <p role="alert" className="text-sm text-pink-300 mt-2">{erro}</p>}
            {!(perguntasObj[etapa.i]?.type === "select" && (perguntasObj[etapa.i]?.opcoes ?? []).length) && (
            <button type="button" onClick={() => avancarPergunta(etapa.i)} className={`${botao} mt-3`} style={botaoEstilo}>
              {etapa.i < perguntas.length - 1 || pedeNome ? "Continuar →" : "Pronto, escolher o estilo →"}
            </button>
            )}
          </>
        )}

        {etapa.tipo === "nome" && (
          <>
            <label htmlFor="ajuda-nome" className="block text-xl font-bold tracking-tight mb-3">Qual o nome de quem vai receber?</label>
            <input
              id="ajuda-nome"
              autoFocus
              value={nome}
              maxLength={60}
              autoComplete="off"
              onChange={(e) => setNome(e.target.value)}
              placeholder="Nome de quem vai receber"
              className="w-full bg-black/40 border-2 border-pink-500/70 rounded-2xl px-4 py-3.5 text-base outline-none focus:border-pink-500"
            />
            {erro && <p role="alert" className="text-sm text-pink-300 mt-2">{erro}</p>}
            <button
              type="button"
              onClick={() => {
                if (nome.trim().length < 2) { setErro("Escreva o nome de quem vai receber a música."); return }
                concluir(respostas, nome)
              }}
              className={`${botao} mt-3`}
              style={botaoEstilo}
            >
              Pronto, escolher o estilo →
            </button>
          </>
        )}
      </div>
    </div>
  )
}
