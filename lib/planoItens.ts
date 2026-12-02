// "O que vem no seu pacote": montado dos AJUSTES do produto no admin (não do
// texto livre), pra nunca mentir quando um plano muda. O ✗ das fotos é o
// ponto: quem fica no Essencial precisa ver ANTES de pagar que não leva foto —
// é a frustração mais provável da escolha.
//
// Fonte única pra /produtos e pra tela da letra no /criar (desde 02/12/2026 a
// escolha do plano acontece logo abaixo da letra revelada). Se as duas listas
// divergissem, a mesma pessoa leria promessas diferentes em duas telas.

export type PlanoComAjustes = {
  photo_limit?: number | null
  feat_lyrics_sync?: boolean | null
  feat_qrcode?: boolean | null
  feat_revision?: boolean | null
  category?: string | null
}

export type ItemPacote = { ok: boolean; texto: string }

export function itensDoPacote(p: PlanoComAjustes): ItemPacote[] {
  const fotos = p.photo_limit ?? 0
  const itens: ItemPacote[] = [
    { ok: true, texto: "Música personalizada com capa exclusiva" },
    { ok: true, texto: "2 versões pra você escolher" },
  ]
  if (p.feat_lyrics_sync) itens.push({ ok: true, texto: "Letra sincronizada com a música" })
  itens.push(fotos > 0
    ? { ok: true, texto: `Até ${fotos} fotos de vocês passando com a música` }
    : { ok: false, texto: "Sem fotos" })
  if (p.feat_qrcode) itens.push({ ok: true, texto: "Cartão com QR Code pra entregar" })
  if (p.feat_revision) itens.push({ ok: true, texto: "Ajustes inclusos" })
  if (p.category === "DIGITAL_PHYSICAL") itens.push({ ok: true, texto: "Caixa física com frete grátis" })
  itens.push({ ok: true, texto: "Link pra compartilhar e publicar no SpotFiz" })
  return itens
}

/** Resumo de uma linha pro plano FECHADO na lista ("15 fotos, QR, ajustes"). */
export function destaqueDoPlano(p: PlanoComAjustes): string {
  const fotos = p.photo_limit ?? 0
  const partes = [fotos > 0 ? `${fotos} fotos` : "sem fotos"]
  if (p.feat_qrcode) partes.push("QR Code")
  if (p.feat_revision) partes.push("ajustes")
  return partes.join(", ")
}
