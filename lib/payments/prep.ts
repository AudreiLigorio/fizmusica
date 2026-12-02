import type { createServerClient } from "@/lib/supabase"
import { sendPaymentConfirmedEmail } from "@/app/services/emailService"
import { logOrderEvent } from "@/lib/orderEvents"
import { concederDiscosDoPedido, concederDiscoDeIndicacao } from "@/lib/fidelidade"
import { creditarPacoteDoPedido } from "@/lib/credits"
import { honrarPedidoVinculadoAoPacote } from "@/lib/creditos/pagarPedido"
import { aplicarUpgradeDoPedido } from "@/lib/fotosUpgrade"
import { getPhotoLimit } from "@/lib/photoLimit"
import crypto from "crypto"

type DB = ReturnType<typeof createServerClient>

// Idempotente: na PRIMEIRA confirmação de pagamento, gera o photo_token e envia o
// e-mail "aprove sua letra" (link tokenizado /preparar, sem login). Usado tanto
// pela rota de retorno (/api/payments/confirm) quanto pelo webhook do Mercado Pago,
// para que quem paga PIX e fecha a aba também receba o convite de ação.
//
// O claim do token é ATÔMICO (update ... where photo_token IS NULL): só "ganha" um
// dos caminhos, garantindo que o e-mail seja enviado uma única vez sem corrida.
export async function ensurePaymentPrep(supabase: DB, orderId: string): Promise<void> {
  // COMPRA DE "ADICIONAR FOTOS" (migração 081) também sai antes de tudo: não
  // tem letra, não gera disco (não é música nova) e não reserva photo_token —
  // ela libera as fotos na MÚSICA e manda o e-mail com o link de enviar.
  if (await aplicarUpgradeDoPedido(supabase, orderId)) return

  // PACOTE PRÉ-PAGO sai por aqui, antes de tudo.
  //
  // Um pedido de pacote não tem letra para aprovar nem foto para enviar —
  // ele só compra saldo. Seguir o preparo normal mandaria o e-mail "aprove
  // sua letra" para quem não tem letra nenhuma, e reservaria um photo_token
  // que nunca seria usado.
  //
  // Este é o ponto certo para o gancho porque é o ÚNICO lugar por onde todas
  // as confirmações de pagamento passam: webhook, /confirm, /free e as duas
  // rotas de reconciliação do admin. Pendurar em qualquer um deles
  // repetiria o erro que já quebrou o e-mail de música pronta e o cupom de
  // fidelidade — automação em só um dos caminhos.
  if (await creditarPacoteDoPedido(supabase, orderId)) {
    // Comprou o pacote de dentro do funil: 1 dos créditos paga AGORA a música
    // que motivou a compra. Sem isto a pessoa compra "para esta música" e a
    // música fica parada, não paga, sem o e-mail de aprovar a letra — e ela
    // nem desconfia, porque pagou.
    //
    // Roda aqui, no servidor, e não no retorno do checkout: quem paga PIX e
    // fecha a aba não volta para lugar nenhum. É o mesmo motivo pelo qual esta
    // função existe.
    await honrarPedidoVinculadoAoPacote(supabase, orderId)
    return
  }

  // Fidelidade ANTES do claim do token, de propósito: o claim tem saída
  // antecipada ("já preparado por outro caminho"), e pedido pago antes do
  // programa existir nunca passaria por aqui de novo. A concessão é
  // idempotente (índice único order_id+tipo), então repetir é inofensivo.
  await concederDiscosDoPedido(supabase, orderId)
  await concederDiscoDeIndicacao(supabase, orderId)

  const token = crypto.randomUUID()
  const { data: claimed, error } = await supabase
    .from("orders")
    .update({ photo_token: token })
    .eq("id", orderId)
    .is("photo_token", null)
    .select("nome, email, photo_token")

  if (error) {
    console.error("[prep] falha ao reivindicar photo_token:", error.message)
    return
  }
  if (!claimed || claimed.length === 0) return // já preparado por outro caminho

  const o = claimed[0]
  await logOrderEvent(supabase, orderId, "pagamento_confirmado")
  const baseUrl = process.env.NEXT_PUBLIC_BASE_URL ?? "https://fizmusica.com.br"
  const prepUrl = `${baseUrl}/preparar/${o.photo_token}`
  // O e-mail citava "adicionar fotos" para todo mundo — inclusive o Essencial,
  // que não tem fotos. Desde que as fotos são vendidas à parte, prometer de
  // graça o que custa R$ 69,90 vira reclamação.
  const comFotos = (await getPhotoLimit(supabase, orderId)) > 0
  const r = await sendPaymentConfirmedEmail({ nome: o.nome, email: o.email, prepUrl, comFotos })
  if (!r.ok) console.error("[prep] e-mail 'aprovar letra' falhou:", r.error)

  // Rede de segurança: se o cliente pagou com um e-mail diferente do wizard, envia
  // o link de acesso para lá também. Defensivo: se a coluna payer_email ainda não
  // existe (migração 019 pendente), o select retorna erro e seguimos sem o 2º envio.
  const { data: pay } = await supabase
    .from("payments")
    .select("payer_email")
    .eq("orderId", orderId)
    .maybeSingle()
  const payerEmail = (pay as { payer_email?: string | null } | null)?.payer_email?.trim().toLowerCase()
  if (payerEmail && payerEmail !== (o.email ?? "").trim().toLowerCase()) {
    const r2 = await sendPaymentConfirmedEmail({ nome: o.nome, email: payerEmail, prepUrl, comFotos })
    if (!r2.ok) console.error("[prep] e-mail 'aprovar letra' (pagador) falhou:", r2.error)
  }
}
