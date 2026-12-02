import type { createServerClient } from "@/lib/supabase"
import { logOrderEvent } from "@/lib/orderEvents"
import { sendFotosLiberadasEmail } from "@/app/services/emailService"

type DB = ReturnType<typeof createServerClient>

// ── "Adicionar fotos" depois da compra (fase 3 do funil em 4 telas) ──
//
// Quem comprou um plano sem fotos (Essencial) compra as fotos à parte, pelo
// VALOR CHEIO — decisão do Audrei: cobrar a diferença ensinaria a comprar o
// barato e subir depois. Duas opções (082): `upgrade-fotos` (espelha a
// Retrospectiva) e `upgrade-fotos-premium` (espelha a Retrospectiva Premium:
// mais fotos + QR Code + revisão). As duas aceitam cupom.
//
// A compra é um PEDIDO próprio, ligado à música por `upgrade_de_pedido`
// (migração 081). Ao pagar, a música ganha `fotos_extra` (e, no premium,
// `qrcode_extra`/`revisao_extra`); o recurso efetivo é o do plano somado ao
// comprado (lib/planFeatures.ts). O produto da música não
// muda: o webhook reconcilia `orders.productId` com o pagamento original e
// desfaria a troca.

export const UPGRADE_FOTOS_ID = "upgrade-fotos"
/** Opção premium (migração 082): mais fotos + QR Code + revisão. */
export const UPGRADE_FOTOS_PREMIUM_ID = "upgrade-fotos-premium"
/** Todos os produtos de "Adicionar fotos". A ordem não importa: a tela ordena por preço. */
export const UPGRADE_IDS = [UPGRADE_FOTOS_ID, UPGRADE_FOTOS_PREMIUM_ID] as const

export function ehProdutoDeFotos(productId: string | null | undefined): boolean {
  return !!productId && (UPGRADE_IDS as readonly string[]).includes(productId)
}

/** Uma opção de compra, lida do banco — preço e recursos nunca fixos no código. */
export type OpcaoDeFotos = {
  id: string
  nome: string
  preco: number
  fotos: number
  qrcode: boolean
  revisao: boolean
  premium: boolean
}

/** Quantas fotos a compra libera quando o produto não diz (defesa). */
const FOTOS_PADRAO = 15

const baseUrl = () => (process.env.NEXT_PUBLIC_BASE_URL ?? "https://fizmusica.com.br").replace(/\/$/, "")

/** Endereço da página de compra, a partir do token da música. */
export function linkAdicionarFotos(photoToken: string): string {
  return `${baseUrl()}/adicionar-fotos/${photoToken}`
}

/**
 * Se o pedido é uma compra de "Adicionar fotos", libera as fotos na música e
 * devolve `true` — quem chama (ensurePaymentPrep) PARA aí: esta compra não tem
 * letra para aprovar, e o preparo normal mandaria o e-mail "aprove sua letra".
 *
 * Idempotente: a confirmação de pagamento tem vários caminhos (webhook,
 * /confirm, cartão aprovado na hora, conciliação do admin). O `update ... where
 * fotos_extra < N` faz só UM deles ganhar — e só esse registra o histórico e
 * manda o e-mail.
 */
export async function aplicarUpgradeDoPedido(supabase: DB, orderId: string): Promise<boolean> {
  const { data: compra } = await supabase
    .from("orders")
    .select("id, paymentStatus, upgrade_de_pedido, products(photo_limit, feat_qrcode, feat_revision)")
    .eq("id", orderId)
    .maybeSingle()

  const alvoId = (compra as { upgrade_de_pedido?: string | null } | null)?.upgrade_de_pedido
  if (!compra || !alvoId) return false // não é upgrade: segue o fluxo normal

  // Daqui pra baixo é upgrade, e todo caminho devolve true.
  if (compra.paymentStatus !== "PAID") return true

  const produto = (Array.isArray(compra.products) ? compra.products[0] : compra.products) as
    { photo_limit?: number | null; feat_qrcode?: boolean | null; feat_revision?: boolean | null } | null
  const fotos = Number(produto?.photo_limit ?? FOTOS_PADRAO) || FOTOS_PADRAO
  // Cópia do que foi vendido (082): mexer no produto depois não muda quem já
  // comprou. `=== true` porque, no produto de fotos, coluna nula é "não vem".
  const qrcode = produto?.feat_qrcode === true
  const revisao = produto?.feat_revision === true

  const { data: ganhou, error } = await supabase
    .from("orders")
    .update({
      fotos_extra: fotos,
      // Só liga, nunca desliga: o plano da música pode já ter o recurso.
      ...(qrcode ? { qrcode_extra: true } : {}),
      ...(revisao ? { revisao_extra: true } : {}),
      updatedAt: new Date().toISOString(),
    })
    .eq("id", alvoId)
    .lt("fotos_extra", fotos)
    .select("id, nome, email, photo_token")

  if (error) {
    console.error("[fotosUpgrade] falha ao liberar fotos:", alvoId, error.message)
    return true
  }
  if (!ganhou?.length) return true // já liberado por outro caminho

  const alvo = ganhou[0] as { id: string; nome: string | null; email: string | null; photo_token: string | null }
  const extras = [qrcode ? "QR Code" : null, revisao ? "revisão" : null].filter(Boolean).join(" + ")
  await logOrderEvent(supabase, alvo.id, "fotos_adicionadas",
    `Compra ${orderId}: até ${fotos} fotos${extras ? ` + ${extras}` : ""}`, "system")

  if (alvo.email) {
    const fotosUrl = alvo.photo_token
      ? `${baseUrl()}/pedido/${alvo.photo_token}/fotos`
      : `${baseUrl()}/minha-musica?orderId=${alvo.id}`
    const r = await sendFotosLiberadasEmail({ nome: alvo.nome ?? "", email: alvo.email, fotosUrl, fotos, qrcode, revisao })
    if (!r.ok) console.error("[fotosUpgrade] e-mail de fotos liberadas falhou:", r.error)
  }
  return true
}

