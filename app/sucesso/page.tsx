"use client"
export const dynamic = "force-dynamic"

import { useEffect, useState } from "react"
import { track } from "@/lib/track"
import { pixelCompra } from "@/lib/metaPixel"
import { useSearchParams, useRouter } from "next/navigation"
import { Suspense } from "react"
import Header from "../components/Header"
import Footer from "../components/Footer"
import JourneyProgress from "../components/JourneyProgress"
import BotaoFacebook from "@/app/components/BotaoFacebook"
import { useQuickLogin } from "../hooks/useQuickLogin"
import { supabase } from "@/lib/supabase"

type OrderData = {
  id: string
  nome: string
  email?: string | null
  paymentStatus: string
  status: string
  photo_token?: string | null
  products?: { name: string; price: number } | null
  payments?: { amount: number; status: string; mpStatus: string | null } | null
  /** Compra de "Adicionar fotos" (migração 081): id da música que ela melhora. */
  upgrade_de_pedido?: string | null
  /** Só na compra de fotos: token da MÚSICA (link de enviar) e quantas foram liberadas. */
  fotos?: { token: string | null; liberadas: number; qrcode?: boolean; revisao?: boolean } | null
}

function SucessoContent() {
  const searchParams = useSearchParams()
  const router = useRouter()

  const orderId     = searchParams.get("orderId")
  const statusQS    = searchParams.get("status")
  const mpPaymentId = searchParams.get("mpPaymentId")

  const [order, setOrder] = useState<OrderData | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!orderId) { setLoading(false); return }

    const confirm = async () => {
      // 1. Confirma pagamento se aprovado
      if (statusQS === "approved" && mpPaymentId) {
        await fetch("/api/payments/confirm", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ orderId, mpPaymentId }),
        })
      }

      // 2. Busca pedido já atualizado
      const d = await fetch(`/api/orders/${orderId}`).then((r) => r.json())
      setOrder(d.order ?? null)
      setLoading(false)

      // 3. Limpa sessão do wizard — pagamento confirmado, pedido encerrado
      if (d.order?.paymentStatus === "PAID") {
        // Compra de fotos não é música nova: fora do funil ("pago" mede quem
        // chegou do wizard ao pagamento), mas conta como compra pra Meta.
        if (!d.order.upgrade_de_pedido) track("pago")
        // Valor COBRADO (com cupom/desconto de fidelidade), não o de tabela: é
        // o que a Meta usa pra calcular retorno do anúncio. `payments` pode vir
        // como array do Supabase. Pedido pago com CRÉDITO de pacote não tem
        // pagamento próprio: vai sem valor, senão a mesma venda (o pacote)
        // contaria de novo a cada música usada.
        const pg = Array.isArray(d.order.payments) ? d.order.payments[0] : d.order.payments
        pixelCompra(d.order.id ?? orderId, pg?.amount != null ? Number(pg.amount) : null)
        localStorage.removeItem("fizmusica_session_id")
      }
    }

    confirm().catch(() => setLoading(false))
  }, [orderId])

  const isPaid    = order?.paymentStatus === "PAID"
  const isPending = !isPaid && (statusQS === "pending" || order?.payments?.mpStatus === "pending")

  // Login sempre — o token só prova posse do pedido pra vincular à conta
  // (ver /preparar/[token]), não substitui entrar de verdade.
  const quickLogin = useQuickLogin(order?.email, order?.photo_token)

  // Já logado (o caso comum no app, onde a pessoa entra antes de comprar):
  // oferecer login de novo fazia ela pedir o link por e-mail e sair do app
  // pra caçar o e-mail — relato de testador, 2026-10-16. Aqui vira um botão
  // direto; /preparar/[token] vincula o pedido à conta logada e cai em Pedidos.
  const [logado, setLogado] = useState(false)
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setLogado(!!data.session))
    const { data: escuta } = supabase.auth.onAuthStateChange((_e, sessao) => setLogado(!!sessao))
    return () => escuta.subscription.unsubscribe()
  }, [])
  const linkArea = order?.photo_token ? `/preparar/${order.photo_token}` : `/minha-musica?orderId=${orderId ?? ""}`

  return (
    <div className="relative min-h-screen text-white font-sans overflow-hidden" style={{ background: "#07060d" }}>
      {/* Fundo gradiente da marca */}
      <div className="pointer-events-none fixed inset-0 z-0">
        <div className="absolute inset-0" style={{ background: "radial-gradient(60% 50% at 15% 8%, rgba(240,25,107,0.30) 0%, transparent 60%)" }} />
        <div className="absolute inset-0" style={{ background: "radial-gradient(60% 55% at 88% 95%, rgba(168,85,247,0.28) 0%, transparent 62%)" }} />
      </div>

      <div className="relative z-10">
        <Header showButton={false} />
        <div className="border-b border-white/[0.06] px-4 pt-16">
          {!order?.upgrade_de_pedido && <JourneyProgress current={5} />}
        </div>

        <div className="flex items-center justify-center px-5 pt-10 pb-16 min-h-screen">
          <div className="max-w-xl w-full">

            {loading ? (
              <div className="flex justify-center py-24">
                <div className="w-10 h-10 border-2 border-pink-500 border-t-transparent rounded-full animate-spin" />
              </div>
            ) : order?.upgrade_de_pedido ? (
              <SucessoFotos order={order} isPaid={isPaid} isPending={isPending} />
            ) : (
              <>
                {/* TÍTULO */}
                <div className="text-center mb-8">
                  <div className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-sm font-medium mb-5 ${
                    isPaid
                      ? "bg-green-500/10 border border-green-500/20 text-green-400"
                      : isPending
                      ? "bg-yellow-500/10 border border-yellow-500/20 text-yellow-400"
                      : "bg-green-500/10 border border-green-500/20 text-green-400"
                  }`}>
                    {isPaid ? "✅ Pagamento confirmado" : isPending ? "⏳ Pagamento em análise" : "✅ Pedido recebido"}
                  </div>

                  <h1 className="text-3xl sm:text-4xl font-bold leading-tight">
                    {order?.nome ? "Obrigado, " : "Recebemos sua história!"}
                    {order?.nome && (
                      <span className="bg-gradient-to-r from-pink-400 to-fuchsia-500 bg-clip-text text-transparent">
                        {order.nome.split(" ")[0]}!
                      </span>
                    )}
                  </h1>
                  <p className="text-gray-300 leading-relaxed mt-3">
                    {isPaid
                      ? "Sua música está garantida. Agora é hora de personalizar."
                      : isPending
                      ? "Seu pagamento está sendo processado. Assim que confirmar, começamos."
                      : "Seu pedido foi recebido e já vamos preparar sua música personalizada."}
                  </p>
                </div>

                {/* ⭐ DESTAQUE: ENTRAR NA ÁREA (acompanhar + fotos) */}
                {isPaid && (
                  <>
                    <div
                      className="w-full text-left rounded-3xl p-7 mb-3 relative overflow-hidden"
                      style={{
                        background: "linear-gradient(135deg, #f0196b 0%, #d946ef 55%, #a855f7 100%)",
                        boxShadow: "0 16px 50px rgba(217,70,239,0.35)",
                      }}
                    >
                      <div className="absolute -top-8 -right-8 w-40 h-40 rounded-full bg-white/10 blur-2xl" />
                      <div className="relative">
                        <span className="w-12 h-12 rounded-2xl bg-white/20 backdrop-blur flex items-center justify-center text-2xl shrink-0 mb-3">✨</span>
                        <h2 className="text-2xl font-bold leading-tight mb-1">Personalize sua música</h2>
                        <p className="text-white/85 text-sm leading-relaxed mb-5">
                          Entre na sua área para aprovar a letra, cadastrar fotos e acessar o player.
                        </p>

                        {logado ? (
                          <button
                            onClick={() => router.push(linkArea)}
                            className="w-full inline-flex items-center justify-center gap-2 bg-white text-gray-900 hover:bg-gray-100 transition-colors font-bold text-base px-6 py-4 rounded-2xl shadow-lg"
                          >
                            Acessar minha área →
                          </button>
                        ) : quickLogin.emailSent ? (
                          <p className="text-white/90 text-sm leading-relaxed bg-white/10 rounded-2xl px-4 py-3">
                            📧 Enviamos um link de acesso para <strong>{order?.email}</strong>. Clique nele pra entrar.
                          </p>
                        ) : (
                          <>
                            <button
                              onClick={quickLogin.withGoogle}
                              className="w-full inline-flex items-center justify-center gap-2 bg-white text-gray-800 hover:bg-gray-100 transition-colors font-bold text-sm px-6 py-3 rounded-2xl shadow-lg"
                            >
                              <svg width="18" height="18" viewBox="0 0 48 48"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3c-1.6 4.7-6.1 8-11.3 8-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.6 6.1 29.6 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.3-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 16 19 13 24 13c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34.6 6.1 29.6 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.5 0 10.5-2.1 14.3-5.5l-6.6-5.6C29.6 34.6 26.9 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.3-2.3 4.3-4.3 5.7l6.6 5.6C41.4 36.3 44 30.7 44 24c0-1.3-.1-2.3-.4-3.5z"/></svg>
                              Entrar com Google
                            </button>
                            <BotaoFacebook onClick={quickLogin.withFacebook} className="font-bold text-sm px-6 rounded-2xl shadow-lg mt-3" />
                            {order?.email && (
                              <button
                                onClick={quickLogin.withEmail}
                                disabled={quickLogin.sending}
                                className="w-full text-center text-white/75 hover:text-white text-sm underline underline-offset-2 mt-3 disabled:opacity-60"
                              >
                                {quickLogin.sending ? "Enviando…" : `Prefiro por e-mail (${order.email})`}
                              </button>
                            )}
                            {quickLogin.error && (
                              <p className="text-red-100 text-sm mt-2 bg-red-500/20 rounded-lg px-3 py-2">{quickLogin.error}</p>
                            )}
                          </>
                        )}

                        <p className="text-white/70 text-sm leading-relaxed mt-3">
                          As funcionalidades disponíveis variam de acordo com o plano contratado.
                        </p>
                      </div>
                    </div>

                    <p className="text-yellow-200 text-sm leading-relaxed mb-3 bg-yellow-500/10 border border-yellow-500/25 rounded-xl px-4 py-3">
                      ⚠️ <strong>Atenção:</strong> seu projeto só é iniciado depois que você agir dentro da área — aprovar a letra, aceitar os termos, aprovar versões, entre outros.
                    </p>

                    <p className="text-gray-400 text-sm leading-relaxed mb-4">
                      ✨ Nessa área você também tem à disposição coleções, lembretes e muito mais.
                    </p>
                  </>
                )}

                {/* PRODUTO + VALOR + PEDIDO — recibo compacto, uma linha só (pago) */}
                {isPaid && order?.products && (
                  <div className="rounded-2xl p-4 mb-4 flex items-center justify-between border border-pink-500/20"
                       style={{ background: "linear-gradient(135deg, rgba(240,25,107,0.12), rgba(168,85,247,0.10))" }}>
                    <div>
                      <p className="text-xs text-pink-300 font-medium uppercase tracking-wider">{order.products.name}</p>
                      {orderId && (
                        <p className="text-[11px] text-gray-400 font-mono mt-0.5">Pedido #{orderId.slice(0, 8).toUpperCase()}</p>
                      )}
                    </div>
                    {order.payments?.amount != null && (
                      <p className="text-xl font-bold bg-gradient-to-r from-pink-400 to-fuchsia-400 bg-clip-text text-transparent">
                        R$ {Number(order.payments.amount).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
                      </p>
                    )}
                  </div>
                )}

                {/* PRODUTO + VALOR — pendente/recebido, layout original */}
                {!isPaid && order?.products && (
                  <div className="rounded-2xl p-5 mb-4 flex items-center justify-between border border-pink-500/20"
                       style={{ background: "linear-gradient(135deg, rgba(240,25,107,0.12), rgba(168,85,247,0.10))" }}>
                    <div>
                      <p className="text-xs text-pink-300 font-medium mb-1 uppercase tracking-wider">Produto selecionado</p>
                      <p className="text-lg font-bold">{order.products.name}</p>
                    </div>
                    {order.payments?.amount != null && (
                      <p className="text-2xl font-bold bg-gradient-to-r from-pink-400 to-fuchsia-400 bg-clip-text text-transparent">
                        R$ {Number(order.payments.amount).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
                      </p>
                    )}
                  </div>
                )}

                {/* NÚMERO DO PEDIDO — logo abaixo do produto (pendente/recebido) */}
                {!isPaid && orderId && (
                  <div className="bg-black/30 border border-white/10 rounded-2xl px-4 py-3 text-center text-sm text-gray-400 mb-4 font-mono">
                    Pedido <span className="text-pink-300">#{orderId.slice(0, 8).toUpperCase()}</span>
                  </div>
                )}

                {/* PRÓXIMOS PASSOS — pendente/recebido; pago já viu tudo acima, sem duplicar */}
                {!isPaid && (
                  <div className="bg-white/[0.04] border border-white/10 rounded-2xl p-6 mb-4">
                    <h2 className="text-base font-bold mb-3">Próximos passos ❤️</h2>
                    <p className="text-gray-300 text-sm leading-relaxed">
                      {isPending
                        ? "Seu pagamento está em análise. Assim que confirmado, você poderá aprovar a letra e liberar a produção na sua área."
                        : "Recebemos seu pedido. Assim que o pagamento for confirmado, você poderá aprovar a letra e liberar a produção na sua área."}
                    </p>
                    <p className="text-gray-300 text-sm leading-relaxed mt-3">
                      Qualquer dúvida, fale com a gente no{" "}
                      <a href="https://wa.me/5511996645678" target="_blank" rel="noopener noreferrer" className="text-pink-400 underline">WhatsApp</a>{" "}
                      ou por{" "}
                      <a href="mailto:contato@fizmusica.com.br" className="text-pink-400 underline">e-mail</a>.
                    </p>
                  </div>
                )}

                {/* Contato compacto (pago) */}
                {isPaid && (
                  <p className="text-gray-500 text-sm text-center mb-2">
                    Dúvida?{" "}
                    <a href="https://wa.me/5511996645678" target="_blank" rel="noopener noreferrer" className="text-pink-400 underline">WhatsApp</a>
                    {" "}·{" "}
                    <a href="mailto:contato@fizmusica.com.br" className="text-pink-400 underline">e-mail</a>
                  </p>
                )}

                {/* LINKS — acompanhar pedido (só quando ainda não pago) */}
                {orderId && !isPaid && (
                  <div className="text-center mt-5">
                    <button
                      onClick={() => router.push(`/minha-musica?orderId=${orderId}`)}
                      className="block w-full text-pink-400 hover:text-pink-300 transition-colors text-sm font-medium"
                    >
                      🎵 Acompanhar meu pedido
                    </button>
                  </div>
                )}
              </>
            )}

          </div>
        </div>

        <Footer />
      </div>
    </div>
  )
}

// Retorno da compra de "Adicionar fotos". Nada de "personalize sua música" nem
// de aprovar letra: a música já existe, e o próximo passo é escolher as fotos.
// O link é o da MÚSICA (/pedido/{token}/fotos), sem login — o mesmo do e-mail.
function SucessoFotos({ order, isPaid, isPending }: { order: OrderData; isPaid: boolean; isPending: boolean }) {
  // O webhook/confirm libera as fotos no servidor; se a tela chegou antes,
  // `liberadas` ainda é 0 — o e-mail com o link sai assim que liberar.
  const pronto = isPaid && !!order.fotos?.token && (order.fotos?.liberadas ?? 0) > 0
  const valor = order.payments?.amount
  // Opção premium (082): o que mais veio junto além das fotos.
  const extras = [
    order.fotos?.qrcode ? "o cartão com QR Code" : null,
    order.fotos?.revisao ? "o pedido para refazer a música" : null,
  ].filter(Boolean).join(" e ")
  return (
    <div className="text-center">
      <div className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-sm font-medium mb-5 ${
        isPaid ? "bg-green-500/10 border border-green-500/20 text-green-400" : "bg-yellow-500/10 border border-yellow-500/20 text-yellow-400"
      }`}>
        {isPaid ? "✅ Pagamento confirmado" : isPending ? "⏳ Pagamento em análise" : "⏳ Aguardando pagamento"}
      </div>
      <h1 className="text-3xl sm:text-4xl font-bold leading-tight">
        {isPaid ? "Fotos liberadas! 📸" : "Quase lá"}
      </h1>
      <p className="text-gray-300 leading-relaxed mt-3 mb-7">
        {pronto
          ? `Agora a sua música aceita até ${order.fotos!.liberadas} fotos. Elas passam no player enquanto a música toca, no mesmo link.${extras ? ` Também liberamos ${extras} — está tudo na sua área.` : ""}`
          : isPaid
          ? "Estamos liberando as fotos na sua música. Em instantes chega no seu e-mail o link para enviar."
          : "Assim que o pagamento confirmar, as fotos são liberadas e mandamos o link para enviar por e-mail."}
      </p>

      {pronto && (
        <a
          href={`/pedido/${order.fotos!.token}/fotos`}
          className="block w-full font-bold text-base px-6 py-4 rounded-2xl text-white shadow-lg transition-all hover:brightness-110"
          style={{ background: "linear-gradient(135deg, #f0196b, #d946ef)" }}
        >
          📸 Enviar minhas fotos
        </a>
      )}

      <div className="rounded-2xl p-4 mt-6 flex items-center justify-between border border-pink-500/20 text-left"
           style={{ background: "linear-gradient(135deg, rgba(240,25,107,0.12), rgba(168,85,247,0.10))" }}>
        <div>
          <p className="text-xs text-pink-300 font-medium uppercase tracking-wider">{order.products?.name ?? "Adicionar fotos"}</p>
          <p className="text-[11px] text-gray-400 font-mono mt-0.5">Pedido #{order.id.slice(0, 8).toUpperCase()}</p>
        </div>
        {valor != null && (
          <p className="text-xl font-bold bg-gradient-to-r from-pink-400 to-fuchsia-400 bg-clip-text text-transparent">
            R$ {Number(valor).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
          </p>
        )}
      </div>

      <p className="text-gray-500 text-sm text-center mt-5">
        Dúvida?{" "}
        <a href="https://wa.me/5511996645678" target="_blank" rel="noopener noreferrer" className="text-pink-400 underline">WhatsApp</a>
        {" "}·{" "}
        <a href="mailto:contato@fizmusica.com.br" className="text-pink-400 underline">e-mail</a>
      </p>
    </div>
  )
}

export default function Sucesso() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-black flex items-center justify-center">
          <div className="w-10 h-10 border-2 border-pink-500 border-t-transparent rounded-full animate-spin" />
        </div>
      }
    >
      <SucessoContent />
    </Suspense>
  )
}

