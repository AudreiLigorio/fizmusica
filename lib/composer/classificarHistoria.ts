import { getWizardOccasions } from "@/lib/wizard"
import { getComposerSettings } from "@/lib/composer/settings"
import { gerarJson } from "@/lib/composer/gemini"
import { PERGUNTA_EXTRA_MAX, EMOCOES, EMOCOES_VISIVEIS } from "@/lib/wizardHistoria"
import { RITMOS } from "@/lib/ritmo"

// ── Wizard "campo primeiro" (versão B): tema e pergunta extra pela IA ──
//
// Recebe a história livre e devolve:
//   - o tema e o subtema, ESCOLHIDOS ENTRE OS LABELS REAIS do catálogo do
//     wizard (o modelo responde o NÚMERO da opção, nunca escreve o label — um
//     label inventado ou com acento diferente quebraria o contexto da letra,
//     o admin e o filtro de ocasião). Número fora da lista = falha.
//   - uma pergunta extra, só quando a história veio sem detalhe concreto.
//     Desde 03/12/2026 (migração 083) a IA NÃO escreve a pergunta: escolhe o
//     CÓDIGO de uma das "perguntas de detalhe" que o Audrei cadastrou no admin
//     pra subcategoria. As escritas na hora saíam toscas ("Como vocês reagiram
//     ao descobrir a gravidez ou o que você mais admira nela?" — duas numa).
//     Subcategoria sem lista = sem pergunta extra.
//
// Falhou (Gemini fora, timeout, resposta estranha)? Devolve null e o wizard
// pede pra pessoa escolher o tema numa lista — nunca trava a jornada.

// A "Composição Livre" fica fora: na B a pessoa veio pra homenagear alguém
// (e a letra pronta tem a porta dela, o link "Já tem a letra pronta?").
const FORA = "Composição Livre"

// História longa já tem detalhe de sobra: não pergunta nada, mesmo que o
// modelo sugira. Evita uma tela a mais pra quem já se empenhou.
const SEM_PERGUNTA_ACIMA_DE = 600

const TIMEOUT_MS = 12_000

export type Classificacao = {
  context: string
  subcategory: string
  pergunta: string | null
  /** Rótulos das perguntas ESSENCIAIS da ocasião que a história não trouxe. */
  essenciais: string[]
  /** Até 3 ritmos da lista oficial que combinam (só SUGESTÃO: selo "combina"). */
  ritmos: string[]
  /** 6 emoções da lista, na ordem em que combinam com a história. */
  emocoes: string[]
}

type Opcao = { context: string; subcategory: string; essenciais: string[]; detalhes: string[] }

// Catálogo em memória por 5 min (mesmo prazo do /criar): sem isso cada
// história esperava uma consulta a mais antes de chegar no Gemini.
let cacheOpcoes: { em: number; opcoes: Opcao[] } | null = null
async function opcoesDoCatalogo(): Promise<Opcao[]> {
  if (cacheOpcoes && Date.now() - cacheOpcoes.em < 5 * 60 * 1000) return cacheOpcoes.opcoes
  const ocasioes = await getWizardOccasions()
  const opcoes = ocasioes
    .filter((o) => o.label !== FORA)
    .flatMap((o) => o.wizard_subcategories.map((s) => ({
      context: o.label,
      subcategory: s.label,
      essenciais: s.wizard_questions.filter((q) => q.essencial).map((q) => q.label),
      detalhes: (s.perguntas_detalhe ?? []).map((x) => x.trim()).filter(Boolean),
    })))
  if (opcoes.length) cacheOpcoes = { em: Date.now(), opcoes }
  return opcoes
}

const PROMPT = `Você ajuda um site brasileiro que transforma histórias em músicas personalizadas.
Recebe a história que a pessoa escreveu, o nome de quem vai receber a música, uma dica opcional de ocasião e uma lista NUMERADA de ocasiões.

Responda SOMENTE um JSON: {"opcao": <número>, "pergunta": <código ou null>, "faltam": [<códigos>], "ritmos": [<números>], "emocoes": [<números>]}

"opcao": o número da ocasião da lista que melhor descreve a música. Na dúvida entre parecidas, prefira a mais geral. Se nada encaixar, escolha a que mais se aproxima.

"pergunta": o CÓDIGO (D1, D2…) de UMA das PERGUNTAS DE DETALHE listadas abaixo da ocasião que você escolheu, OU null. Nunca escreva uma pergunta: só o código.
- Use null quando a história já tem detalhes concretos (um momento, um lugar, um jeito da pessoa, algo que viveram).
- Escolha uma quando a história for genérica (ex.: "ela é especial, amo muito"), a que pede o que MAIS FALTA para a letra.
- Não escolha pergunta que a história já responde.
- Ocasião sem perguntas de detalhe → null.

"faltam": dos DADOS ESSENCIAIS listados abaixo da ocasião que você escolheu (códigos E1, E2…), os que a história NÃO responde. Ex.: chá revelação em que a pessoa não disse se é menino ou menina → inclua o código dessa pergunta. Se a história já responde, não inclua. Ocasião sem dados essenciais → [].

"ritmos": até 3 números da lista RITMOS que combinam com a história e a ocasião (ex.: despedida → algo calmo; festa → algo animado). Em dúvida, prefira os mais populares no Brasil.

"emocoes": exatamente ${EMOCOES_VISIVEIS} números da lista EMOÇÕES, do que mais combina para o que menos combina. Em despedida e luto, nada de alegre ou divertido.`

