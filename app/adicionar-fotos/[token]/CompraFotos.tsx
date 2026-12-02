"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import VerComoFica from "@/app/produtos/VerComoFica"
import type { OpcaoDeFotos } from "@/lib/fotosUpgrade"

const brl = (v: number) => v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })

// Duas opções lado a lado (migração 082): Fotos e Fotos Premium. Cada cartão
// tem o próprio botão de compra — quem é menos digital entende "este aqui"
// melhor do que "marque e depois confirme".
//
// O que o cartão promete é só o que a música GANHA: se o plano dela já tem
// QR Code, o QR não aparece como vantagem do premium.
export default function CompraFotos(props: {
  token: string
  nome: string
  musica: string | null
  opcoes: OpcaoDeFotos[]
  sincronizada: boolean
  jaTemQrcode: boolean
  jaTemRevisao: boolean
}) {
  const router = useRouter()
  const [previa, setPrevia] = useState<OpcaoDeFotos | null>(null)
  const [comprando, setComprando] = useState<string | null>(null)
  const [erro, setErro] = useState("")

  async function comprar(opcao: OpcaoDeFotos) {
    if (comprando) return
    setComprando(opcao.id); setErro("")
    try {
      const res = await fetch("/api/orders/adicionar-fotos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: props.token, produto: opcao.id }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok || !d.orderId) { setErro(d.error ?? "Não foi possível iniciar a compra."); setComprando(null); return }
      const qs = new URLSearchParams({
        orderId: d.orderId, productId: d.productId, productName: d.productName, price: String(d.price),
      })
      router.push(`/checkout?${qs}`)
    } catch {
      setErro("Falha de conexão. Tente de novo.")
      setComprando(null)
    }
  }

  const itens = (o: OpcaoDeFotos) => [
    `Até ${o.fotos} fotos no player, na ordem que você escolher`,
    ...(o.qrcode && !props.jaTemQrcode ? ["Cartão com QR Code pra entregar"] : []),
    ...(o.revisao && !props.jaTemRevisao ? ["Pedir para refazer a música, se não gostar"] : []),
    "Troque, tire ou reordene as fotos quando quiser",
  ]
  const varias = props.opcoes.length > 1

  return (
    <div>
      <div className="text-center mb-6">
        <div className="text-5xl mb-3">📸</div>
        <h1 className="text-[26px] font-bold leading-tight">
          {props.nome ? `${props.nome}, coloque` : "Coloque"} as fotos de vocês na música
        </h1>
        {props.musica && <p className="text-pink-300 text-[15px] mt-2">“{props.musica}”</p>}
        <p className="text-white/65 text-[15px] leading-relaxed mt-3">
          No lugar da capa, as suas fotos passam no player enquanto a música toca. No mesmo link — quem já recebeu vê as fotos na próxima vez que abrir.
        </p>
      </div>

      <div className="space-y-4">
        {props.opcoes.map((o) => {
          const destaque = varias && o.premium
          return (
            <div
              key={o.id}
              className={`relative rounded-2xl border p-4 ${destaque ? "border-pink-500/60 bg-pink-500/[0.07]" : "border-white/10 bg-white/[0.04]"}`}
            >
              {destaque && (
                <span className="absolute -top-2.5 left-4 text-[11px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full text-white"
                      style={{ background: "linear-gradient(135deg,#f0196b,#d946ef)" }}>
                  Mais completa
                </span>
              )}
              <div className="flex items-baseline justify-between gap-3 mb-3">
                <h2 className="text-[17px] font-bold">{o.premium ? "Fotos Premium" : "Fotos"}</h2>
                <p className="text-[20px] font-bold text-pink-300 whitespace-nowrap">R$ {brl(o.preco)}</p>
              </div>
              <ul className="space-y-1.5 mb-4">
                {itens(o).map((t) => (
                  <li key={t} className="flex gap-2 text-[15px] text-white/85">
                    <span aria-hidden="true" className="text-green-400">✓</span>
                    <span>{t}</span>
                  </li>
                ))}
              </ul>
              <button
                onClick={() => comprar(o)}
                disabled={!!comprando}
                className={`w-full py-3.5 rounded-2xl text-[15px] font-bold disabled:opacity-60 ${destaque || !varias ? "text-white shadow-lg" : "text-pink-100 border border-pink-500/50"}`}
                style={destaque || !varias ? { background: "linear-gradient(135deg,#f0196b,#d946ef)" } : undefined}
              >
                {comprando === o.id ? "Abrindo…" : `Quero ${o.premium ? "a Premium" : "esta"} — R$ ${brl(o.preco)}`}
              </button>
              <button
                onClick={() => setPrevia(o)}
                className="w-full mt-2 py-2 text-[14px] font-semibold text-pink-200/90"
              >
                ▶ Ver como fica
              </button>
            </div>
          )
        })}
      </div>

      <p className="text-[13px] text-white/45 text-center mt-3">Pagamento único, no PIX ou no cartão. Tem cupom? Use na próxima tela.</p>
      {erro && <p className="text-sm text-red-300 bg-red-500/10 border border-red-500/20 rounded-xl px-4 py-3 mt-3 text-center">{erro}</p>}

      <p className="text-[13px] text-white/40 text-center mt-6 leading-relaxed">
        Compra à parte da sua música, conforme os{" "}
        <Link href="/legal/termos-de-uso" className="underline">Termos de Uso</Link> e a{" "}
        <Link href="/legal/reembolso-e-cancelamento" className="underline">Política de Reembolso</Link>.
      </p>

      {previa && (
        <VerComoFica
          plano={{
            id: previa.id,
            name: previa.nome,
            photo_limit: previa.fotos,
            feat_lyrics_sync: props.sincronizada,
            feat_qrcode: props.jaTemQrcode || previa.qrcode,
            feat_revision: props.jaTemRevisao || previa.revisao,
          }}
          selecionado={false}
          titulo={previa.premium ? "Como fica a Premium" : "Como fica com fotos"}
          textoBotao={`Quero ${previa.premium ? "a Premium" : "esta"} — R$ ${brl(previa.preco)}`}
          rodape="Exemplo com a música de outra pessoa. Na sua, passam as suas fotos."
          onEscolher={() => comprar(previa)}
          onFechar={() => setPrevia(null)}
        />
      )}
    </div>
  )
}
