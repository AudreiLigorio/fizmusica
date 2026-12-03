"use client"

import { useEffect, useState } from "react"
import { createPortal } from "react-dom"
import FotosPanel from "./FotosPanel"
import { supabase } from "@/lib/supabase"
import type { PlanFeatures } from "@/lib/planFeatures"

type Track = { audioId: string; audioUrl: string; imageUrl: string | null; title: string | null; duration: number | null }

/** Oferta de "Adicionar fotos" para plano sem fotos (ver lib/fotosUpgrade). */
export type OfertaFotos = { preco: number; fotos: number; aPartirDe: boolean }
/** Pacote de créditos ativo, oferecido na música sem fotos (03/12/2026). */
export type OfertaPacote = { id: string; preco: number; creditos: number }

const brl = (v: number) => v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const GRADIENTE = "linear-gradient(135deg, #f0196b, #d946ef)"

// ── Música entregue, numa tela só (02/12/2026) ──
//
// Antes eram abas — Música, Fotos, QR Code e Player —, e aba esconde coisa:
// o Baixar MP3 morava numa aba e o pessoal não achava (acabou repetido em
// duas), e quase ninguém entrava na aba Fotos (precisou da etiqueta "falta
// isso"). Decisão do Audrei: tudo em sequência, sem botões de navegação,
// "para a pessoa não se perder".
//
// A ordem é a do que a pessoa FAZ, com passos numerados no lugar das abas:
//   1. Ouça e escolha  — a versão principal (e as outras, pra trocar)
//   2. Suas fotos      — RESUMO (miniaturas + contagem); o gerenciador abre
//                        numa janela. Sem isso, as 25 fotos do Premium viravam
//                        um corredor e empurravam o Baixar lá pra baixo.
//                        Vem ANTES do player porque o player mostra as fotos.
//   3. Veja e mande    — player, baixar e compartilhar
//   4. Faça a surpresa — QR Code (só em plano com QR), o desfecho
// e por último, separado, o "pedir para refazer".
//
// Plano sem fotos (Essencial): no lugar do passo das fotos entra a OFERTA de
// colocar fotos, com destaque (Audrei: o link antigo era "muito pobre").
export default function VersoesEntregues({
  orderId,
  tracks,
  principalUrl,
  slug,
  photoToken,
  features,
  canRevise,
  linkAtivo = true,
  linkPrazoDias = null,
  ofertaFotos = null,
  ofertaPacote = null,
  onQr,
  onNaoGostei,
  onChanged,
}: {
  orderId: string
  tracks: Track[]
  principalUrl: string | null
  slug: string | null
  photoToken?: string | null
  photoCount?: number
  // Recursos do plano contratado: o que não estiver incluído não aparece.
  features: PlanFeatures
  canRevise?: boolean
  // false = link público vencido pelo expurgo. Ouvir e baixar continuam; QR e
  // compartilhar somem, senão o cliente divulgaria um endereço quebrado.
  linkAtivo?: boolean
  // Prazo configurado (dias). Vai no aviso pra o cliente conferir contra o
  // que contratou, em vez de só ver "expirou" sem referência.
  linkPrazoDias?: number | null
  ofertaFotos?: OfertaFotos | null
  ofertaPacote?: OfertaPacote | null
  onQr: () => void
  onNaoGostei?: () => void
  onChanged?: () => void
}) {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState("")
  const [verOutra, setVerOutra] = useState(false)
  const [copied, setCopied] = useState(false)

  const principal  = tracks.find((t) => principalUrl && t.audioUrl === principalUrl) ?? tracks[0]
  const outras     = tracks.filter((t) => t !== principal)
  const publicUrl  = slug ? `https://fizmusica.com.br/m/${slug}` : ""
  const waUrl      = `https://wa.me/?text=${encodeURIComponent(`Ouça a música que eu fiz pra você 🎵 ${publicUrl}`)}`
  const principalIndex = tracks.indexOf(principal)

  // Fotos somem junto com o link: o expurgo apaga os arquivos no mesmo
  // evento, e sem o player público não há mais onde elas apareceriam.
  const temPassoFotos = features.fotos > 0 && linkAtivo
  const temPassoQr    = features.qrcode && linkAtivo
  const ofereceFotos  = features.fotos === 0 && linkAtivo && !!photoToken
  const nFotos  = 2
  const nMandar = temPassoFotos ? 3 : 2
  const nQr     = nMandar + 1

  async function tornarPrincipal(audioId: string) {
    setBusy(audioId); setError("")
    try {
      const res = await fetch(`/api/orders/${orderId}/musica/escolher`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ audioId }),
      })
      const d = await res.json()
      if (!d.ok) { setError(d.error ?? "Não consegui trocar a versão principal."); setBusy(null); return }
      setVerOutra(false)
      onChanged?.()
    } catch {
      setError("Algo deu errado. Tente de novo.")
      setBusy(null)
    }
  }

  function copiarLink() {
    if (!publicUrl) return
    navigator.clipboard?.writeText(publicUrl).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }).catch(() => {})
  }

  return (
    <div className="space-y-7">
      {/* ── 1. OUÇA E ESCOLHA ── */}
      <section>
        <Passo n={1} titulo="Ouça e escolha a principal" />
        <div className="space-y-3">
          {/* "QR Code" só em plano que tem QR. */}
          <p className="text-white/60 text-sm">
            A principal é a que vai {features.qrcode ? "no QR Code e no link" : "no link de compartilhar"}. Você pode trocar quando quiser.
          </p>

          <div className="rounded-xl border border-pink-500/40 bg-pink-500/[0.06] p-4">
            <div className="flex items-center justify-between mb-2">
              <p className="text-white/80 text-sm font-medium">
                Versão {principalIndex + 1}{principal.duration ? ` · ${Math.round(principal.duration)}s` : ""}
              </p>
              <span className="text-[13px] font-bold bg-pink-500 text-white px-2 py-0.5 rounded-full">⭐ PRINCIPAL</span>
            </div>
            <audio controls src={principal.audioUrl} className="w-full h-10" />
          </div>

          {outras.length > 0 && !verOutra && (
            <button onClick={() => setVerOutra(true)}
              // Cinza forte, e não rosa: o rosa é do "Ver como ficou no player".
              className="w-full flex items-center justify-center gap-2 py-3 rounded-xl text-sm font-semibold text-white/85 border border-white/25 bg-white/[0.06] hover:bg-white/10 hover:border-white/40 transition-colors">
              <span className="text-base leading-none" aria-hidden="true">🎧</span>
              {outras.length === 1 ? "Ouvir a outra versão" : `Ouvir as outras ${outras.length} versões`} ▾
            </button>
          )}

          {verOutra && outras.map((t) => (
            <div key={t.audioId} className="rounded-xl border border-white/10 bg-black/20 p-4">
              <div className="flex items-center justify-between mb-2">
                <p className="text-white/80 text-sm font-medium">
                  Versão {tracks.indexOf(t) + 1}{t.duration ? ` · ${Math.round(t.duration)}s` : ""}
                </p>
                <button onClick={() => tornarPrincipal(t.audioId)} disabled={busy !== null}
                  className="text-[13px] font-semibold border border-pink-500/30 text-pink-300 hover:bg-pink-500/10 disabled:opacity-50 px-2.5 py-1 rounded-lg transition-colors">
                  {busy === t.audioId ? "Trocando…" : "⭐ Tornar principal"}
                </button>
              </div>
              <audio controls src={t.audioUrl} className="w-full h-10" />
            </div>
          ))}
          {error && <p className="text-red-400 text-sm">{error}</p>}
        </div>
      </section>

      {/* ── 2. SUAS FOTOS ── resumo; o gerenciador abre numa janela */}
      {temPassoFotos && (
        <section>
          <Passo n={nFotos} titulo="Suas fotos" />
          {photoToken
            ? <ResumoFotos token={photoToken} limite={features.fotos} onChange={onChanged} />
            : <p className="text-white/50 text-sm">As fotos desta música não estão disponíveis para edição.</p>}
        </section>
      )}

      {/* ── VEJA E MANDE ── player, baixar, compartilhar */}
      <section>
        <Passo n={nMandar} titulo={linkAtivo ? "Veja como ficou e mande" : "Guarde a sua música"} />
        <div className="space-y-2.5">
          {slug && linkAtivo && (
            <div>
              <a href={`/m/${slug}`}
                className="block text-center py-3.5 rounded-xl text-[15px] font-bold text-white transition-all hover:brightness-110"
                style={{ background: GRADIENTE }}>
                ▶ Ver como ficou no player
              </a>
              <p className="text-[13px] text-white/45 text-center mt-1.5 leading-relaxed">
                {features.fotos > 0 ? "Suas fotos e a música" : "A capa e a música"} — é isto que a pessoa vê ao abrir o link{features.qrcode ? " ou escanear o QR Code" : ""}.
              </p>
            </div>
          )}

          {!linkAtivo && (
            /* Link vencido: explica em vez de sumir sem aviso, senão o cliente
               acha que perdeu a música — que continua aqui, ouvível e baixável. */
            <div className="rounded-lg border border-white/10 bg-black/20 px-4 py-3">
              <p className="text-sm font-semibold text-white/70 mb-1">🔒 Acesso público encerrado</p>
              <p className="text-[13px] text-white/45 leading-relaxed">
                {linkPrazoDias
                  ? `Terminou o prazo de ${linkPrazoDias} dias de link público do seu plano. `
                  : "Terminou o prazo de link público do seu plano. "}
                {/* A lista cita só o que o plano REALMENTE tinha. */}
                {(() => {
                  const itens = [
                    features.qrcode ? "o QR Code" : null,
                    "o compartilhamento",
                    features.fotos > 0 ? "as fotos" : null,
                  ].filter(Boolean) as string[]
                  const lista = itens.length === 1
                    ? itens[0]
                    : `${itens.slice(0, -1).join(", ")} e ${itens[itens.length - 1]}`
                  return `${lista.charAt(0).toUpperCase()}${lista.slice(1)} ${itens.length === 1 ? "saiu" : "saíram"} do ar.`
                })()}{" "}
                <strong className="text-white/60">Sua música continua sua</strong> — dá pra
                ouvir aqui e baixar o MP3 quando quiser.
              </p>
            </div>
          )}

          {/* Baixar em linha própria: é guardar pra você, não mandar pros
              outros — na mesma fileira do compartilhar, quem pulava o
              compartilhar levava o download junto. */}
          {principalUrl && features.download && (
            <a href={`/api/orders/${orderId}/musica/download`} download
              className="flex items-center justify-center gap-2 w-full py-3 rounded-xl text-sm font-semibold border border-white/15 text-white/80 hover:bg-white/5 transition-colors">
              <span className="text-base leading-none">⬇</span> Baixar MP3
            </a>
          )}

          {linkAtivo && (
            <div className="grid grid-cols-2 gap-2">
              <button onClick={copiarLink}
                className="flex items-center justify-center gap-1.5 py-3 rounded-xl text-sm font-semibold border border-white/15 text-white/80 hover:bg-white/5 transition-colors">
                <span className="text-base leading-none">🔗</span> {copied ? "Copiado!" : "Copiar link"}
              </button>
              <a href={waUrl} target="_blank" rel="noopener noreferrer"
                className="flex items-center justify-center gap-1.5 py-3 rounded-xl text-sm font-semibold border border-green-500/30 text-green-300 hover:bg-green-500/10 transition-colors">
                <span className="text-base leading-none">💬</span> WhatsApp
              </a>
            </div>
          )}
        </div>
      </section>

      {/* ── OFERTA DE FOTOS (plano sem fotos) ── depois do player de
          propósito: a pessoa acabou de ver a capa no lugar das fotos. */}
      {ofereceFotos && <OfertaDeFotos token={photoToken!} oferta={ofertaFotos} />}

      {/* ── PRÓXIMA MÚSICA (pacote) ── só na música sem fotos: é o
          Essencial que o crédito paga. Menor que o das fotos, de propósito:
          a oferta desta música vem antes da próxima. */}
      {ofertaPacote && features.fotos === 0 && <ProximaPeloPacote oferta={ofertaPacote} />}

      {/* ── FAÇA A SURPRESA ── QR Code, o desfecho */}
      {temPassoQr && (
        <section>
          <Passo n={nQr} titulo="Faça a surpresa" />
          <div className="rounded-xl border border-pink-500/30 bg-pink-500/[0.06] p-4">
            <p className="text-white/55 text-sm mb-3 leading-relaxed">Cole o QR Code num presente físico: uma caixa, um cartão, um quadro, um buquê ou uma lembrancinha.</p>
            <ol className="space-y-3 mb-4">
              {[
                { icon: "🖨️", t: "Imprima o QR Code", d: "Toque no botão abaixo para gerar e imprimir." },
                { icon: "🎁", t: "Cole no presente", d: "No presente da sua preferência — é ali que a surpresa fica escondida." },
                {
                  icon: "📱",
                  t: "A pessoa aponta a câmera",
                  d: `O celular abre o player com ${features.fotos > 0 ? "as suas fotos e " : "a capa e "}a música tocando.`,
                },
              ].map((m, i) => (
                <li key={i} className="flex items-start gap-3">
                  <span className="shrink-0 w-6 h-6 rounded-full bg-pink-500/20 text-pink-200 text-[13px] font-bold flex items-center justify-center">
                    {i + 1}
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-white/85 leading-snug">
                      <span className="mr-1.5" aria-hidden="true">{m.icon}</span>{m.t}
                    </p>
                    <p className="text-[13px] text-white/50 leading-relaxed">{m.d}</p>
                  </div>
                </li>
              ))}
            </ol>
            <button onClick={onQr}
              className="w-full text-center py-3 rounded-xl text-sm font-bold text-white transition-all hover:brightness-110"
              style={{ background: GRADIENTE }}>
              🖨️ Imprimir QR Code
            </button>
          </div>
        </section>
      )}

      {/* Saída de emergência: não gostou de nenhuma → pedir revisão. Última
          coisa da tela, separada por uma linha. Âmbar, não rosa nem
          vermelho: rosa é o que avança, vermelho leria como erro; âmbar é
          "tem consequência" — gasta a revisão inclusa. */}
      {features.revisao && canRevise && onNaoGostei && (
        <div className="border-t border-white/[0.08] pt-4">
          <p className="text-center text-[13px] text-white/55 mb-2">
            Não gostou de nenhuma versão? Você tem <strong className="text-white/80">1 revisão inclusa</strong>.
          </p>
          <button onClick={onNaoGostei}
            className="w-full text-center py-3 rounded-xl text-sm font-semibold border border-amber-500/40 bg-amber-500/[0.08] text-amber-200 hover:bg-amber-500/15 hover:border-amber-500/60 transition-colors">
            Pedir para refazer a música
          </button>
        </div>
      )}
    </div>
  )
}

