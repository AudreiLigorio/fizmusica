"use client"

import { useEffect, useRef, useState } from "react"
import { track } from "@/lib/track"
import { useSearchParams, useRouter } from "next/navigation"
import { Suspense } from "react"
import Header from "@/app/components/Header"
import Footer from "@/app/components/Footer"
import JourneyProgress from "@/app/components/JourneyProgress"
import AvisoCompraApp from "@/app/components/AvisoCompraApp"
import { useBloquearCompraNoApp } from "@/lib/canal"
import { supabase } from "@/lib/supabase"
import { melhorDesconto } from "@/lib/descontoRegra"

// Campo de WhatsApp opcional antes do Pagar. Desligado em 02/12/2026; ver salvarWhats.
const PEDIR_WHATS_NO_CHECKOUT = false

function CheckoutContent() {
  const searchParams = useSearchParams()
  const router = useRouter()
  const brickRef = useRef<HTMLDivElement>(null)
  const controllerRef = useRef<{ unmount: () => void } | null>(null)
  const errorRef = useRef<HTMLDivElement>(null)

  const orderId      = searchParams.get("orderId")      ?? ""
  const productId    = searchParams.get("productId")    ?? ""
  const productName  = searchParams.get("productName")  ?? ""
  const price        = Number(searchParams.get("price") ?? "0")
  const deliveryId   = searchParams.get("deliveryId")   ?? undefined

  // Para onde ir DEPOIS de pagar. Quase sempre é o próprio pedido — mas na
  // compra de pacote feita de dentro do funil é a MÚSICA que o pacote acabou
  // de pagar: a pessoa comprou dez para liberar aquela, e cair numa tela de
  // "10 créditos na sua conta" faria o pedido dela parecer perdido.
  //
  // Um valor só, lido aqui, em vez de remendar os oito redirecionamentos que
  // esta tela tem (cartão, PIX, retomada, corrida de duplo pagamento…). Com
  // oito cópias, a próxima mudança acertaria sete.
  //
  // Só a TELA depende disto. O débito do crédito é feito no servidor, em
  // ensurePaymentPrep, e acontece mesmo que ninguém volte.
  const orderIdSucesso = searchParams.get("voltarPara") || orderId

  // Compra de "Adicionar fotos" (migrações 081/082): não é uma música nova.
  // Sem crédito e sem a jornada de 4 passos. Cupom VALE (pedido do Audrei,
  // 02/12) — quem decide é `products.aceita_cupom`, no servidor.
  // Ids de lib/fotosUpgrade (UPGRADE_IDS): importar de lá traria o e-mail.
  const ehUpgrade = productId === "upgrade-fotos" || productId === "upgrade-fotos-premium"

  const [status, setStatus] = useState<"loading" | "ready" | "processing" | "pix" | "success" | "error">("loading")
  const [errorMsg, setErrorMsg] = useState("")
  const [pixData, setPixData] = useState<{ qrCodeBase64: string; qrCode: string; ticketUrl: string | null } | null>(null)
  const [pixCopied, setPixCopied] = useState(false)
  // Valor que o QR na tela cobra. Normalmente é o total da tela; num PIX
  // retomado é o que foi gravado na cobrança (é ele que o banco vai mostrar).
  const [pixValor, setPixValor] = useState<number | null>(null)
  const [copiaFalhou, setCopiaFalhou] = useState(false)
  const [freeSubmitting, setFreeSubmitting] = useState(false)
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const payerEmailRef = useRef<string>("")

  // Confirmação do e-mail de acesso (evita typo no e-mail do wizard)
  const [orderEmail, setOrderEmail] = useState("")
  const [editingEmail, setEditingEmail] = useState(false)
  const [emailInput, setEmailInput] = useState("")
  const [savingEmail, setSavingEmail] = useState(false)
  const [emailMsg, setEmailMsg] = useState("")

  // WhatsApp opcional (02/12/2026): o wizard deixou de pedir. Aparece aqui
  // — DESLIGADO em 02/12/2026 a pedido do Audrei (menos campo antes do
  // Pagar). Reativar: PEDIR_WHATS_NO_CHECKOUT = true.
  // só se o pedido não tem um, e é salvo ao sair do campo, se estiver certo.
  // Serve pra avisar quando a música fica pronta; o link vai pelo e-mail.
  const [whatsPedido, setWhatsPedido] = useState<string | null>(null)
  const [whatsInput, setWhatsInput] = useState("")
  const [whatsMsg, setWhatsMsg] = useState("")
  const mascaraWhats = (v: string) => {
    const d = v.replace(/\D/g, "").slice(0, 11)
    if (d.length <= 2) return d.length ? `(${d}` : ""
    if (d.length <= 7) return `(${d.slice(0, 2)}) ${d.slice(2)}`
    return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`
  }
  async function salvarWhats() {
    const v = whatsInput.trim()
    if (!v) { setWhatsMsg(""); return }
    if (!/^\(\d{2}\) 9\d{4}-\d{4}$/.test(v)) { setWhatsMsg("Confira o número: DDD + 9 dígitos."); return }
    setWhatsMsg("")
    try {
      const res = await fetch(`/api/orders/${orderId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ whatsapp: v }),
      })
      if (res.ok) { setWhatsPedido(v); setWhatsMsg("✓ Salvo. Avisamos por lá quando ficar pronta.") }
    } catch { /* opcional: não trava o pagamento */ }
  }

  async function saveEmail() {
    const v = emailInput.trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) { setEmailMsg("E-mail inválido."); return }
    setSavingEmail(true); setEmailMsg("")
    try {
      const res = await fetch(`/api/orders/${orderId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: v }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) { setEmailMsg(d.error ?? "Não consegui salvar."); setSavingEmail(false); return }
      setOrderEmail(v)
      payerEmailRef.current = v
      setEditingEmail(false)
    } catch {
      setEmailMsg("Falha de conexão.")
    }
    setSavingEmail(false)
  }

  // Cupom
  const [couponInput, setCouponInput] = useState((searchParams.get("cupom") ?? "").toUpperCase())
  const [coupon, setCoupon] = useState<{ code: string; discount: number; finalTotal: number } | null>(null)
  const [couponMsg, setCouponMsg] = useState("")
  const [checkingCoupon, setCheckingCoupon] = useState(false)
  const couponRef = useRef<string>("")

  async function applyCoupon() {
    if (!couponInput.trim()) return
    setCheckingCoupon(true); setCouponMsg("")
    const d = await fetch("/api/coupons/validate", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: couponInput.trim(), total: price }),
    }).then((r) => r.json()).catch(() => ({ valid: false, reason: "Erro de conexão." }))
    setCheckingCoupon(false)
    if (d.valid) {
      setCoupon({ code: d.code, discount: d.discount, finalTotal: d.finalTotal })
      couponRef.current = d.code
      setCouponMsg("")
    } else {
      setCoupon(null); couponRef.current = ""
      setCouponMsg(d.reason ?? "Cupom inválido.")
    }
  }

  function removeCoupon() {
    setCoupon(null); couponRef.current = ""; setCouponInput(""); setCouponMsg("")
  }

  // Desconto de fidelidade: quem calcula é o servidor (a spec proíbe o
  // navegador decidir benefício). Aqui só exibimos o que ele devolveu.
  const [fid, setFid] = useState<{ desconto: number; percentual: number; nivelId: number; nivelNome: string; nivelIcone: string } | null>(null)
  useEffect(() => {
    if (!price || !productId) return
    ;(async () => {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) return // visitante sem conta não tem fidelidade
      const d = await fetch("/api/carreira/desconto", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ productId, total: price }),
      }).then((r) => r.json()).catch(() => null)
      if (d?.desconto > 0) setFid(d)
    })()
  }, [price, productId])

  // Mesma função que o /payments/create usa pra cobrar — se cada lado tivesse
  // a própria regra, um dia divergiriam e o cliente pagaria diferente do que viu.
  const vencedor = melhorDesconto(
    coupon ? { desconto: coupon.discount, codigo: coupon.code } : null,
    fid ? { desconto: fid.desconto, nivelId: fid.nivelId } : null,
  )
  const displayTotal = Math.max(0, price - vencedor.desconto)
  // Cupom que zera o total (ex.: 100% de teste) → não dá pra cobrar no MP; usa o
  // caminho "pedido grátis". Exige que um cupom esteja de fato aplicado.
  const isFreeOrder = !!coupon && displayTotal <= 0

  // CRÉDITO DO PACOTE PRÉ-PAGO.
  //
  // Só aparece quando as três coisas são verdade: a pessoa está logada, tem
  // saldo, e ESTE produto aceita crédito (`credit_price`). É a terceira que
  // faz a regra valer — sem ela o crédito comprado por R$ 4,99 a música
  // pagaria uma Retrospectiva de R$ 69,90.
  const [saldoCreditos, setSaldoCreditos] = useState(0)
  const [custoEmCreditos, setCustoEmCreditos] = useState<number | null>(null)
  const [usandoCredito, setUsandoCredito] = useState(false)

  useEffect(() => {
    if (!productId) return
    let vivo = true
    ;(async () => {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) return
      const [rs, rp] = await Promise.all([
        fetch("/api/creditos", { headers: { Authorization: `Bearer ${session.access_token}` } }).then((r) => r.json()).catch(() => null),
        fetch("/api/produtos").then((r) => r.json()).catch(() => null),
      ])
      if (!vivo) return
      setSaldoCreditos(Number(rs?.saldo ?? 0))
      const prod = (rp?.products ?? []).find((x: { id: string }) => x.id === productId)
      const cp = prod?.credit_price
      setCustoEmCreditos(typeof cp === "number" && cp > 0 ? cp : null)
    })()
    return () => { vivo = false }
  }, [productId])

  const podeUsarCredito = custoEmCreditos !== null && saldoCreditos >= custoEmCreditos && !isFreeOrder

  // Tem saldo, mas ESTE plano não aceita crédito.
  //
  // O silêncio aqui parecia a opção segura e não é: quem comprou "10 músicas"
  // e vê a Retrospectiva sem nenhuma menção aos créditos conclui que foi
  // enganado. Dizer custa uma linha e evita a mensagem de suporte.
  //
  // Há um risco real do outro lado, e foi decisão do Audrei assumi-lo: lembrar
  // dos créditos no meio da compra pode desviar quem ia pagar R$ 69,90 para a
  // avulsa de R$ 9,90. A aposta é que quem escolheu a Retrospectiva quer as
  // fotos — e que parecer pegadinha custa mais caro que o desvio.
  //
  // Por isso o texto explica o que ESTE plano tem, não o que o crédito não
  // faz: a frase termina no valor da Retrospectiva, não na limitação.
  const creditoNaoVale = saldoCreditos > 0 && custoEmCreditos === null && !isFreeOrder && !ehUpgrade

  async function pagarComCredito() {
    setUsandoCredito(true)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) { setErrorMsg("Entre na sua conta para usar créditos."); setStatus("error"); return }
      const res = await fetch("/api/creditos/usar", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ orderId, productId }),
      })
      const d = await res.json().catch(() => ({}))
      if (d.success || d.jaPago) { router.replace(`/sucesso?orderId=${orderIdSucesso}&status=approved`); return }
      setErrorMsg(d.error ?? "Não foi possível usar seus créditos.")
      setStatus("error")
    } catch {
      setErrorMsg("Falha de conexão. Tente novamente.")
      setStatus("error")
    } finally {
      setUsandoCredito(false)
    }
  }

  async function submitFree() {
    setFreeSubmitting(true)
    try {
      const res = await fetch("/api/payments/free", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId,
          productId,
          deliveryOptionId: deliveryId,
          couponCode: couponRef.current || undefined,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (data.success || data.alreadyPaid) {
        router.replace(`/sucesso?orderId=${orderIdSucesso}&status=approved`)
        return
      }
      setErrorMsg(data.error ?? "Não foi possível concluir o pedido grátis.")
      setStatus("error")
    } catch {
      setErrorMsg("Falha de conexão. Tente novamente.")
      setStatus("error")
    } finally {
      setFreeSubmitting(false)
    }
  }

  function startPixPolling() {
    if (pollRef.current) clearInterval(pollRef.current)
    pollRef.current = setInterval(async () => {
      try {
        const d = await fetch(`/api/payments/status?orderId=${orderId}`, { cache: "no-store" }).then((r) => r.json())
        if (d?.paid) {
          if (pollRef.current) clearInterval(pollRef.current)
          const mp = d.mpPaymentId ? `&mpPaymentId=${d.mpPaymentId}` : ""
          router.replace(`/sucesso?orderId=${orderIdSucesso}&status=approved${mp}`)
        }
      } catch {}
    }, 4000)
  }

  async function copyPix() {
    if (!pixData?.qrCode) return
    try {
      await navigator.clipboard.writeText(pixData.qrCode)
    } catch {
      // Navegador de dentro do Instagram às vezes nega a área de transferência:
      // seleciona o código na tela pra pessoa copiar segurando o dedo.
      const el = document.getElementById("pix-codigo")
      if (el) { const r = document.createRange(); r.selectNodeContents(el); const sel = window.getSelection(); sel?.removeAllRanges(); sel?.addRange(r) }
      track("checkout", "pix_copia_falhou")
      setCopiaFalhou(true)
      return
    }
    track("checkout", "pix_copiado")
    setPixCopied(true)
    setTimeout(() => setPixCopied(false), 2500)
  }

  useEffect(() => () => { if (pollRef.current) clearInterval(pollRef.current) }, [])

  // O erro renderiza acima do Brick — sem isso, se o cliente já estava rolado
  // pra baixo preenchendo o cartão, a mensagem passa despercebida.
  // Chegou na tela de pagamento — penúltimo degrau do funil.
  useEffect(() => { track("checkout") }, [])

  useEffect(() => {
    if (status === "error") errorRef.current?.scrollIntoView({ behavior: "smooth", block: "center" })
  }, [status])

  // Auto-aplica cupom vindo na URL (link do e-mail de repescagem)
  useEffect(() => {
    if (couponInput.trim() && price > 0 && !coupon) applyCoupon()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [price])

  useEffect(() => {
    if (!orderId || !price) {
      router.push("/")
      return
    }

    const publicKey = process.env.NEXT_PUBLIC_MP_PUBLIC_KEY

    if (!publicKey) {
      setErrorMsg("Chave pública do Mercado Pago não configurada.")
      setStatus("error")
      return
    }

    let cancelled = false

    // Anti-duplo-pagamento: se o pedido já está pago, vai direto pro sucesso
    ;(async () => {
      try {
        const d = await fetch(`/api/orders/${orderId}`, { cache: "no-store" }).then((r) => r.json())
        if (d?.order?.email) { payerEmailRef.current = d.order.email; setOrderEmail(d.order.email); setEmailInput(d.order.email) }
        setWhatsPedido(typeof d?.order?.whatsapp === "string" ? d.order.whatsapp : "")
        if (d?.order?.paymentStatus === "PAID") {
          router.replace(`/sucesso?orderId=${orderIdSucesso}&status=approved`)
          return
        }
      } catch {
        // se a checagem falhar, segue o fluxo (a guarda do servidor ainda protege)
      }
      if (cancelled) return

      // Se já existe um PIX pendente para este pedido, retoma o MESMO QR (não gera outro)
      try {
        const s = await fetch(`/api/payments/status?orderId=${orderId}`, { cache: "no-store" }).then((r) => r.json())
        if (s?.paid) {
          const mp = s.mpPaymentId ? `&mpPaymentId=${s.mpPaymentId}` : ""
          router.replace(`/sucesso?orderId=${orderIdSucesso}&status=approved${mp}`)
          return
        }
        // Retoma o PIX pendente SÓ se ele é do mesmo plano e não cobra mais
        // que o preço desta tela (cupom/fidelidade podem ter baixado). Plano
        // trocado: segue pro formulário, e o /payments/create cancela o PIX
        // antigo ao gerar o novo. Antes retomava qualquer PIX pendente — quem
        // voltava do Premium pro Essencial via R$ 12,90 no topo e um QR de
        // R$ 99,90 embaixo (achado em 30/11/2026).
        const pag = s?.pagamento as { productId: string | null; amount: number } | null | undefined
        const mesmoPlano = !!pag && pag.productId === productId && pag.amount <= price + 0.01
        if (s?.pix?.qrCodeBase64 && mesmoPlano) {
          setPixData(s.pix)
          setPixValor(pag!.amount)
          setStatus("pix")
          startPixPolling()
          track("checkout", "pix_retomado")
          return
        }
        if (s?.pix?.qrCodeBase64) track("checkout", "pix_outro_plano")
      } catch {
        // segue para o formulário normal
      }
      if (cancelled) return

      // Carrega o SDK do MP no browser
      const script = document.createElement("script")
      script.src = "https://sdk.mercadopago.com/js/v2"
      script.async = true
      script.onload = () => initBrick(publicKey)
      script.onerror = () => {
        setErrorMsg("Falha ao carregar SDK de pagamento.")
        setStatus("error")
      }
      document.head.appendChild(script)
    })()

    return () => {
      cancelled = true
      controllerRef.current?.unmount()
    }
  }, [orderId, price])

  async function initBrick(publicKey: string) {
    const mp = new (window as any).MercadoPago(publicKey, { locale: "pt-BR" })
    const bricks = mp.bricks()

    const settings = {
      initialization: {
        amount: price,
        // Pré-preenche o pagador (e-mail do pedido) para o Brick NÃO pedir o e-mail no PIX
        ...(payerEmailRef.current ? { payer: { email: payerEmailRef.current } } : {}),
      },
      customization: {
        paymentMethods: {
          creditCard: "all",
          bankTransfer: "all",   // Pix
          ticket: [],             // Boleto — removido (fluxo com problema)
          mercadoPago: ["wallet_purchase"],
          maxInstallments: 5,
        },
        visual: {
          style: {
            theme: "dark",
            customVariables: {
              baseColor: "#f0196b",
              baseColorFirstVariant: "#d946ef",
              baseColorSecondVariant: "#f0196b",
              borderRadiusSmall: "8px",
              borderRadiusMedium: "12px",
              borderRadiusLarge: "16px",
            },
          },
        },
      },
      callbacks: {
        onReady: () => setStatus("ready"),
        onError: (error: any) => {
          console.error("[Brick error]", JSON.stringify(error))
          track("checkout", "erro_brick")
          const msg = error?.message || error?.cause || JSON.stringify(error) || "Erro desconhecido"
          setErrorMsg(`Erro ao carregar pagamento: ${msg}`)
          setStatus("error")
        },
        onSubmit: async ({ selectedPaymentMethod, formData }: any) => {
          setStatus("processing")
          try {
            const res = await fetch("/api/payments/create", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                orderId,
                productId,
                productName,
                price,
                deliveryOptionId: deliveryId,
                paymentMethod: selectedPaymentMethod,
                formData,
                couponCode: couponRef.current || undefined,
              }),
            })

            const data = await res.json()

            // Pedido já estava pago (corrida): manda pro sucesso em vez de erro
            if (data.alreadyPaid) {
              router.replace(`/sucesso?orderId=${orderIdSucesso}&status=approved`)
              return
            }

            if (!res.ok || !data.success) {
              track("checkout", "erro_pagamento")
              setErrorMsg(data.error ?? "Erro ao processar pagamento.")
              setStatus("error")
              return { error: data.error }
            }

            // PIX: mostra o QR na própria tela e aguarda a confirmação (webhook)
            if (data.pix?.qrCodeBase64) {
              setPixData(data.pix)
              setPixValor(null) // valor = total da tela, que foi o cobrado
              track("checkout", "pix_gerado")
              setStatus("pix")
              startPixPolling()
              return
            }

            // Cartão aprovado: vai para a tela de sucesso
            router.push(`/sucesso?orderId=${orderIdSucesso}&status=${data.status}&mpPaymentId=${data.paymentId}`)
          } catch {
            setErrorMsg("Falha de conexão. Tente novamente.")
            setStatus("error")
          }
        },
      },
    }

    controllerRef.current = await bricks.create("payment", "payment-brick-container", settings)
  }

  return (
    <div className="text-white font-sans" style={{ background: "#07060d" }}>
      <div className="hidden lg:block">
        <Header showButton={false} />
      </div>

      {/* Gradiente de fundo */}
      <div className="pointer-events-none fixed inset-0 z-0">
        <div className="absolute top-[-10%] left-[-5%] w-[55vw] h-[55vw] rounded-full blur-[120px] opacity-25"
             style={{ background: "radial-gradient(circle, #f0196b 0%, transparent 70%)" }} />
        <div className="absolute bottom-[-10%] right-[-5%] w-[45vw] h-[45vw] rounded-full blur-[120px] opacity-15"
             style={{ background: "radial-gradient(circle, #d946ef 0%, transparent 70%)" }} />
      </div>

      {/* Jornada completa */}
      <div className="relative z-10 border-b border-white/[0.06] px-4">
        {!ehUpgrade && <JourneyProgress current={4} />}
      </div>

      {/* Barra superior mobile */}
      <div className="lg:hidden relative z-10 px-5 pt-4 pb-2">
        <button
          onClick={() => router.back()}
          className="text-white/50 text-sm hover:text-white transition-colors"
        >
          ← Voltar
        </button>
      </div>

      <div className="relative z-10 min-h-screen lg:pt-24">
        <div className="max-w-2xl mx-auto px-5 py-4 lg:py-12">

          {/* Cabeçalho */}
          <div className="mb-6">
            <h1 className="text-2xl font-bold mb-1">Finalizar pagamento</h1>
            <div className="flex items-center justify-between">
              <p className="text-white/55 text-[15px]">{productName}</p>
              <div className="text-right">
                {vencedor.desconto > 0 && (
                  <p className="text-white/30 text-sm line-through">
                    R$ {price.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
                  </p>
                )}
                <p className="text-pink-400 font-bold text-lg">
                  R$ {displayTotal.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
                </p>
              </div>
            </div>

            {/* Desconto de fidelidade — só aparece quando é ele que está
                valendo; se o cupom for maior, o bloco do cupom já explica. */}
            {vencedor.origem === "fidelidade" && fid && (
              <div className="mt-4 rounded-xl px-4 py-3 border border-fuchsia-500/25 bg-fuchsia-500/10">
                <p className="text-fuchsia-200 text-sm font-semibold">
                  {fid.nivelIcone} {fid.percentual}% de desconto — {fid.nivelNome}
                </p>
                <p className="text-fuchsia-300/70 text-sm">
                  Benefício da sua carreira. Você economizou R$ {fid.desconto.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
                </p>
              </div>
            )}

            {/* Cupom de desconto */}
            <div className="mt-4">
              {coupon ? (
                <div className="flex items-center justify-between gap-2 rounded-xl px-4 py-3 border border-green-500/25 bg-green-500/8">
                  <div>
                    <p className="text-green-300 text-sm font-semibold">🎟️ {coupon.code} aplicado</p>
                    <p className="text-green-400/70 text-sm">Você economizou R$ {coupon.discount.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}</p>
                  </div>
                  <button onClick={removeCoupon} className="text-sm text-white/40 hover:text-white/70 transition-colors">Remover</button>
                </div>
              ) : (
                <div className="flex gap-2">
                  <input
                    value={couponInput}
                    onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); applyCoupon() } }}
                    placeholder="Tem um cupom?"
                    className="flex-1 bg-black/40 border border-white/10 rounded-xl px-3 py-2.5 text-sm outline-none focus:border-pink-500 uppercase placeholder:normal-case"
                  />
                  <button
                    onClick={applyCoupon}
                    disabled={checkingCoupon || !couponInput.trim()}
                    className="px-4 py-2.5 rounded-xl text-sm font-medium border border-pink-500/30 text-pink-300 hover:bg-pink-500/10 disabled:opacity-40 transition-colors"
                  >
                    {checkingCoupon ? "…" : "Aplicar"}
                  </button>
                </div>
              )}
              {couponMsg && <p className="text-red-400 text-sm mt-1.5">{couponMsg}</p>}
            </div>
          </div>

          {/* Indicador de carregamento */}
          {status === "loading" && (
            <div className="flex justify-center py-16">
              <div className="w-8 h-8 border-2 border-pink-500 border-t-transparent rounded-full animate-spin" />
            </div>
          )}

          {/* Processando */}
          {status === "processing" && (
            <div className="flex flex-col items-center py-16 gap-4">
              <div className="w-8 h-8 border-2 border-pink-500 border-t-transparent rounded-full animate-spin" />
              <p className="text-white/60 text-sm">Processando pagamento…</p>
            </div>
          )}

          {/* Erro */}
          {status === "error" && (
            <div ref={errorRef} className="mb-4 bg-red-500/10 border border-red-500/20 text-red-300 rounded-2xl p-4 text-sm">
              ❌ {errorMsg}
              <button onClick={() => setStatus("ready")} className="block mt-2 text-pink-400 underline text-sm">
                Tentar novamente
              </button>
            </div>
          )}

          {/* PIX — copia e cola PRIMEIRO, QR depois.
              Quase todo mundo paga pelo celular, e no celular não dá pra
              "apontar a câmera" pro QR que está na própria tela: o caminho é
              copiar o código e colar no app do banco. O texto antigo mandava
              apontar a câmera e o botão de copiar era secundário (30/11/2026).
              O QR fica pra quem está no computador. */}
          {status === "pix" && pixData && (
            <div className="flex flex-col items-center text-center">
              <div className="inline-flex items-center gap-2 bg-yellow-500/10 border border-yellow-500/20 text-yellow-300 rounded-full px-4 py-1.5 text-[13px] font-medium mb-4">
                ⏳ Aguardando pagamento via PIX
              </div>

              <p className="text-pink-400 font-bold text-2xl">
                R$ {(pixValor ?? displayTotal).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
              </p>

              <button
                onClick={copyPix}
                className="mt-5 w-full max-w-sm py-4 rounded-2xl text-base font-bold text-white transition-all hover:brightness-110"
                style={{ background: pixCopied ? "linear-gradient(135deg,#16a34a,#22c55e)" : "linear-gradient(135deg,#f0196b,#d946ef)", boxShadow: "0 4px 20px rgba(240,25,107,0.35)" }}
              >
                {pixCopied ? "✅ Código copiado! Agora cole no banco" : "📋 Copiar código PIX"}
              </button>

              <ol className="mt-5 w-full max-w-sm text-left space-y-2.5 text-[15px] text-white/75">
                <li className="flex gap-3"><span className="shrink-0 w-6 h-6 rounded-full bg-pink-500/20 text-pink-300 text-[13px] font-bold flex items-center justify-center">1</span><span>Toque em <strong className="text-white">Copiar código PIX</strong></span></li>
                <li className="flex gap-3"><span className="shrink-0 w-6 h-6 rounded-full bg-pink-500/20 text-pink-300 text-[13px] font-bold flex items-center justify-center">2</span><span>Abra o app do seu banco e escolha <strong className="text-white">PIX Copia e Cola</strong></span></li>
                <li className="flex gap-3"><span className="shrink-0 w-6 h-6 rounded-full bg-pink-500/20 text-pink-300 text-[13px] font-bold flex items-center justify-center">3</span><span>Cole o código e confirme. Pode voltar aqui depois: a tela segue sozinha quando o pagamento cair.</span></li>
              </ol>

              {copiaFalhou && (
                <p className="mt-4 max-w-sm text-[13px] text-yellow-300">
                  Seu navegador não deixou copiar sozinho. Segure o dedo no código abaixo e toque em Copiar.
                </p>
              )}
              <p id="pix-codigo" className={`break-all mt-4 max-w-sm font-mono select-all ${copiaFalhou ? "text-[13px] text-white/80 rounded-xl px-3 py-2 border border-yellow-500/30" : "text-[11px] text-white/35"}`}>{pixData.qrCode}</p>

              <div className="mt-6 w-full max-w-sm border-t border-white/10 pt-5 flex flex-col items-center">
                <p className="text-[13px] text-white/50 mb-3">Está no computador? Leia o QR Code com o celular:</p>
                <div className="bg-white p-3 rounded-2xl">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={`data:image/png;base64,${pixData.qrCodeBase64}`}
                    alt="QR Code PIX"
                    width={180}
                    height={180}
                    className="block"
                  />
                </div>
              </div>

              <div className="flex items-center gap-2 mt-6 text-white/50 text-sm">
                <span className="w-4 h-4 border-2 border-pink-500 border-t-transparent rounded-full animate-spin" />
                Assim que o pagamento for confirmado, seguimos automaticamente.
              </div>
            </div>
          )}

          {/* Confirmação do e-mail de acesso — reduz typo no e-mail do wizard */}
          {(status === "ready" || status === "loading") && orderEmail && (
            <div className="mb-4 rounded-2xl border border-pink-500/25 bg-pink-500/[0.06] px-4 py-3">
              {!editingEmail ? (
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[11px] text-white/45 uppercase tracking-wider">{ehUpgrade ? "Enviaremos o link das fotos para" : "Enviaremos o acesso da sua música para"}</p>
                    <p className="text-sm text-white font-medium truncate">📧 {orderEmail}</p>
                  </div>
                  <button onClick={() => { setEditingEmail(true); setEmailMsg("") }}
                    className="shrink-0 text-sm font-medium text-pink-300 hover:text-pink-200 underline underline-offset-2">
                    Não é esse? Editar
                  </button>
                </div>
              ) : (
                <div>
                  <p className="text-[11px] text-white/45 uppercase tracking-wider mb-1.5">Corrigir e-mail de acesso</p>
                  <div className="flex gap-2">
                    <input
                      type="email" value={emailInput} onChange={(e) => setEmailInput(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); saveEmail() } }}
                      className="flex-1 bg-black/40 border border-white/10 rounded-xl px-3 py-2.5 text-sm outline-none focus:border-pink-500"
                    />
                    <button onClick={saveEmail} disabled={savingEmail}
                      className="px-4 py-2.5 rounded-xl text-sm font-semibold text-white disabled:opacity-50 transition-all hover:brightness-110"
                      style={{ background: "linear-gradient(135deg, #f0196b, #d946ef)" }}>
                      {savingEmail ? "…" : "Salvar"}
                    </button>
                  </div>
                  {emailMsg && <p className="text-red-400 text-sm mt-1.5">{emailMsg}</p>}
                </div>
              )}
            </div>
          )}

          {/* WhatsApp opcional — só pra quem ainda não deu um */}
          {PEDIR_WHATS_NO_CHECKOUT && (status === "ready" || status === "loading") && whatsPedido === "" && !ehUpgrade && (
            <div className="mb-4 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3">
              <label htmlFor="whats-checkout" className="text-[13px] text-white/60">
                WhatsApp <span className="text-white/40">(opcional · avisamos quando a música ficar pronta)</span>
              </label>
              <input
                id="whats-checkout"
                type="tel" inputMode="tel" autoComplete="tel"
                value={whatsInput}
                onChange={(e) => setWhatsInput(mascaraWhats(e.target.value))}
                onBlur={salvarWhats}
                placeholder="(11) 99999-9999"
                className="mt-1.5 w-full bg-black/40 border border-white/10 rounded-xl px-3 py-2.5 text-base outline-none focus:border-pink-500"
              />
              {whatsMsg && <p className={`text-[13px] mt-1.5 ${whatsMsg.startsWith("✓") ? "text-emerald-300" : "text-red-400"}`}>{whatsMsg}</p>}
            </div>
          )}

          {/* Pagar com crédito do pacote.
              Fica ANTES do cartão/PIX no DOM, não só na intenção: na primeira
              versão este bloco foi inserido depois do container do Brick e
              aparecia EMBAIXO do botão "Pagar" — quem tinha crédito via
              primeiro o que não precisava, e a ação certa ficava no rodapé.
              Não esconde os meios de pagamento: é alternativa, não
              substituição, e alguém pode preferir guardar o crédito. */}
          {podeUsarCredito && status !== "processing" && status !== "pix" && (
            <div className="mb-5">
              <div className="rounded-2xl border border-fuchsia-500/30 bg-fuchsia-500/[0.08] p-4">
                <p className="text-sm font-semibold text-fuchsia-200">
                  💿 Você tem {saldoCreditos} {saldoCreditos === 1 ? "crédito" : "créditos"}
                </p>
                <p className="text-[13px] text-white/60 mt-1">
                  Esta música custa {custoEmCreditos} {custoEmCreditos === 1 ? "crédito" : "créditos"} do seu pacote — sem pagar nada agora.
                </p>
                <button
                  onClick={pagarComCredito}
                  disabled={usandoCredito}
                  className="mt-3 w-full py-3.5 rounded-xl text-sm font-bold text-white disabled:opacity-50 transition-all hover:brightness-110"
                  style={{ background: "linear-gradient(135deg,#f0196b,#d946ef)" }}
                >
                  {usandoCredito ? "Liberando sua música…" : `Usar ${custoEmCreditos} ${custoEmCreditos === 1 ? "crédito" : "créditos"}`}
                </button>
              </div>
              <p className="text-center text-[13px] text-white/35 mt-3">ou pague normalmente abaixo</p>
            </div>
          )}

          {/* Container do Brick — escondido no pedido grátis (não há o que cobrar).
              `data-zona-escura` é OBRIGATÓRIO aqui: o Brick é montado com
              `theme: "dark"` e pinta o próprio texto de branco, mas a regra de
              tema claro do projeto força fundo branco em todo input. O
              resultado era branco no branco — o e-mail do Pix chegava
              preenchido e ficava INVISÍVEL, com um "Formato inválido" embaixo
              de um campo que parecia vazio. A válvula desliga a regra clara
              nesta subárvore. */}
          <div
            id="payment-brick-container"
            data-zona-escura
            ref={brickRef}
            className={status === "processing" || status === "pix" || isFreeOrder ? "opacity-0 pointer-events-none h-0 overflow-hidden" : ""}
          />

          {/* Tem crédito, mas não vale aqui. Linha pequena, sem caixa colorida
              e sem botão: é informação, não oferta — competir com o botão de
              pagar seria o pior dos dois mundos. */}
          {creditoNaoVale && status !== "processing" && status !== "pix" && (
            <p className="mb-5 text-[13px] text-white/45 leading-relaxed">
              Seus {saldoCreditos} {saldoCreditos === 1 ? "crédito vale" : "créditos valem"} nas músicas avulsas.
              Este plano inclui a retrospectiva de fotos e o cartão para presentear, e é pago à parte.
            </p>
          )}

          {/* Pedido grátis — cupom zerou o total (ex.: 100% de teste) */}
          {isFreeOrder && status !== "processing" && status !== "pix" && (
            <div className="mt-2">
              <div className="mb-4 rounded-2xl border border-green-500/25 bg-green-500/[0.08] px-4 py-3 text-sm text-green-200">
                🎁 Este cupom cobre 100% do valor — seu pedido sai <strong>sem custo</strong>. É só concluir.
              </div>
              <button
                onClick={submitFree}
                disabled={freeSubmitting}
                className="w-full py-4 rounded-2xl text-base font-bold text-white disabled:opacity-50 transition-all hover:brightness-110"
                style={{ background: "linear-gradient(135deg, #16a34a, #22c55e)" }}
              >
                {freeSubmitting ? "Concluindo…" : "Concluir pedido grátis 🎁"}
              </button>
            </div>
          )}

          {/* Segurança */}
          {status !== "pix" && !isFreeOrder && (
            <>
              <p className="text-center text-sm text-white/30 mt-6">
                🔒 Pagamento 100% seguro via Mercado Pago
              </p>
              <p className="text-center text-[13px] text-white/30 mt-2 leading-relaxed">
                Ao pagar, você concorda com os{" "}
                <a href="/legal/termos-de-uso" className="underline hover:text-white/60">Termos de Uso</a>,{" "}
                <a href="/legal/politica-de-privacidade" className="underline hover:text-white/60">Política de Privacidade</a> e{" "}
                <a href="/legal/reembolso-e-cancelamento" className="underline hover:text-white/60">Política de Reembolso</a>.
              </p>
            </>
          )}

          {/* Voltar — desktop, no rodapé (mesmo padrão da tela /produtos) */}
          <div className="hidden lg:flex justify-between items-center mt-10">
            <button
              onClick={() => router.back()}
              className="transition-all px-7 py-3.5 rounded-2xl text-sm font-medium text-white/60 hover:text-white"
              style={{ background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.09)" }}
            >
              ← Voltar
            </button>
          </div>
        </div>
      </div>

      {/* Footer — desktop only (mesmo padrão das outras telas) */}
      <div className="hidden lg:block relative z-10">
        <Footer />
      </div>
    </div>
  )
}

// Dentro do app da Play Store não há checkout do Mercado Pago (regra de
// faturamento da Play — ver lib/canal.ts). Cobre quem chega aqui por link
// direto; os botões que levam ao checkout já somem no app.
function CheckoutNoApp() {
  return (
    <div className="min-h-screen flex items-center justify-center px-6" style={{ background: "#07060d" }}>
      <div className="max-w-sm w-full space-y-4">
        <AvisoCompraApp />
        <a href="/minha-musica?aba=pedidos" className="block text-center py-3 rounded-2xl text-base font-semibold text-white"
           style={{ background: "linear-gradient(135deg,#f0196b,#d946ef)" }}>
          Ver meus pedidos
        </a>
      </div>
    </div>
  )
}

export default function CheckoutPage() {
  const noApp = useBloquearCompraNoApp()
  if (noApp) return <CheckoutNoApp />
  // Ainda detectando (um instante): nada de pagamento montado.
  if (noApp === null) return (
    <div className="min-h-screen flex items-center justify-center" style={{ background: "#07060d" }}>
      <div className="w-8 h-8 border-2 border-pink-500 border-t-transparent rounded-full animate-spin" />
    </div>
  )
  return (
    <Suspense fallback={
      <div className="min-h-screen flex items-center justify-center" style={{ background: "#07060d" }}>
        <div className="w-8 h-8 border-2 border-pink-500 border-t-transparent rounded-full animate-spin" />
      </div>
    }>
      <CheckoutContent />
    </Suspense>
  )
}
