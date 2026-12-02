import { NextResponse } from "next/server"
import MercadoPago, { Payment } from "mercadopago"
import { createServerClient } from "@/lib/supabase"

export const dynamic = "force-dynamic"

const client = new MercadoPago({ accessToken: process.env.MP_ACCESS_TOKEN! })

// Consulta o status do pagamento do pedido — usado pelo polling do PIX.
// Olha tanto o banco (atualizado pelo webhook) quanto o próprio MP (caso o
// webhook atrase), de forma que a tela avance assim que o pagamento cair.
export async function GET(req: Request) {
  const orderId = new URL(req.url).searchParams.get("orderId")
  if (!orderId) return NextResponse.json({ error: "orderId obrigatório" }, { status: 400 })

  const supabase = createServerClient()

  const { data: order } = await supabase
    .from("orders").select("paymentStatus").eq("id", orderId).maybeSingle()

  const { data: pay } = await supabase
    .from("payments").select("mpPaymentId, productId, amount").eq("orderId", orderId).maybeSingle()

  let mpStatus: string | null = null
  let pix: { qrCodeBase64: string; qrCode: string } | null = null
  if (pay?.mpPaymentId) {
    try {
      const p = await new Payment(client).get({ id: pay.mpPaymentId })
      mpStatus = p.status ?? null
      // Se for um PIX ainda pendente, devolve o QR para a tela retomar sem gerar outro
      const tx = (p as any)?.point_of_interaction?.transaction_data
      if (mpStatus === "pending" && tx?.qr_code_base64) {
        pix = { qrCodeBase64: tx.qr_code_base64, qrCode: tx.qr_code }
      }
    } catch {
      // ignora — cai no status do banco
    }
  }

  const paid = order?.paymentStatus === "PAID" || mpStatus === "approved"

  // Plano e valor do PIX pendente: o checkout só retoma este QR se a pessoa
  // voltou pro MESMO plano. Sem isso, quem gerava PIX do Premium (R$ 99,90),
  // voltava e escolhia o Essencial via "Essencial — R$ 12,90" no topo e o QR
  // antigo de R$ 99,90 embaixo (achado em 30/11/2026).
  const res = NextResponse.json({
    paid, mpStatus, mpPaymentId: pay?.mpPaymentId ?? null, pix,
    pagamento: pix ? { productId: pay?.productId ?? null, amount: Number(pay?.amount ?? 0) } : null,
  })
  res.headers.set("Cache-Control", "no-store")
  return res
}
