import { NextResponse } from "next/server"
import { randomUUID } from "crypto"
import { createServerClient } from "@/lib/supabase"
import { elegivelParaFotos, produtoDeFotos, UPGRADE_FOTOS_ID } from "@/lib/fotosUpgrade"

// Abre a compra de "Adicionar fotos" (migração 081) para uma música já paga.
//
// A credencial é o `photo_token` da MÚSICA — o mesmo do link "aprove sua
// letra" e da página de enviar fotos. Sem login de propósito: a oferta chega
// pelo e-mail de entrega, e exigir conta ali perderia a venda.
//
// Cria (ou reaproveita) um pedido à parte, ligado à música por
// `upgrade_de_pedido`, e devolve o que o /checkout precisa. Reaproveitar o
// pedido em aberto evita um pedido novo a cada clique e mantém o PIX já
// gerado pagável (o checkout retoma o PIX do mesmo pedido).

const MENSAGEM: Record<string, { texto: string; status: number }> = {
  nao_encontrado: { texto: "Link inválido.", status: 404 },
  nao_pago:       { texto: "Esta música ainda não foi paga.", status: 409 },
  ja_tem_fotos:   { texto: "Esta música já tem fotos liberadas.", status: 409 },
  nao_e_musica:   { texto: "Este pedido não é uma música.", status: 400 },
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}))
  const token = String((body as { token?: unknown }).token ?? "").trim()

  const supabase = createServerClient()
  const el = await elegivelParaFotos(supabase, { photoToken: token })
  if (!el.ok) {
    const m = MENSAGEM[el.motivo]
    return NextResponse.json({ error: m.texto, motivo: el.motivo }, { status: m.status })
  }

  const produto = await produtoDeFotos(supabase)
  if (!produto) {
    return NextResponse.json({ error: "Compra indisponível no momento." }, { status: 503 })
  }

  const { data: aberto } = await supabase
    .from("orders")
    .select("id")
    .eq("upgrade_de_pedido", el.order.id)
    .eq("paymentStatus", "UNPAID")
    .order("createdAt", { ascending: false })
    .limit(1)
    .maybeSingle()

  let orderId = aberto?.id as string | undefined
  if (!orderId) {
    orderId = randomUUID()
    const agora = new Date().toISOString()
    // `email`, `whatsapp` e `emotion` são NOT NULL e vão como string vazia
    // quando não há valor — mesmo caminho do pedido de pacote. Estilo/voz/
    // emoção vazios e `lyricsApproved` falso mantêm o pedido fora da fila de
    // produção e da trava de pacote (que reconhece música pelo briefing).
    const { error } = await supabase.from("orders").insert({
      id: orderId,
      createdAt: agora,
      updatedAt: agora,
      nome: el.order.nome || "Cliente",
      email: el.order.email,
      whatsapp: el.order.whatsapp ?? "",
      emotion: "",
      context: "Adicionar fotos",
      subcategory: "Adicionar fotos",
      musicalStyle: "",
      voiceType: "",
      status: "PENDING",
      paymentStatus: "UNPAID",
      productId: UPGRADE_FOTOS_ID,
      userId: el.order.userId,
      honoree_consent: false,
      is_revision: false,
      recovery_stage: 0,
      lyricsApproved: false,
      lyricsReprocessCount: 0,
      upgrade_de_pedido: el.order.id,
    })
    if (error) {
      console.error("[adicionar-fotos] falha ao criar pedido", error.message)
      return NextResponse.json({ error: "Não foi possível iniciar a compra." }, { status: 500 })
    }
  }

  return NextResponse.json({
    orderId,
    productId: UPGRADE_FOTOS_ID,
    productName: "Adicionar fotos",
    price: produto.preco,
    fotos: produto.fotos,
  })
}