/**
 * Trava dos caminhos de pagamento (cartão/PIX, cupom de 100%, crédito). O
 * produto vem do navegador, então sem isto daria para:
 *   - pagar a compra de fotos com um plano mais barato (Essencial por crédito);
 *   - pagar uma música com o produto de fotos (inativo, mas existe).
 * Devolve a mensagem de recusa, ou `null` quando está tudo certo.
 */
export async function recusaDeUpgrade(supabase: DB, orderId: string, productId: string): Promise<string | null> {
  const { data: order } = await supabase
    .from("orders").select("upgrade_de_pedido").eq("id", orderId).maybeSingle()
  if (!order) return null // pedido inexistente: quem chama já recusa
  const ehUpgrade = !!(order as { upgrade_de_pedido?: string | null }).upgrade_de_pedido
  if (ehUpgrade && !ehProdutoDeFotos(productId)) return "Esta compra é só das fotos da sua música."
  if (!ehUpgrade && ehProdutoDeFotos(productId)) return "As fotos avulsas são compradas a partir de uma música já paga."
  return null
}

export type Elegibilidade =
  | { ok: true; order: { id: string; nome: string; email: string; whatsapp: string | null; userId: string | null; photoToken: string | null } }
  | { ok: false; motivo: "nao_encontrado" | "nao_pago" | "ja_tem_fotos" | "nao_e_musica" }

/**
 * A música (pelo token dela) pode receber a compra de fotos?
 * Só música PAGA, de plano sem fotos, que ainda não comprou as fotos — e que
 * seja música de verdade (nem pacote, nem outra compra de fotos).
 */
export async function elegivelParaFotos(
  supabase: DB,
  chave: { photoToken: string } | { orderId: string },
): Promise<Elegibilidade> {
  const [coluna, valor] = "photoToken" in chave ? ["photo_token", chave.photoToken] : ["id", chave.orderId]
  if (!valor || valor.length < 10) return { ok: false, motivo: "nao_encontrado" }
  const { data: o } = await supabase
    .from("orders")
    .select("id, nome, email, whatsapp, userId, photo_token, paymentStatus, fotos_extra, upgrade_de_pedido, products(photo_limit, credits_granted)")
    .eq(coluna, valor)
    .maybeSingle()
  if (!o) return { ok: false, motivo: "nao_encontrado" }

  const produto = (Array.isArray(o.products) ? o.products[0] : o.products) as
    { photo_limit?: number | null; credits_granted?: number | null } | null
  if (o.upgrade_de_pedido || (produto?.credits_granted ?? 0) > 0) return { ok: false, motivo: "nao_e_musica" }
  if (o.paymentStatus !== "PAID") return { ok: false, motivo: "nao_pago" }

  // Mesma regra do limite efetivo (lib/photoLimit.ts): produto sem o campo
  // conta como plano com fotos — não se vende o que o cliente já tem.
  const limite = Math.max(produto ? (produto.photo_limit ?? 10) : 10, Number(o.fotos_extra ?? 0))
  if (limite > 0) return { ok: false, motivo: "ja_tem_fotos" }

  return { ok: true, order: { id: o.id, nome: o.nome ?? "", email: o.email ?? "", whatsapp: o.whatsapp ?? null, userId: o.userId ?? null, photoToken: o.photo_token ?? null } }
}

/**
 * As opções à venda (simples e premium), da mais barata para a mais cara.
 * Lidas do banco — o admin muda preço e recursos em Produtos. Uma opção
 * apagada some da tela sem quebrar a outra.
 */
export async function opcoesDeFotos(supabase: DB): Promise<OpcaoDeFotos[]> {
  const { data } = await supabase
    .from("products")
    .select("id, name, price, photo_limit, feat_qrcode, feat_revision")
    .in("id", UPGRADE_IDS as unknown as string[])
  return (data ?? [])
    .map((p) => ({
      id: p.id as string,
      nome: p.name as string,
      preco: Number(p.price),
      fotos: Number(p.photo_limit ?? FOTOS_PADRAO) || FOTOS_PADRAO,
      qrcode: p.feat_qrcode === true,
      revisao: p.feat_revision === true,
      premium: p.id === UPGRADE_FOTOS_PREMIUM_ID,
    }))
    .filter((o) => Number.isFinite(o.preco) && o.preco > 0)
    .sort((a, b) => a.preco - b.preco)
}

/**
 * Oferta para o e-mail de entrega: só para música elegível e com token (a
 * página de compra é aberta pelo token, sem login). `null` = não oferecer.
 */
export async function ofertaDeFotos(
  supabase: DB,
  orderId: string,
): Promise<{ url: string; preco: number; fotos: number; aPartirDe: boolean } | null> {
  try {
    const el = await elegivelParaFotos(supabase, { orderId })
    if (!el.ok || !el.order.photoToken) return null
    const opcoes = await opcoesDeFotos(supabase)
    if (!opcoes.length) return null
    // A frase do e-mail fala da mais barata ("a partir de") e do máximo de fotos.
    return {
      url: linkAdicionarFotos(el.order.photoToken),
      preco: opcoes[0].preco,
      fotos: Math.max(...opcoes.map((o) => o.fotos)),
      aPartirDe: opcoes.length > 1,
    }
  } catch {
    return null // oferta é enfeite do e-mail: nunca derruba a entrega
  }
}