/* Cabeçalho de passo: número + título. É o que substitui as abas — diz
   onde a pessoa está e o que vem depois, sem esconder nada. */
function Passo({ n, titulo }: { n: number; titulo: string }) {
  return (
    <div className="flex items-center gap-2.5 mb-3">
      <span className="shrink-0 w-7 h-7 rounded-full flex items-center justify-center text-[13px] font-bold text-white" style={{ background: GRADIENTE }}>
        {n}
      </span>
      <h3 className="text-[16px] font-bold text-white">{titulo}</h3>
    </div>
  )
}

type FotoResumo = { id: string; url: string; oculta?: boolean; storage_path?: string | null }

/* Passo das fotos, resumido: miniaturas, "3 de 15" e um botão. O gerenciador
   completo (FotosPanel) abre numa janela por cima — em PORTAL no <body>,
   pelo mesmo motivo do PhotoCropModal: este bloco pode estar dentro do modal
   de detalhes do pedido, e um ancestral com transform/isolate prenderia o
   z-index. z-[55]: acima do modal de detalhes (z-50), abaixo do recorte de
   foto (z-[60]), que abre de dentro desta janela. */
function ResumoFotos({ token, limite, onChange }: { token: string; limite: number; onChange?: () => void }) {
  const [fotos, setFotos] = useState<FotoResumo[] | null>(null)
  const [aberta, setAberta] = useState(false)
  const [versao, setVersao] = useState(0)

  useEffect(() => {
    let vivo = true
    fetch(`/api/pedido/${token}/fotos`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!vivo) return
        // Só as do cliente: a capa gerada pela IA mora na mesma tabela.
        const doCliente = ((d?.photos ?? []) as FotoResumo[]).filter((p) => !(p.storage_path ?? "").includes("suno-cover"))
        setFotos(doCliente)
      })
      .catch(() => { if (vivo) setFotos([]) })
    return () => { vivo = false }
  }, [token, versao])

  // Janela aberta: a página de trás não rola junto.
  useEffect(() => {
    if (!aberta) return
    const antes = document.body.style.overflow
    document.body.style.overflow = "hidden"
    return () => { document.body.style.overflow = antes }
  }, [aberta])

  function fechar() {
    setAberta(false)
    setVersao((v) => v + 1)
    onChange?.()
  }

  const total = fotos?.length ?? 0
  const visiveis = (fotos ?? []).slice(0, 4)
  const sobra = total - visiveis.length
  const vazio = fotos !== null && total === 0

  return (
    <>
      <div className={`rounded-xl border p-4 ${vazio ? "border-pink-500/50 bg-pink-500/[0.08]" : "border-white/10 bg-black/20"}`}>
        {fotos === null ? (
          <div className="h-12 flex items-center justify-center mb-3">
            <div className="w-5 h-5 border-2 border-pink-500 border-t-transparent rounded-full animate-spin" />
          </div>
        ) : vazio ? (
          <p className="text-sm text-white/75 mb-3 leading-relaxed">
            Seu plano inclui <strong className="text-white">até {limite} fotos</strong>. Elas passam no player
            enquanto a música toca — e aparecem pra quem já recebeu o link.
          </p>
        ) : (
          <div className="flex items-center gap-2 mb-3">
            {visiveis.map((f) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={f.id} src={f.url} alt="" className={`w-12 h-12 rounded-lg object-cover border border-white/10 ${f.oculta ? "opacity-30 grayscale" : ""}`} />
            ))}
            {sobra > 0 && (
              <span className="w-12 h-12 rounded-lg border border-white/10 bg-white/5 flex items-center justify-center text-[13px] font-semibold text-white/70">+{sobra}</span>
            )}
            <span className="ml-auto text-[13px] text-white/50 whitespace-nowrap">{total} de {limite}</span>
          </div>
        )}
        <button onClick={() => setAberta(true)} disabled={fotos === null}
          className={`w-full py-3 rounded-xl text-sm font-bold transition-all disabled:opacity-50 ${vazio ? "text-white hover:brightness-110" : "border border-pink-500/40 text-pink-200 hover:bg-pink-500/10"}`}
          style={vazio ? { background: GRADIENTE } : undefined}>
          {vazio ? "📸 Colocar as fotos" : "Trocar, adicionar ou reordenar"}
        </button>
      </div>

      {aberta && createPortal(
        // data-zona-escura: a janela é sempre escura, como os players — sem
        // isso o tema claro pintava o fundo de branco e o texto de escuro
        // sobre o cartão escuro (ver globals.css).
        <div data-zona-escura className="fixed inset-0 z-[55] bg-black/70 flex items-end sm:items-center justify-center sm:p-4" onClick={fechar}>
          <div onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-lg max-h-[90dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl border border-white/10 bg-[#15111f] p-4 pb-6">
            <div className="flex items-center justify-between mb-3">
              <p className="text-[17px] font-bold text-white">Fotos do player</p>
              <button onClick={fechar}
                className="px-4 py-2 rounded-xl text-sm font-bold text-white" style={{ background: GRADIENTE }}>
                Pronto
              </button>
            </div>
            <FotosPanel token={token} />
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}

/* Oferta de colocar fotos, para plano sem fotos (Essencial). Era uma linha
   discreta com "Ver ›" — o Audrei achou "muito pobre". Agora é um cartão de
   verdade: fotos de exemplo, o que a pessoa ganha, o preço e um botão cheio.
   As fotos são as do "Ver como fica" da /produtos (casal de exemplo), não da
   pessoa: a promessa é "as SUAS passam aqui". */
// "Sua próxima música por R$ 4,99". Quem ainda tem crédito vê o saldo e
// "Criar a próxima" em vez da oferta — vender pacote a quem já tem é ruído.
// A compra é pelo próprio wizard (/criar?produto=pacote): ali o pacote é
// escolha de verdade e o 1º crédito já paga a música nova.
function ProximaPeloPacote({ oferta }: { oferta: OfertaPacote }) {
  const [saldo, setSaldo] = useState<number | null>(null)
  useEffect(() => {
    let vivo = true
    ;(async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession()
        if (!session) { if (vivo) setSaldo(0); return }
        const r = await fetch("/api/creditos", { headers: { Authorization: `Bearer ${session.access_token}` } })
          .then((x) => x.json()).catch(() => null)
        if (vivo) setSaldo(Number(r?.saldo ?? 0))
      } catch { if (vivo) setSaldo(0) }
    })()
    return () => { vivo = false }
  }, [])
  // Carregando: não pisca a oferta pra quem tem saldo.
  if (saldo === null) return null
  const porMusica = oferta.preco / Math.max(oferta.creditos, 1)
  const temSaldo = saldo > 0
  return (
    <div className="rounded-2xl border border-fuchsia-500/30 bg-fuchsia-500/[0.07] p-4">
      <p className="text-[11px] font-bold uppercase tracking-wider text-fuchsia-300 mb-0.5">Sua próxima música</p>
      {temSaldo ? (
        <>
          <p className="text-[16px] font-bold text-white leading-snug">
            Você tem {saldo} {saldo === 1 ? "música" : "músicas"} no seu pacote
          </p>
          <p className="text-sm text-white/60 mt-1">Conte outra história: o crédito paga a próxima inteira.</p>
        </>
      ) : (
        <>
          <p className="text-[16px] font-bold text-white leading-snug">
            Faça a próxima por R$ {brl(porMusica)}
          </p>
          <p className="text-sm text-white/60 mt-1">
            Pacote com {oferta.creditos} músicas por R$ {brl(oferta.preco)}. A primeira você já cria agora, as outras quando quiser.
          </p>
        </>
      )}
      <a href={temSaldo ? "/criar" : `/criar?produto=${encodeURIComponent(oferta.id)}`}
        className="mt-3 flex w-full items-center justify-center rounded-xl py-3 text-sm font-bold text-white transition-all hover:brightness-110"
        style={{ background: GRADIENTE }}>
        {temSaldo ? "Criar a próxima" : "Criar a próxima com o pacote"}
      </a>
    </div>
  )
}

function OfertaDeFotos({ token, oferta }: { token: string; oferta: OfertaFotos | null }) {
  const exemplos = ["/onboarding/casal-1.jpg", "/onboarding/casal-2.jpg", "/onboarding/casal-3.jpg"]
  return (
    <a href={`/adicionar-fotos/${token}`}
      className="block rounded-2xl p-[1.5px] transition-all hover:brightness-110"
      style={{ background: GRADIENTE, boxShadow: "0 8px 28px rgba(240,25,107,0.25)" }}>
      <div className="rounded-[15px] bg-[#1a1023] p-4">
        <div className="flex items-center gap-4">
          {/* Três fotos em leque, como fotos soltas na mesa. */}
          <div className="relative w-[94px] h-[78px] shrink-0" aria-hidden="true">
            {exemplos.map((src, i) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={src} src={src} alt=""
                className="absolute top-1 w-[54px] h-[66px] rounded-lg object-cover border-2 border-white shadow-lg"
                style={{ left: i * 20, transform: `rotate(${[-10, 2, 12][i]}deg)`, zIndex: i === 1 ? 3 : i + 1 }} />
            ))}
          </div>
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-wider text-pink-300 mb-0.5">Deixe ainda mais especial</p>
            <p className="text-[17px] font-extrabold text-white leading-snug">Coloque as fotos de vocês na música</p>
          </div>
        </div>
        <ul className="mt-3 space-y-1">
          {[
            `${oferta ? `Até ${oferta.fotos} fotos` : "Suas fotos"} passando no player enquanto ela toca`,
            "No mesmo link — quem já recebeu vê na próxima vez que abrir",
          ].map((t) => (
            <li key={t} className="flex gap-2 text-sm text-white/75">
              <span className="text-pink-300" aria-hidden="true">✓</span><span>{t}</span>
            </li>
          ))}
        </ul>
        {oferta && (
          <p className="mt-3 text-sm text-white/60">
            {oferta.aPartirDe ? "A partir de " : "Por "}<strong className="text-[17px] text-white">R$ {brl(oferta.preco)}</strong>, pagamento único
          </p>
        )}
        <div className="mt-3 rounded-xl px-4 py-3.5 text-center text-[15px] text-white font-bold" style={{ background: GRADIENTE }}>
          📸 Quero colocar fotos
        </div>
      </div>
    </a>
  )
}
