import type { createServerClient } from "@/lib/supabase"

type DB = ReturnType<typeof createServerClient>

// Fallback para pedido sem productId. Desde que as fotos passaram a ser
// enviadas só depois do pagamento, todo pedido que aceita foto já tem produto
// escolhido — isto virou defesa contra dado inconsistente, não caminho normal.
export const DEFAULT_PHOTO_LIMIT = 10

// Resolve o limite de fotos de um pedido a partir do produto escolhido (products.photo_limit).
// Sem produto ainda (ou produto sem o campo) → DEFAULT_PHOTO_LIMIT.
//
// `fotos_extra` (migração 081): fotos compradas À PARTE por quem tem plano sem
// fotos ("Adicionar fotos"). O limite é o MAIOR dos dois — nunca a soma, e o
// produto da música não é trocado (ver lib/fotosUpgrade.ts).
export async function getPhotoLimit(supabase: DB, orderId: string): Promise<number> {
  const { data: order } = await supabase
    .from("orders").select("productId, fotos_extra").eq("id", orderId).maybeSingle()
  if (!order?.productId) return DEFAULT_PHOTO_LIMIT

  const { data: product } = await supabase
    .from("products").select("photo_limit").eq("id", order.productId).maybeSingle()
  return Math.max(product?.photo_limit ?? DEFAULT_PHOTO_LIMIT, Number(order.fotos_extra ?? 0))
}

// Conta só as fotos do CLIENTE (exclui a capa gerada pela IA, que nunca consome o
// limite). Filtra pelo storage_path ("suno-cover-...") em vez de is_cover — esse
// campo também marca temporariamente a 1ª foto do próprio cliente como capa antes
// da IA gerar a definitiva (lib/suno/ingest.ts), e essa foto do cliente DEVE contar.
export async function countClientPhotos(supabase: DB, orderId: string): Promise<number> {
  const { count } = await supabase
    .from("order_photos")
    .select("id", { count: "exact", head: true })
    .eq("orderId", orderId)
    .not("storage_path", "like", "%suno-cover%")
  return count ?? 0
}
