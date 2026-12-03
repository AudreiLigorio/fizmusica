import { createServerClient } from "@/lib/supabase"

// `type`: "select" = botões com as `opcoes`; texto = campo, e aí `opcoes`
// são sugestões tocáveis. `essencial`: a letra sai errada sem ela (migração
// 080) — aparece na tela de estilo quando a história não trouxe.
export type WizardQuestion    = { id: string; label: string; sort_order: number; type?: string | null; essencial?: boolean | null; opcoes?: string[] | null }
// `perguntas_detalhe` (migração 083): a lista de onde sai o "Só mais uma
// pergunta" quando a história vem curta. A IA escolhe UMA (ou nenhuma).
export type WizardSubcategory = { id: string; label: string; emoji: string; slug: string; sort_order: number; perguntas_detalhe?: string[] | null; wizard_questions: WizardQuestion[] }
export type WizardOccasion    = { id: string; label: string; emoji: string; slug: string; wizard_subcategories: WizardSubcategory[] }

// Busca as ocasiões ativas (com subcategorias e perguntas) já ordenadas.
// Compartilhada entre a API (/api/wizard) e a renderização SSR da tela /criar.
export async function getWizardOccasions(): Promise<WizardOccasion[]> {
  const supabase = createServerClient()

  const { data: occasions, error } = await supabase
    .from("wizard_occasions")
    .select(`
      id, label, emoji, slug,
      wizard_subcategories (
        id, label, emoji, slug, sort_order, perguntas_detalhe,
        wizard_questions (
          id, label, sort_order, type, essencial, opcoes
        )
      )
    `)
    .eq("active", true)
    .order("sort_order", { ascending: true })

  if (error || !occasions) throw error ?? new Error("Sem dados de ocasiões")

  // Ordena subcategorias e perguntas
  return occasions.map((o: any) => ({
    ...o,
    wizard_subcategories: (o.wizard_subcategories ?? [])
      .sort((a: any, b: any) => a.sort_order - b.sort_order)
      .map((s: any) => ({
        ...s,
        wizard_questions: (s.wizard_questions ?? []).sort(
          (a: any, b: any) => a.sort_order - b.sort_order
        ),
      })),
  }))
}
