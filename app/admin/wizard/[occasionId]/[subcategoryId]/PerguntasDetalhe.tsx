"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"

// "Só mais uma pergunta" (migração 083, 03/12/2026): quando a história vem
// curta, o wizard mostra UMA pergunta desta lista, escolhida pela IA. Ela não
// escreve mais a pergunta — antes escrevia, e saíam toscas. Lista vazia = sem
// pergunta extra nesta subcategoria.
export default function PerguntasDetalhe({ subcategoryId, inicial }: { subcategoryId: string; inicial: string[] }) {
  const router = useRouter()
  const [texto, setTexto] = useState(inicial.join("\n"))
  const [salvando, setSalvando] = useState(false)
  const [msg, setMsg] = useState("")

  const linhas = texto.split("\n").map((x) => x.trim()).filter(Boolean)
  const mudou = linhas.join("\n") !== inicial.join("\n")

  async function salvar() {
    setMsg("")
    const curta = linhas.find((l) => l.length < 3)
    const longa = linhas.find((l) => l.length > 160)
    if (curta || longa) { setMsg(longa ? "Cada pergunta pode ter até 160 caracteres." : "Pergunta curta demais."); return }
    if (linhas.length > 12) { setMsg("No máximo 12 perguntas."); return }
    setSalvando(true)
    const res = await fetch(`/api/admin/wizard/subcategorias/${subcategoryId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ perguntas_detalhe: linhas.map((l) => (l.endsWith("?") || l.endsWith(":") || l.endsWith("…") ? l : `${l}?`)) }),
    })
    const d = await res.json().catch(() => ({}))
    setSalvando(false)
    if (!res.ok) { setMsg(d.error ?? "Não foi possível salvar."); return }
    setMsg("✓ Salvo. Vale para as próximas histórias (até 5 min para atualizar).")
    router.refresh()
  }

  return (
    <section className="mb-10 bg-black/40 border border-pink-500/25 rounded-2xl p-5">
      <h2 className="text-lg font-bold">“Só mais uma pergunta”</h2>
      <p className="text-sm text-gray-400 mt-1 mb-3 leading-relaxed">
        Quando a história vem curta, o cliente vê <strong className="text-gray-200">uma</strong> destas perguntas antes do estilo.
        A IA só escolhe qual (a que mais falta na história) ou decide não perguntar — nunca escreve outra.
        Uma por linha. Lista vazia = sem pergunta extra nesta subcategoria.
      </p>
      <textarea
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
        rows={Math.max(4, linhas.length + 1)}
        placeholder={"Como foi o momento em que vocês descobriram?\nQual mania dela faz você sorrir?"}
        className="w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2 text-sm leading-relaxed outline-none focus:border-pink-500"
      />
      <div className="flex items-center justify-between gap-3 mt-3">
        <p className={`text-xs ${msg.startsWith("✓") ? "text-green-400" : "text-red-400"}`}>{msg}</p>
        <button onClick={salvar} disabled={salvando || !mudou}
          className="text-sm bg-pink-500 hover:bg-pink-600 disabled:opacity-40 px-5 py-2 rounded-xl font-semibold transition-all">
          {salvando ? "Salvando…" : "Salvar perguntas"}
        </button>
      </div>
    </section>
  )
}