/**
 * Aquece a função e os caches (catálogo + configurações) enquanto a pessoa
 * ainda digita. Medido no ar em 26/11: 1ª chamada depois de um tempo parado
 * ~8 s; aquecida, ~2 s. O wizard chama no 1º caractere digitado.
 */
export async function aquecerClassificacao(): Promise<void> {
  await Promise.all([opcoesDoCatalogo(), getComposerSettings()]).catch(() => {})
}

export async function classificarHistoria(opts: {
  historia: string
  nome: string
  dica?: string | null
  /** Ocasião já escolhida à mão ("Trocar"): só reavalia essenciais e sugestões. */
  fixo?: { context: string; subcategory: string } | null
}): Promise<Classificacao | null> {
  try {
    const [catalogo, settings] = await Promise.all([opcoesDoCatalogo(), getComposerSettings()])
    const opcoes = opts.fixo
      ? catalogo.filter((o) => o.context === opts.fixo!.context && o.subcategory === opts.fixo!.subcategory)
      : catalogo
    if (!opcoes.length) return null

    // Essenciais numerados em sequência única (E1, E2…) pra IA responder
    // códigos, nunca o texto da pergunta — mesmo motivo do número da opção.
    const codigos: { codigo: string; label: string; opcao: number }[] = []
    // Perguntas de detalhe em outra sequência (D1, D2…), pelo mesmo motivo.
    const detalhes: { codigo: string; label: string; opcao: number }[] = []
    const lista = opcoes.map((o, i) => {
      const linhas = [`${i + 1}. ${o.context} — ${o.subcategory}`]
      for (const e of o.essenciais) {
        const codigo = `E${codigos.length + 1}`
        codigos.push({ codigo, label: e, opcao: i })
        linhas.push(`   dado essencial ${codigo}: ${e}`)
      }
      for (const d of o.detalhes) {
        const codigo = `D${detalhes.length + 1}`
        detalhes.push({ codigo, label: d, opcao: i })
        linhas.push(`   pergunta de detalhe ${codigo}: ${d}`)
      }
      return linhas.join("\n")
    }).join("\n")
    const userContent = [
      `NOME DE QUEM VAI RECEBER: ${opts.nome}`,
      opts.dica ? `DICA DE OCASIÃO ESCOLHIDA PELA PESSOA: ${opts.dica}` : "",
      "",
      "HISTÓRIA:",
      opts.historia,
      "",
      opts.fixo ? "OCASIÃO (já escolhida pela pessoa — responda opcao 1):" : "OCASIÕES:",
      lista,
      "",
      "RITMOS:",
      RITMOS.map((r, i) => `${i + 1}. ${r}`).join("\n"),
      "",
      "EMOÇÕES:",
      EMOCOES.map((e, i) => `${i + 1}. ${e}`).join("\n"),
    ].filter((l, i, a) => l !== "" || a[i - 1] !== "").join("\n")

    const resposta = await Promise.race([
      gerarJson({ systemPrompt: PROMPT, model: settings.model, location: settings.location, userContent }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), TIMEOUT_MS)),
    ]) as { opcao?: unknown; pergunta?: unknown; faltam?: unknown; ritmos?: unknown; emocoes?: unknown } | null

    const n = Number(resposta?.opcao)
    const escolhida = Number.isInteger(n) ? opcoes[n - 1] : undefined
    if (!escolhida) return null

    // Essenciais: só os da ocasião escolhida. Resposta estranha (sem a lista)
    // = mostra todos os da ocasião: perguntar a mais é chato, a letra errada
    // (chá revelação sem o sexo do bebê) é pior.
    const daOpcao = codigos.filter((c) => c.opcao === n - 1)
    const faltam = Array.isArray(resposta?.faltam) ? resposta!.faltam.map((x) => String(x).trim().toUpperCase()) : null
    const essenciais = daOpcao.filter((c) => !faltam || faltam.includes(c.codigo)).map((c) => c.label)

    const daLista = <T,>(v: unknown, lista: readonly T[], max: number): T[] => {
      if (!Array.isArray(v)) return []
      const out: T[] = []
      for (const x of v) {
        const item = lista[Number(x) - 1]
        if (item !== undefined && !out.includes(item)) out.push(item)
        if (out.length >= max) break
      }
      return out
    }
    const ritmos = daLista(resposta?.ritmos, RITMOS, 3)
    const emocoes = daLista(resposta?.emocoes, EMOCOES, EMOCOES_VISIVEIS)

    // Código de uma pergunta de detalhe DA OCASIÃO ESCOLHIDA. Qualquer outra
    // coisa (texto inventado, código de outra ocasião) = sem pergunta.
    const cod = typeof resposta?.pergunta === "string" ? resposta.pergunta.trim().toUpperCase() : ""
    let pergunta = detalhes.find((d) => d.codigo === cod && d.opcao === n - 1)?.label ?? ""
    if (opts.historia.length > SEM_PERGUNTA_ACIMA_DE) pergunta = ""
    if (pergunta.length > PERGUNTA_EXTRA_MAX) pergunta = ""

    return { context: escolhida.context, subcategory: escolhida.subcategory, pergunta: pergunta || null, essenciais, ritmos, emocoes }
  } catch (e) {
    console.error("[classificarHistoria]", e instanceof Error ? e.message : e)
    return null
  }
}
