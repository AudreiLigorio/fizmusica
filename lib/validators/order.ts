import { z } from "zod"

export const answerSchema = z.object({
  question:    z.string().min(1),
  answer:      z.string().min(1),
  position:    z.number().int().nonnegative(),
  context:     z.string().min(1),
  subcategory: z.string().min(1),
})

export const createOrderSchema = z.object({
  nome:         z.string().min(2, "Nome obrigatório"),
  email:        z.email("E-mail inválido"),
  // Opcional desde 02/12/2026: o link da música vai por e-mail, e o WhatsApp
  // passou a ser pedido (opcional) só no pagamento. A coluna é NOT NULL, então
  // ausente vira string vazia. Se vier, tem que parecer um telefone.
  whatsapp:     z.string().max(20).optional().default("")
                  .refine((v) => v === "" || v.replace(/\D/g, "").length >= 10, "WhatsApp inválido"),
  context:      z.string().min(1, "Ocasião obrigatória"),
  subcategory:  z.string().min(1, "Subcategoria obrigatória"),
  musicalStyle: z.string().min(1, "Estilo musical obrigatório"),
  voiceType:    z.string().min(1, "Tipo de voz obrigatório"),
  emotion:      z.string().min(1, "Emoção obrigatória"),
  answers:      z.array(answerSchema).min(1, "Respostas obrigatórias"),
  honoreeName:  z.string().optional(),
  // Referência musical livre ("tipo Legião Urbana"). OPCIONAL — o wizard
  // funciona sem ela, e a maioria dos pedidos não terá.
  //
  // Precisa estar declarada aqui: o Zod DESCARTA campo não declarado, então
  // sem esta linha a referência chegava e era jogada fora em silêncio, sem
  // erro nenhum — o pedido salvava com style_reference nulo e o cliente
  // nunca saberia que o que digitou não foi usado.
  //
  // Teto de 120 pra bater com o maxLength do campo na tela.
  styleReference: z.string().max(120).optional(),
  // Sessão do wizard: usada só pra reaproveitar a letra da prévia como rascunho
  // inicial do pedido, e apenas se a assinatura do conteúdo ainda bater.
  sessionId:    z.string().optional(),
  // Consentimento (prova LGPD)
  termsAccepted:  z.boolean().optional(),
  termsVersion:   z.string().optional(),
  honoreeConsent: z.boolean().optional(),
})

export type CreateOrderInput = z.infer<typeof createOrderSchema>
