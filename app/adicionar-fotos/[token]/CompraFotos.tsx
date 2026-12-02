"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import VerComoFica from "@/app/produtos/VerComoFica"

const brl = (v: number) => v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export default function CompraFotos(props: {
  token: string
  nome: string
  musica: string | null
  preco: number
  fotos: number
  sincronizada: boolean
  qrcode: boolean
}) {
  const router = useRouter()
  const [previa, setPrevia] = useState(false)
  const [comprando, setComprando] = useState(false)
  const [erro, setErro] = useState("")

  async function comprar() {
    if (comprando) return
    setComprando(true); setErro("")
    try {
      const res = await fetch("/api/orders/adicionar-fotos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: props.token }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok || !d.orderId) { setErro(d.error ?? "Não foi possível iniciar a compra."); setComprando(false); return }
      const qs = new URLSearchParams({
        orderId: d.orderId, productId: d.productId, productName: d.productName, price: String(d.price),
      })
      router.push(`/checkout?${qs}`)
    } catch {
      setErro("Falha de conexão. Tente de novo.")
      setComprando(false)
    }
  }

  return (
    <div>
      <div className="text-center mb-6">
        <div className="text-5xl mb-3">📸</div>
        <h1 className="text-[26px] font-bold leading-tight">
          {props.nome ? `${props.nome}, coloque` : "Coloque"} as fotos de vocês na música
        </h1>
        {props.musica && <p className="text-pink-300 text-[15px] mt-2">“{props.musica}”</p>}
        <p className="text-white/65 text-[15px] leading-relaxed mt-3">
          No lugar da capa, as suas fotos passam no player enquanto a música toca. No mesmo link e no mesmo QR Code — quem já recebeu vê as fotos na próxima vez que abrir.
        </p>
      </div>

      <ul className="space-y-2 mb-5 rounded-2xl border border-white/10 bg-white/[0.04] p-4">
        {[
          `Até ${props.fotos} fotos, na ordem que você escolher`,
          "Troque, tire ou reordene quando quiser",
          "Vale para esta música",
        ].map((t) => (
          <li key={t} className="flex gap-2 text-[15px] text-white/85">
            <span aria-hidden="true" className="text-green-400">✓</span>
            <span>{t}</span>
          </li>
        ))}
      </ul>

      <button
        onClick={() => setPrevia(true)}
        className="w-full py-3 rounded-2xl text-[15px] font-semibold border border-pink-500/40 text-pink-200 mb-3"
      >
        ▶ Ver como fica
      </button>

      <button
        onClick={comprar}
        disabled={comprando}
        className="w-full py-4 rounded-2xl text-base font-bold text-white disabled:opacity-60 shadow-lg"
        style={{ background: "linear-gradient(135deg,#f0196b,#d946ef)" }}
      >
        {comprando ? "Abrindo…" : `Adicionar fotos — R$ ${brl(props.preco)}`}
      </button>
      <p className="text-[13px] text-white/45 text-center mt-2">Pagamento único, no PIX ou no cartão.</p>
      {erro && <p className="text-sm text-red-300 bg-red-500/10 border border-red-500/20 rounded-xl px-4 py-3 mt-3 text-center">{erro}</p>}

      <p className="text-[13px] text-white/40 text-center mt-6 leading-relaxed">
        Compra à parte da sua música, conforme os{" "}
        <Link href="/legal/termos-de-uso" className="underline">Termos de Uso</Link> e a{" "}
        <Link href="/legal/reembolso-e-cancelamento" className="underline">Política de Reembolso</Link>.
      </p>

      {previa && (
        <VerComoFica
          plano={{
            id: "upgrade-fotos",
            name: "Adicionar fotos",
            photo_limit: props.fotos,
            feat_lyrics_sync: props.sincronizada,
            feat_qrcode: props.qrcode,
            feat_revision: false,
          }}
          selecionado={false}
          titulo="Como fica com fotos"
          textoBotao={`Adicionar fotos — R$ ${brl(props.preco)}`}
          rodape="Exemplo com a música de outra pessoa. Na sua, passam as suas fotos."
          onEscolher={comprar}
          onFechar={() => setPrevia(false)}
        />
      )}
    </div>
  )
}
