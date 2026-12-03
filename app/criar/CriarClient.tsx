"use client"

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import Header from "../components/Header"
import Footer from "../components/Footer"
import MicButton from "../components/MicButton"
import JourneyProgress from "../components/JourneyProgress"
import type { CreateOrderDTO } from "@/app/types/order"
import { useScrollTopOnStepChange } from "@/app/hooks/useScrollTopOnStepChange"
import { supabase } from "@/lib/supabase"

// Detecta erros de digitação comuns no domínio do e-mail e sugere correção
const COMMON_EMAIL_DOMAINS = [
  "gmail.com", "hotmail.com", "outlook.com", "yahoo.com", "yahoo.com.br",
  "icloud.com", "live.com", "bol.com.br", "uol.com.br", "terra.com.br",
]
function levenshtein(a: string, b: string): number {
  const m = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) m[0][j] = j
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      m[i][j] = Math.min(m[i - 1][j] + 1, m[i][j - 1] + 1, m[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
  return m[a.length][b.length]
}
function suggestEmailTypo(email: string): string | null {
  const match = email.trim().toLowerCase().match(/^([^@\s]+)@([^@\s]+)$/)
  if (!match) return null
  const [, local, domain] = match
  if (COMMON_EMAIL_DOMAINS.includes(domain)) return null
  let fixed = domain.replace(/\.con$/, ".com").replace(/\.cmo$/, ".com").replace(/\.comm$/, ".com")
  if (COMMON_EMAIL_DOMAINS.includes(fixed)) return `${local}@${fixed}`
  const near = COMMON_EMAIL_DOMAINS.find((d) => levenshtein(d, domain) === 1)
  return near ? `${local}@${near}` : null
}

type WizardQuestion    = { id: string; label: string; sort_order: number; type?: string | null; essencial?: boolean | null; opcoes?: string[] | null }
type WizardSubcategory = { id: string; label: string; emoji: string; slug: string; sort_order: number; wizard_questions: WizardQuestion[] }
type WizardOccasion    = { id: string; label: string; emoji: string; slug: string; wizard_subcategories: WizardSubcategory[] }

type SessionData = {
  step: number
  questionStep: number
  selectedContext: string
  selectedSubcategory: string
  answers: Record<string, string>
  musicalStyle: string
  voiceType: string
  emotion: string
  nome: string
  email: string
  whatsapp: string
  honoreeName: string
  leadCaptured?: boolean
  orderId?: string
  // Versão B do wizard ("campo primeiro", lib/wizardHistoria.ts). Ausentes =
  // sessão da versão A (todas as sessões anteriores a 26/11/2026).
  modoHistoria?: boolean
  perguntaExtra?: string
  dicaOcasiao?: string
  // Fase 2b (02/12/2026): essenciais da ocasião que a história não trouxe e
  // as sugestões da IA pra tela de estilo.
  essenciais?: string[]
  sugestaoRitmos?: string[]
  sugestaoEmocoes?: string[]
}

import { track } from "@/lib/track"
import { useNoAppPlay, useBloquearCompraNoApp } from "@/lib/canal"
import { TabBarMobile } from "@/app/minha-musica/AreaTabs"
import { confirmar } from "@/app/components/Dialogo"
import { RITMOS } from "@/lib/ritmo"
import { TEMA_AUTORAL } from "@/app/components/BannerOcasioes"
import RecepcaoAnuncio from "./RecepcaoAnuncio"
import { PrimeiraTelaHistoria, PerguntaExtraTela, TemaEntendido } from "./HistoriaB"
import {
  AB_HISTORIA, PERGUNTA_HISTORIA, HISTORIA_MIN, perguntasDaHistoria, ehRespostaDaHistoria, EMOCOES, EMOCOES_VISIVEIS,
  type VarianteHistoria,
} from "@/lib/wizardHistoria"
import { ComposicaoSuspense, RevelacaoLetra } from "./RevelacaoLetra"
import PlanosNaLetra from "./PlanosNaLetra"
import AjudaHistoria, { type ResultadoAjuda } from "./AjudaHistoria"
import type { SecaoLetra } from "@/lib/composer/refrao"

const SESSION_KEY = "fizmusica_session_id"

// Formatos exigidos nos dados de contato. Subiram pra cá porque passaram a ter
// DOIS leitores — a validação do passo 4 e a decisão de pular esse passo. Como
// literais soltos dentro da função, um dia um mudaria sem o outro.
const EMAIL_RE    = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const WHATSAPP_RE = /^\(\d{2}\) 9\d{4}-\d{4}$/

function maskWhatsapp(value: string): string {
  const digits = value.replace(/\D/g, "").slice(0, 11)
  if (digits.length === 0) return ""
  if (digits.length <= 2) return `(${digits}`
  if (digits.length <= 7) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`
  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`
}

// Uma linha do que o plano entrega, a partir dos AJUSTES do produto (não de
// texto livre): sem fotos tem que estar escrito, pra ninguém esperar as fotos
// do vídeo do anúncio num plano que não tem.
function resumoDoPlano(p: PlanoResumo): string {
  const creditos = p.credits_granted ?? 0
  if (creditos > 0) return `Esta música + ${creditos - 1} pra criar depois · R$ ${(p.price / creditos).toLocaleString("pt-BR", { minimumFractionDigits: 2 })} cada`
  const fotos = p.photo_limit ?? 0
  if (fotos > 0) return `Música com até ${fotos} fotos sincronizadas`
  return `Música${p.feat_lyrics_sync ? " com letra sincronizada" : ""}, sem fotos`
}

export type PlanoResumo = {
  id: string; name: string; price: number
  photo_limit?: number | null; feat_lyrics_sync?: boolean | null
  feat_qrcode?: boolean | null; feat_revision?: boolean | null; category?: string | null
  credits_granted?: number | null
  /** > 0 = a música pode ser paga com crédito do pacote (o Essencial). */
  credit_price?: number | null
  /** Tem prazo de entrega a escolher (só a /produtos sabe pedir). */
  tem_prazos?: boolean
}

// Teclado virtual aberto? Compara a área VISÍVEL com a altura da tela SEM
// teclado, medida enquanto nenhum campo de texto está em foco.
//
// Cada sistema abre o teclado de um jeito, e cada um derrubou uma versão:
//  - iPhone (Safari e Chrome, ambos WebKit): encolhe a área visível E o
//    `window.innerHeight`. A 1ª versão comparava com o innerHeight: a
//    diferença dava zero e o "Continuar" seguia atrás do teclado (o Audrei
//    achou testando "Pets" no celular).
//  - Chrome do Android: encolhe só a área visível.
//  - Samsung Internet, Firefox e alguns apps: encolhem a PÁGINA INTEIRA
//    ("resizes-content") — aí até `documentElement.clientHeight` muda, e só
//    uma medida guardada de ANTES do foco enxerga a diferença.
// A medida "sem teclado" é renovada sempre que não há campo em foco, o que
// também cobre girar o celular.
let alturaSemTeclado = 0
function campoDeTextoEmFoco(): boolean {
  const el = document.activeElement as HTMLElement | null
  if (!el) return false
  if (el.tagName === "TEXTAREA" || el.isContentEditable) return true
  return el.tagName === "INPUT" && !/^(checkbox|radio|button|submit|range|color|file)$/i.test((el as HTMLInputElement).type)
}
function tecladoAberto(vv: VisualViewport): boolean {
  if (window.innerWidth >= 1024) return false
  const agora = Math.max(document.documentElement.clientHeight, window.innerHeight, vv.height)
  if (!campoDeTextoEmFoco() || !alturaSemTeclado) alturaSemTeclado = agora
  return alturaSemTeclado - vv.height > 150
}

// iPhone: quando a tela se ajusta ao teclado (o container fixo muda de
// posição e rolamos até o campo), o WebKit às vezes deixa o CURSOR desenhado
// no lugar antigo, piscando fora do campo. Regravar a seleção na mesma
// posição obriga o navegador a recalcular onde desenhar o cursor.
// Por isso os campos de e-mail usam inputMode="email" em vez do tipo e-mail:
// nesse tipo o navegador não deixa mexer na seleção (lança erro).
// Não mexer no campo enquanto a pessoa digita: no meio de uma composição
// (ditado, acento, sugestão do teclado) trocar o valor quebraria o que está
// sendo escrito. Atualizados por ouvintes no componente.
let compondo = false
let ultimaDigitacao = 0
function ressincronizarCursor() {
  const el = document.activeElement
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return
  if (compondo || Date.now() - ultimaDigitacao < 400) return
  try {
    const a = el.selectionStart, b = el.selectionEnd
    if (a == null || b == null) return
    // Regravar a MESMA seleção pode não fazer nada: o WebKit vê que nada mudou
    // e não redesenha. Mexer no texto e devolver igual obriga a refazer o
    // layout do campo — e com ele o cursor —, inclusive em campo VAZIO, que é
    // como o próximo campo (WhatsApp) costuma estar quando a pessoa chega
    // nele. Escrever direto em `.value` não dispara onChange, e o valor volta
    // idêntico, então o React não percebe.
    const v = el.value
    el.value = v + " "
    el.value = v
    el.setSelectionRange(a, b, el.selectionDirection ?? undefined)
  } catch { /* tipo de campo sem seleção */ }
}

export default function CriarClient({ initialOccasions, planos = [], variante = null, precoFotosDepois = null }: { initialOccasions: WizardOccasion[]; planos?: PlanoResumo[]; variante?: VarianteHistoria | null; precoFotosDepois?: number | null }) {
  return (
    <Suspense fallback={null}>
      <CriarMusicaInner initialOccasions={initialOccasions} planos={planos} variante={variante} precoFotosDepois={precoFotosDepois} />
    </Suspense>
  )
}

function CriarMusicaInner({ initialOccasions, planos, variante, precoFotosDepois }: { initialOccasions: WizardOccasion[]; planos: PlanoResumo[]; variante: VarianteHistoria | null; precoFotosDepois: number | null }) {

  const router = useRouter()
  const searchParams = useSearchParams()

  const [occasions, setOccasions] = useState<WizardOccasion[]>(initialOccasions)
  const [step, setStep] = useState(1)
  const [termsAccepted, setTermsAccepted] = useState(false)
  const TERMS_VERSION = "2026-06"
  // ?tema= vem do banner de ocasiões da home. Desde 02/12/2026 o wizard
  // começa na história pra todo mundo: o tema vira DICA pra IA escolher a
  // ocasião (`dicaOcasiao`) e é onde a janela "Me ajude" abre. O autoral
  // continua pulando direto pro caminho da letra pronta (efeito abaixo).
  const [selectedContext, setSelectedContext] = useState("")
  const [selectedSubcategory, setSelectedSubcategory] = useState("")
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [musicalStyle, setMusicalStyle] = useState("")
  // Referência livre. Opcional de propósito: a maioria não sabe nomear um
  // gênero, mas sabe dizer "tipo Legião Urbana" — pra essa pessoa o campo é
  // MAIS fácil que a lista. Quem não quiser, ignora e nada muda.
  const [styleReference, setStyleReference] = useState("")
  const [voiceType, setVoiceType] = useState("")
  const [emotion, setEmotion] = useState("")
  const [nome, setNome] = useState("")
  const [email, setEmail] = useState("")
  const [whatsapp, setWhatsapp] = useState("")
  const [honoreeName, setHonoreeName] = useState("")
  // Conta logada: o e-mail do pedido passa a ser SEMPRE o da conta. E-mail
  // diferente cria outro cadastro neste sistema (contas e pedidos casam por
  // e-mail), então deixar editável era oferecer ao cliente a chance de se
  // dividir em dois sem perceber — e depois não achar os próprios pedidos.
  // Nome vem preenchido mas segue editável: o do cadastro (Google) nem sempre
  // é como a pessoa quer ser chamada.
  const [contaEmail, setContaEmail] = useState<string | null>(null)

  // Logado, o e-mail da CONTA manda — inclusive sobre o que veio da sessão
  // salva. `resumeSessionData` reescreve `email` com o que estava gravado, que
  // pode ser vazio (sessão começada antes do login, ou lead pulado) e roda
  // DEPOIS do efeito que lê a sessão do Supabase. O resultado era uma tela em
  // que o e-mail aparece preenchido — porque o que se vê ali é o `contaEmail`,
  // outro estado — e o "Continuar" reprovava um campo que o cliente não tem
  // como corrigir: logado, não existe input de e-mail pra digitar.
  const emailEfetivo = (contaEmail ?? email).trim()
  const [orderId, setOrderId] = useState<string | null>(null)
  // Plano que a pessoa já escolheu na vitrine da home (veio em ?produto=).
  // Guardado em ESTADO, não lido do `searchParams` na hora de submeter: o
  // botão "Trocar" precisa poder cancelar a escolha, e limpar a URL por
  // `history.replaceState` (pra não custar uma ida ao servidor) não atualiza
  // o hook — o envio ainda levaria o plano que a pessoa acabou de tirar.
  // Plano desativado no admin entre o clique e agora: fica null em silêncio e
  // a pessoa escolhe normalmente no fim do wizard.
  const [planoPre, setPlanoPre] = useState<PlanoResumo | null>(() => {
    const id = searchParams.get("produto")
    return id ? planos.find((p) => p.id === id) ?? null : null
  })
  const [trocandoPlano, setTrocandoPlano] = useState(false)
  // App da Play com a compra bloqueada: a tela de pagamento não abre ali, e a
  // /produtos já sabe mostrar o aviso. Ver lib/canal.ts.
  const compraBloqueadaNoApp = useBloquearCompraNoApp() === true
  // Planos de MÚSICA (pacote de créditos fica de fora: não é música).
  const planosDeMusica = useMemo(
    () => planos.filter((p) => !p.credits_granted).sort((a, b) => a.price - b.price),
    [planos]
  )
  // Pacote de créditos: não é plano de música, mas desde 03/12/2026 é uma
  // escolha de verdade no wizard (pedido do Audrei: quem toca no pacote na
  // home chegava à letra com ele "escolhido" e a tela não o mostrava). Pago,
  // 1 crédito paga a música do wizard (vínculo `pacote_para_pedido`, 077).
  const pacote = useMemo(() => planos.find((p) => (p.credits_granted ?? 0) > 0) ?? null, [planos])
  const [error, setError] = useState("")
  const [questionStep, setQuestionStep] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const [interimText, setInterimText] = useState("")

  // Prévia da letra no resumo. "calmo" cobre falha, timeout e teto com a MESMA
  // tela: nos três casos não há refrão pra mostrar, e a diferença não interessa
  // a quem está comprando. Nada aqui bloqueia o botão de finalizar.
  const [previaStatus, setPreviaStatus] = useState<"inicial" | "gerando" | "revelado" | "calmo">("inicial")
  const [refrao, setRefrao] = useState("")
  // Letra inteira em seções (desde 30/11/2026 a tela mostra tudo, não só o
  // refrão). Vazia = servidor antigo ou letra sem como separar: a tela usa o
  // `refrao` sozinho. Ver app/criar/RevelacaoLetra.tsx.
  const [secoes, setSecoes] = useState<SecaoLetra[]>([])
  const [dadosAbertos, setDadosAbertos] = useState(false)

  // A tela do passo 1 separa as duas portas; o banco continua com uma lista só.
  const composicaoLivre = occasions.find((o) => o.label === "Composição Livre")
  const temas = occasions.filter((o) => o.label !== "Composição Livre")
  const temaAberto = temas.find((o) => o.label === selectedContext)

  // ── Recepção pra quem cai DIRETO no wizard (anúncio, link compartilhado) ──
  // Quem vem pela home já viu o que dá pra fazer, o preço e os exemplos; quem
  // vem do anúncio cai aqui sem nada disso. Em 24/11/2026, das ~25 sessões
  // reais do anúncio pamela-v4 nenhuma tocou num tema — saíam em menos de 1
  // minuto. "De fora" = a página foi CARREGADA já no /criar (a navegação
  // vinda da home é feita no cliente e a entrada de navegação continua sendo
  // a da home). Retomada de pedido (orderId/sessao/editar) nunca vê.
  //
  // Com utm_ na URL (todo anúncio), já nasce ligado: a checagem da navegação
  // só roda depois da hidratação, e o anúncio mostrava o formulário por 1-2s
  // antes de trocar pela recepção — os primeiros segundos são justamente
  // quando quase todos saem. Os links internos do site não levam utm_.
  const retomada = !!(searchParams.get("orderId") || searchParams.get("sessao") || searchParams.get("editar"))
  const [deFora, setDeFora] = useState(() => !retomada && !!(searchParams.get("utm_source") || searchParams.get("utm_content")))
  useEffect(() => {
    if (retomada) return
    try {
      const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined
      const entrada = nav ? new URL(nav.name).pathname : ""
      if (entrada.startsWith("/criar")) setDeFora(true)
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ?tema=Composição Livre (slide autoral do banner da home): vai direto pro
  // caminho de quem já tem a letra, como a porta amarela faz.
  const temaAutoralDaUrl = useRef(searchParams.get("tema") === TEMA_AUTORAL && !searchParams.get("orderId") && !searchParams.get("sessao"))
  useEffect(() => {
    const sub = composicaoLivre?.wizard_subcategories[0]
    if (!temaAutoralDaUrl.current || !sub || !composicaoLivre) return
    temaAutoralDaUrl.current = false
    handleSubcategoryClick(sub, composicaoLivre.label)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [composicaoLivre])

  // "Criar a minha música" da recepção: desce até os temas, sem trocar de
  // página (o ?produto= e a origem do anúncio seguem na URL).
  const temasRef = useRef<HTMLDivElement>(null)
  function irParaTemas() {
    temasRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })
  }
  // Quem traz a própria letra pode estar escrevendo pra mãe — ou sobre um
  // lugar, um sentimento, nada em particular. Aqui o nome do homenageado é
  // opcional; no caminho da homenagem ele é o ponto inteiro, e segue exigido.
  const ehComposicao = composicaoLivre ? selectedContext === composicaoLivre.label : false

  const contentRef = useRef<HTMLDivElement>(null)

  // Passo alcançado: é o que revela onde a jornada trava. O wizard já salva a
  // sessão dele (wizard_sessions), mas aquilo é retomada de pedido — isto aqui
  // é o funil, e precisa existir mesmo pra quem abandona antes de digitar nada.
  useEffect(() => {
    track("wizard_passo", `passo-${step}`)
  }, [step])

  // Leva o olhar do usuário até a mensagem de erro assim que ela aparece —
  // sem isso, numa etapa longa o aviso pode renderizar fora da tela.
  // Reconhece quem já está logado. Sem sessão, nada muda: o wizard segue
  // funcionando sem conta, que é a jornada de quem vem de anúncio.
  useEffect(() => {
    ;(async () => {
      const { data: { session } } = await supabase.auth.getSession()
      const u = session?.user
      if (!u?.email) return
      setContaEmail(u.email)
      setEmail(u.email)
      const nomeConta = (u.user_metadata?.full_name as string | undefined)?.trim()
      if (nomeConta) setNome((atual) => atual || nomeConta)
    })()
  }, [])

  // O contador existe porque a mensagem costuma se repetir: o cliente clica em
  // "Continuar", lê nada e clica de novo. `setError("")` seguido de
  // `setError(mesma)` no mesmo clique é batched — o estado final é igual ao
  // anterior, React não re-renderiza e o efeito não roda, então o aviso não
  // volta pra tela. Do segundo clique em diante o botão parecia morto.
  const [errorSeq, setErrorSeq] = useState(0)
  // `alvo`: id do trecho da tela que precisa de atenção. Sem ele a rolagem vai
  // até a caixa de erro, que fica no fim; com ele, vai até o que falta — no
  // passo do estilo a caixa aparecia lá embaixo dizendo só "escolha todas as
  // opções", e o tipo de voz que faltava ficava escondido sob 24 ritmos.
  const erroAlvoRef = useRef<string | null>(null)
  function mostrarErro(msg: string, alvo?: string) { erroAlvoRef.current = alvo ?? null; setError(msg); setErrorSeq((n) => n + 1) }
  useEffect(() => {
    if (!error) return
    // O aviso flutua (sempre à vista); rolar só quando há um trecho a mostrar.
    const alvo = erroAlvoRef.current ? document.getElementById(erroAlvoRef.current) : null
    alvo?.scrollIntoView({ behavior: "smooth", block: alvo.tagName === "INPUT" || alvo.tagName === "LABEL" ? "center" : "start" })
    // Some sozinho depois de ler. `errorSeq` reinicia a contagem a cada erro.
    const t = setTimeout(() => setError(""), 6000)
    return () => clearTimeout(t)
  }, [error, errorSeq])
  const [faltaNoEstilo, setFaltaNoEstilo] = useState<"estilo" | "voz" | "emocao" | null>(null)

  // Session persistence
  const [sessionId, setSessionId] = useState<string | null>(null)
  const [resumeBanner, setResumeBanner] = useState<SessionData | null>(null)
  const saveTimeout = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Marca que o cliente já começou a preencher nesta visita — impede o banner de
  // retomada de aparecer no MEIO do fluxo se o fetch de sessão resolver atrasado.
  const startedRef = useRef(false)
  // Guarda contra o efeito rodando duas vezes (StrictMode) disparar a mesma
  // geração duas vezes ao entrar no passo 5. Zera junto com previaStatus.
  const previaAutoRef = useRef(false)
  // Número do pedido de prévia em curso. Resposta de um pedido antigo é
  // descartada: quem sai do resumo enquanto a letra é escrita e volta dispara
  // uma 2ª geração, e a 1ª chegava depois e TROCAVA a letra no meio da leitura
  // (achado em 30/11, com a letra inteira na tela ficou evidente).
  const previaReq = useRef(0)

  // Lead capture (após 3ª pergunta respondida)
  const [showLeadCapture, setShowLeadCapture] = useState(false)

  // ── Versão B do teste A/B: wizard "campo primeiro" ──
  // Regras, dados e por que nada do resto muda: lib/wizardHistoria.ts.
  // `variante` vem do SERVIDOR (app/criar/page.tsx); null = fora do teste.
  // `modoHistoria` é o que manda na tela: começa ligado pra quem sorteou B e
  // desliga se a pessoa preferir o caminho guiado ("Responder perguntas") ou
  // a letra pronta. A história mora em answers[PERGUNTA_HISTORIA]; a pergunta
  // extra (quando a IA pede) é a 2ª pergunta e a resposta vai em
  // answers[perguntaExtra]. Ordem dos passos na B: 1 → (2) → 3 → 5 → 4 →
  // /produtos (os dados vêm DEPOIS do refrão).
  // Desde 02/12/2026 (fase 2 do funil em 4 telas) é o fluxo de TODO mundo,
  // sem A/B. Só desliga no caminho guiado da janela "Me ajude a contar a
  // história" (AjudaHistoria.tsx), na letra pronta e em sessão antiga da A.
  const [modoHistoria, setModoHistoria] = useState(true)
  const [perguntaExtra, setPerguntaExtra] = useState("")
  const [dicaOcasiao, setDicaOcasiao] = useState(() => {
    const t = searchParams.get("tema") ?? ""
    return t === TEMA_AUTORAL ? "" : t.slice(0, 40)
  })
  // Janela por cima da tela: "completo" = tema → subtema → perguntas (o
  // caminho guiado); "tema" = só trocar a ocasião (quem escreveu a história).
  const [ajuda, setAjuda] = useState<null | "completo" | "tema">(null)
  // ── Fase 2b: o que a IA leu da história pra tela de estilo ──
  // `essenciais`: rótulos das perguntas essenciais da ocasião (catálogo,
  // migração 080) que a história NÃO respondeu. Aparecem no topo do estilo e
  // entram no pedido depois da história (perguntasDaHistoria). Ritmos e
  // emoções são só SUGESTÃO: selo "combina" e as 6 emoções que aparecem
  // primeiro — a pessoa escolhe.
  const [essenciais, setEssenciais] = useState<string[]>([])
  const [sugestaoRitmos, setSugestaoRitmos] = useState<string[]>([])
  const [sugestaoEmocoes, setSugestaoEmocoes] = useState<string[]>([])
  const [todasEmocoes, setTodasEmocoes] = useState(false)
  // "Trocar" a ocasião: a IA confere de novo o que falta pra nova ocasião.
  const [reavaliando, setReavaliando] = useState(false)
  const [classificando, setClassificando] = useState(false)
  // A IA não conseguiu escolher o tema: o passo 2 vira "escolha a ocasião".
  const [temaFalhou, setTemaFalhou] = useState(false)
  // A pessoa trocou o tema à mão: reenviar a história não sobrescreve.
  const temaManual = useRef(false)
  // Última história classificada: voltar e avançar sem mudar o texto não
  // chama a IA de novo (nem troca a pergunta extra já respondida).
  const ultimaClassificada = useRef("")
  useEffect(() => {
    if (!variante) return
    // O servidor sorteou; aqui só fica gravado pra pessoa voltar na mesma
    // versão. Cookie (e não localStorage) porque é o SERVIDOR que lê.
    try {
      document.cookie = `${AB_HISTORIA.cookie}=${variante}; Max-Age=${AB_HISTORIA.cookieDias * 86400}; Path=/; SameSite=Lax`
    } catch { /* sem cookie a pessoa só pode cair na outra versão se voltar */ }
    track("ab", `historia-${variante}`)
  }, [variante])
  // Toda tela nova começa no topo. Além da etapa e da pergunta, entram as
  // telas que trocam SEM mudar de etapa: as subcategorias do tema (escolher
  // "Pets" abre outra lista) e o "Informe seu contato".
  useScrollTopOnStepChange(`${step}-${questionStep}-${selectedContext}-${showLeadCapture}`, contentRef)

  // ── Teclado aberto no celular ──
  // No iPhone o teclado NÃO encolhe a tela: ele cobre a parte de baixo, e o
  // wizard (fixo, top-0/bottom-0) seguia do tamanho cheio por trás dele. O
  // "Continuar" ficava embaixo do teclado e a pessoa precisava tocar fora pra
  // fechar o teclado e achar o botão. A `visualViewport` diz a área que sobra
  // visível; o wizard passa a ocupar só ela (a barra fixa do rodapé sobe junto
  // e fica logo acima do teclado) e a barra da jornada some pra dar espaço.
  // Android com "resizes-content" já encolhe o layout inteiro: a diferença
  // fica abaixo do limite e nada muda (nem precisa). Ver `tecladoAberto`.
  const [teclado, setTeclado] = useState<{ h: number; top: number } | null>(null)
  // Teclado aberto numa tela cujo botão fica no meio do conteúdo: o botão vai
  // pra barra fixa logo acima do teclado (ver o rodapé mobile).
  const barraNoTeclado = !!teclado && (showLeadCapture || step === 2 || (modoHistoria && step === 1))
  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    const atualiza = () => {
      const aberto = tecladoAberto(vv)
      setTeclado((ant) => {
        if (!aberto) return null
        const novo = { h: Math.round(vv.height), top: Math.round(vv.offsetTop) }
        return ant && ant.h === novo.h && ant.top === novo.top ? ant : novo
      })
    }
    // Rede de segurança: o teclado do iPhone sobe animado e nem toda versão
    // avisa o fim da animação pelo `resize`. Reavaliar logo depois de entrar
    // ou sair de um campo garante o estado final.
    let t: ReturnType<typeof setTimeout> | undefined
    const depoisDoFoco = () => { clearTimeout(t); t = setTimeout(atualiza, 350) }
    vv.addEventListener("resize", atualiza)
    vv.addEventListener("scroll", atualiza)
    window.addEventListener("focusin", depoisDoFoco)
    window.addEventListener("focusout", depoisDoFoco)
    atualiza()
    return () => {
      clearTimeout(t)
      vv.removeEventListener("resize", atualiza)
      vv.removeEventListener("scroll", atualiza)
      window.removeEventListener("focusin", depoisDoFoco)
      window.removeEventListener("focusout", depoisDoFoco)
    }
  }, [])
  // Com o teclado aberto, mantém à vista o campo em foco e, se couber junto,
  // a pergunta que ele responde (marcada com `data-contexto-teclado`). O botão
  // de avançar não entra na conta: com teclado ele fica na barra fixa logo
  // acima do teclado. Rolagem instantânea: a suave é cancelada quando o
  // teclado mexe na tela.
  const mostrarFocoEBotao = useCallback(() => {
    const vv = window.visualViewport
    if (!vv || !tecladoAberto(vv)) return
    const c = contentRef.current
    const foco = document.activeElement as HTMLElement | null
    if (!c || !foco || !c.contains(foco)) return
    const margem = 12
    const area = c.getBoundingClientRect()
    const f = foco.getBoundingClientRect()
    const ctx = c.querySelector<HTMLElement>("[data-contexto-teclado]")?.getBoundingClientRect()
    const comPergunta = !!ctx && ctx.height > 0 && ctx.top <= f.top && f.bottom - ctx.top + margem * 2 <= area.height
    const topo = (comPergunta ? ctx!.top : f.top) - margem
    const base = f.bottom + margem
    if (base > area.bottom) c.scrollTop += base - area.bottom
    else if (topo < area.top) c.scrollTop -= area.top - topo
    // Depois de descer até o campo, sobe o que der pra mostrar a pergunta.
    const f2 = foco.getBoundingClientRect()
    const ctx2 = c.querySelector<HTMLElement>("[data-contexto-teclado]")?.getBoundingClientRect()
    if (comPergunta && ctx2 && ctx2.top - margem < area.top) {
      const folga = area.bottom - (f2.bottom + margem)
      c.scrollTop -= Math.min(area.top - (ctx2.top - margem), Math.max(0, folga))
    }
    ressincronizarCursor()
  }, [])
  useEffect(() => {
    if (!teclado) return
    const id = requestAnimationFrame(mostrarFocoEBotao)
    // De novo depois que a animação do teclado assenta: é quando o cursor
    // costuma ficar para trás.
    const t = setTimeout(ressincronizarCursor, 400)
    return () => { cancelAnimationFrame(id); clearTimeout(t) }
  }, [teclado, step, questionStep, showLeadCapture, mostrarFocoEBotao])
  // Trocar de campo com o teclado já aberto (captura de contato, dados) não
  // muda o tamanho da tela, então o efeito acima não roda: o foco avisa.
  //
  // Os ouvintes ficam no DOCUMENTO, não na área de conteúdo: este efeito roda
  // uma vez só, e quando a tela abre a área às vezes ainda não existe (ou é
  // trocada depois). Presos nela, os ouvintes nunca ligavam — o cursor era
  // acertado no 1º campo (pelo efeito do teclado) e ficava fora do lugar no
  // campo seguinte (e-mail → WhatsApp, no iPhone do Audrei).
  useEffect(() => {
    const dentro = (alvo: EventTarget | null) => {
      const c = contentRef.current
      return !!c && alvo instanceof Node && c.contains(alvo)
    }
    let t: ReturnType<typeof setTimeout> | undefined
    // O iPhone rola por conta própria DEPOIS do foco, em tempo que varia:
    // ressincroniza o cursor em alguns momentos até a tela assentar.
    let marcas: ReturnType<typeof setTimeout>[] = []
    const aoFocar = (e: FocusEvent) => {
      if (!dentro(e.target)) return
      clearTimeout(t); marcas.forEach(clearTimeout)
      t = setTimeout(mostrarFocoEBotao, 60)
      marcas = [250, 550, 900].map((ms) => setTimeout(ressincronizarCursor, ms))
    }
    let r: ReturnType<typeof setTimeout> | undefined
    const aoRolar = () => { clearTimeout(r); r = setTimeout(ressincronizarCursor, 120) }
    const iniComp = (e: Event) => { if (dentro(e.target)) compondo = true }
    const fimComp = () => { compondo = false; ultimaDigitacao = Date.now() }
    const digitou = (e: Event) => { if (dentro(e.target)) ultimaDigitacao = Date.now() }
    const vv = window.visualViewport
    document.addEventListener("compositionstart", iniComp, true)
    document.addEventListener("compositionend", fimComp, true)
    document.addEventListener("input", digitou, true)
    document.addEventListener("focusin", aoFocar, true)
    // Captura pega a rolagem da área de conteúdo (scroll não sobe em bolha).
    document.addEventListener("scroll", aoRolar, { capture: true, passive: true })
    vv?.addEventListener("scroll", aoRolar)
    vv?.addEventListener("resize", aoRolar)
    return () => {
      clearTimeout(t); clearTimeout(r); marcas.forEach(clearTimeout)
      document.removeEventListener("compositionstart", iniComp, true)
      document.removeEventListener("compositionend", fimComp, true)
      document.removeEventListener("input", digitou, true)
      document.removeEventListener("focusin", aoFocar, true)
      document.removeEventListener("scroll", aoRolar, { capture: true })
      vv?.removeEventListener("scroll", aoRolar)
      vv?.removeEventListener("resize", aoRolar)
    }
  }, [mostrarFocoEBotao])
  const [leadCaptured, setLeadCaptured] = useState(false)
  const [leadNome, setLeadNome] = useState("")
  const [leadEmail, setLeadEmail] = useState("")
  const [leadWhatsapp, setLeadWhatsapp] = useState("")
  const [leadHonoreeName, setLeadHonoreeName] = useState("")

  const leadWhatsappOk = /^\(\d{2}\) 9\d{4}-\d{4}$/.test(leadWhatsapp)
  const leadWhatsappDirty = leadWhatsapp.length > 0
  const leadEmailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(leadEmail)
  const leadEmailDirty = leadEmail.length > 0
  const emailSuggestion = leadEmailDirty ? suggestEmailTypo(leadEmail) : null

  // As ocasiões já vêm renderizadas do servidor (SSR + cache). Só busca via API
  // como fallback caso o servidor não tenha conseguido carregá-las.
  useEffect(() => {
    if (initialOccasions.length > 0) return
    fetch("/api/wizard")
      .then((r) => r.json())
      .then((d) => setOccasions(d.occasions ?? []))
  }, [initialOccasions])

  // Ao montar: verifica ?sessao=UUID (link de e-mail de recuperação) ou localStorage

  useEffect(() => {
    // Fluxo e-mail → pagamento → "Voltar": vem com ?orderId. Reconstrói o wizard a
    // partir do PEDIDO (não do localStorage, que some no in-app browser do mobile).
    const urlOrderId = searchParams.get("orderId")
    if (urlOrderId) {
      fetch(`/api/orders/${urlOrderId}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((json) => {
          const o = json?.order
          if (!o) return
          // Pedido já pago não deve ser reeditado no wizard — leva pra área do cliente.
          if (o.paymentStatus === "PAID") { router.replace(`/minha-musica?orderId=${urlOrderId}`); return }
          const retomar = () => resumeSessionData({
            selectedContext:     o.context ?? "",
            selectedSubcategory: o.subcategory ?? "",
            answers: Object.fromEntries(
              (o.order_answers ?? [])
                .sort((a: { position: number }, b: { position: number }) => a.position - b.position)
                .map((a: { question: string; answer: string }) => [a.question, a.answer])
            ),
            musicalStyle: o.musicalStyle ?? "",
            voiceType:    o.voiceType ?? "",
            emotion:      o.emotion ?? "",
            nome:         o.nome ?? "",
            email:        o.email ?? "",
            whatsapp:     o.whatsapp ?? "",
            honoreeName:  o.honoreeName ?? "",
            leadCaptured: true,
            orderId:      urlOrderId,
          }, 5)
          // A prévia da letra mora na SESSÃO (wizard_sessions), não no pedido.
          // Sem sessão a etapa 5 caía direto no aviso calmo — o refrão sumia
          // ao voltar da /produtos. Reaproveita a sessão guardada (o servidor
          // devolve o refrão já gerado se a história não mudou, sem gastar
          // geração); sem ela (in-app browser apaga o localStorage), abre uma.
          // A sessão entra ANTES da etapa 5: a prévia dispara ao chegar nela.
          const guardada = localStorage.getItem(SESSION_KEY)
          if (guardada) { setSessionId(guardada); retomar(); return }
          const nova = crypto.randomUUID()
          localStorage.setItem(SESSION_KEY, nova)
          const seguir = () => { setSessionId(nova); retomar() }
          return fetch("/api/wizard-session", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: nova, step: 5, data: {} }),
          }).then(seguir, seguir)
        })
        .catch(() => {})
      return
    }

    const urlSessionId = searchParams.get("sessao")
    const storedId = urlSessionId ?? localStorage.getItem(SESSION_KEY)
    if (!storedId) return

    fetch(`/api/wizard-session?id=${storedId}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        const s = json?.session
        if (!s || !s.data) return

        // Só pula direto pro resumo quando o cliente clicou em "Voltar" na tela /produtos
        // (fluxo "voltar e atualizar"). Numa visita nova ao wizard, mesmo com orderId
        // salvo, deve cair no banner de retomada (continuar pedido vs. começar novo).
        if (s.data.orderId && searchParams.get("editar") === "1") {
          localStorage.setItem(SESSION_KEY, storedId)
          setSessionId(storedId)
          resumeSessionData(s.data, 5)
          return
        }

        if (urlSessionId) {
          // Veio pelo link do e-mail — restaura diretamente sem banner
          localStorage.setItem(SESSION_KEY, urlSessionId)
          setSessionId(urlSessionId)
          resumeSessionData(s.data, s.step)
          return
        }

        if (s.step <= 1) {
          setSessionId(storedId)
          return
        }
        // Se o cliente já começou a preencher (fetch lento resolveu tarde), NÃO
        // interrompe com o banner — ele já está numa sessão ativa.
        if (startedRef.current) return
        setResumeBanner({ ...s.data, step: s.step })
      })
      .catch(() => {})
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Assim que o cliente avança (escolhe ocasião / responde), trava o banner tardio.
  useEffect(() => {
    if (step > 1 || selectedContext || Object.keys(answers).length > 0) startedRef.current = true
  }, [step, selectedContext, answers])

  /* ================================================= */
  /* SESSION HELPERS                                   */
  /* ================================================= */

  function buildSessionData(overrides: Partial<SessionData> = {}): SessionData {
    return {
      step,
      questionStep,
      selectedContext,
      selectedSubcategory,
      answers,
      musicalStyle,
      voiceType,
      emotion,
      nome,
      email,
      whatsapp,
      honoreeName,
      leadCaptured,
      orderId: orderId ?? undefined,
      modoHistoria,
      perguntaExtra,
      dicaOcasiao,
      essenciais,
      sugestaoRitmos,
      sugestaoEmocoes,
      ...overrides,
    }
  }

  function initSession(id: string) {
    localStorage.setItem(SESSION_KEY, id)
    setSessionId(id)
    fetch("/api/wizard-session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, step: 1, data: {} }),
    }).catch(() => {})
  }

  function saveSession(data: SessionData, currentStep: number, id?: string) {
    const sid = id ?? sessionId
    if (!sid) return
    if (saveTimeout.current) clearTimeout(saveTimeout.current)
    saveTimeout.current = setTimeout(() => {
      fetch("/api/wizard-session", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: sid, step: currentStep, data }),
      }).catch(() => {})
    }, 500)
  }

  function clearSession() {
    const sid = localStorage.getItem(SESSION_KEY)
    localStorage.removeItem(SESSION_KEY)
    if (sid) {
      fetch(`/api/wizard-session?id=${sid}`, { method: "DELETE" }).catch(() => {})
    }
    setSessionId(null)
  }

  function resumeSessionData(data: Partial<SessionData>, step: number) {
    setStep(step)
    setQuestionStep(data.questionStep ?? 0)
    setSelectedContext(data.selectedContext ?? "")
    setSelectedSubcategory(data.selectedSubcategory ?? "")
    setAnswers(data.answers ?? {})
    // Sessão antiga pode ter 2 estilos combinados (recurso removido) —
    // mantém só o primeiro pra não ressuscitar a mistura.
    setMusicalStyle((data.musicalStyle ?? "").split(", ")[0])
    setVoiceType(data.voiceType ?? "")
    setEmotion(data.emotion ?? "")
    setNome(data.nome ?? "")
    setEmail(data.email ?? "")
    setWhatsapp(data.whatsapp ?? "")
    setHonoreeName(data.honoreeName ?? "")
    setLeadCaptured(data.leadCaptured ?? false)
    setOrderId(data.orderId ?? null)
    // Versão B: a sessão guarda o modo. Retomada pelo PEDIDO (?orderId) não
    // tem esse campo — aí o modo é reconhecido pelas próprias respostas, que
    // chegam na ordem de `position` (história primeiro, extra depois).
    const perguntasSalvas = Object.keys(data.answers ?? {})
    const modo = data.modoHistoria ?? ehRespostaDaHistoria(perguntasSalvas)
    setModoHistoria(modo)
    // Desde 02/12/2026 não existe mais a tela de dados: nome e e-mail são
    // pedidos NA tela da letra. Sessão antiga parada no 4 volta pra letra,
    // onde os campos estão.
    if (step === 4) setStep(5)
    // Retomada pelo PEDIDO (sem os campos da sessão): as perguntas depois da
    // história voltam como essenciais, na MESMA ordem — o contexto da letra
    // só depende da ordem, então sai igual ao do pedido.
    const semCamposDaSessao = data.perguntaExtra === undefined && data.essenciais === undefined
    setPerguntaExtra(data.perguntaExtra ?? "")
    setEssenciais(data.essenciais ?? (modo && semCamposDaSessao ? perguntasSalvas.slice(1) : []))
    setSugestaoRitmos(data.sugestaoRitmos ?? [])
    setSugestaoEmocoes(data.sugestaoEmocoes ?? [])
    setDicaOcasiao(data.dicaOcasiao ?? "")
    ultimaClassificada.current = modo ? `${data.answers?.[PERGUNTA_HISTORIA] ?? ""}|${data.dicaOcasiao ?? ""}` : ""
    // orderId só entra na sessão DEPOIS que handleFinalizar cria o pedido, o que
    // exige termsAccepted=true naquele momento — ou seja, se há orderId, os termos
    // já foram aceitos de verdade. Sem isso, o resumo da etapa 5 volta pedindo pra
    // aceitar de novo, mesmo já tendo aceitado (o checkbox nunca era persistido).
    setTermsAccepted(!!data.orderId)
  }

  function resumeSession(s: SessionData) {
    resumeSessionData(s, s.step)
    setResumeBanner(null)
    const storedId = localStorage.getItem(SESSION_KEY)
    if (storedId) setSessionId(storedId)
  }

  function startFresh() {
    clearSession()
    setResumeBanner(null)
    setStep(1)
    setQuestionStep(0)
    setSelectedContext("")
    setSelectedSubcategory("")
    setAnswers({})
    setMusicalStyle("")
    setVoiceType("")
    setEmotion("")
    setNome("")
    setEmail("")
    setWhatsapp("")
    setHonoreeName("")
    setOrderId(null)
    setLeadCaptured(false)
    setShowLeadCapture(false)
    setModoHistoria(true)
    setPerguntaExtra("")
    setDicaOcasiao("")
    setEssenciais([])
    setSugestaoRitmos([])
    setSugestaoEmocoes([])
    setTemaFalhou(false)
    temaManual.current = false
    ultimaClassificada.current = ""
    const newId = crypto.randomUUID()
    initSession(newId)
  }

  /* ================================================= */
  /* LEAD CAPTURE                                      */
  /* ================================================= */

  function handleLeadSave() {
    setError("")

    // Mesmo aviso flutuante do resto do wizard (era uma caixa no fim da tela,
    // fora da vista de quem estava digitando nos campos de cima).
    if (!leadNome.trim()) { mostrarErro("Falta o seu nome.", "lead-nome"); return }
    if (!leadEmail.trim()) { mostrarErro("Falta o seu e-mail.", "lead-email"); return }
    if (!leadEmailOk) { mostrarErro("Confira o e-mail: parece que falta alguma parte.", "lead-email"); return }
    if (!leadWhatsapp.trim()) { mostrarErro("Falta o seu WhatsApp com DDD.", "lead-whatsapp"); return }
    if (!leadWhatsappOk) { mostrarErro("Confira o WhatsApp: use DDD + número, ex. (11) 91234-5678.", "lead-whatsapp"); return }
    // Na composição livre o campo nem é exibido — exigir aqui prenderia a
    // pessoa numa tela sem o campo que a mensagem pede.
    if (!ehComposicao && !leadHonoreeName.trim()) { mostrarErro("Informe para quem é essa música.", "lead-homenageado"); return }

    // Preenche os campos finais para não repetir digitação
    setNome(leadNome)
    setEmail(leadEmail)
    setWhatsapp(leadWhatsapp)
    setHonoreeName(leadHonoreeName)
    setLeadCaptured(true)
    setShowLeadCapture(false)

    // Salva o lead na sessão imediatamente
    const data = buildSessionData({
      nome: leadNome,
      email: leadEmail,
      whatsapp: leadWhatsapp,
      honoreeName: leadHonoreeName,
      leadCaptured: true,
    })
    saveSession(data, step)

    // Avança para a próxima pergunta
    advanceQuestion()
  }

  function handleLeadSkip() {
    setLeadCaptured(true) // não mostra mais
    setShowLeadCapture(false)
    advanceQuestion()
  }

  /* ================================================= */
  /* QUESTIONS                                         */
  /* ================================================= */

  const questions = useMemo((): string[] => {
    // Versão B: as perguntas são a história + a extra (se houver), não as do
    // subtema. Mesma lista que o servidor usa pra ordenar a prévia.
    if (modoHistoria) return perguntasDaHistoria(perguntaExtra, essenciais)
    if (!selectedContext || !selectedSubcategory) return []
    const occasion = occasions.find((o) => o.label === selectedContext)
    const sub = occasion?.wizard_subcategories.find((s) => s.label === selectedSubcategory)
    return sub?.wizard_questions.map((q) => q.label) ?? []
  }, [selectedContext, selectedSubcategory, occasions, modoHistoria, perguntaExtra, essenciais])

  const currentQuestion = questions[questionStep]

  /* ================================================= */
  /* PROGRESS                                          */
  /* ================================================= */

  const totalSteps = 5
  const ETAPAS_WIZARD = ["Ocasião", "Sua história", "Estilo", "Seus dados", "Prévia da letra"]

  // ── Aviso de erro flutuante ──
  // Era uma caixa no FIM do conteúdo: quando a tela rolava até o campo que
  // faltava (ex.: tipo de voz), a mensagem ficava lá embaixo, fora da vista.
  // Agora flutua sem bloquear a tela — não é um modal que exige fechar antes
  // de corrigir — e some sozinha (6s), ao tocar nela ou ao tentar de novo.
  // Sempre escura (zona escura) pra ler bem nos dois temas.
  // Posição no celular: logo acima da barra fixa do "Continuar" quando ela
  // existe (estilo, dados, prévia); nas telas sem barra (ocasião, perguntas,
  // "Informe seu contato") o botão fica no meio do conteúdo e um aviso
  // embaixo o cobriria — ali ele aparece no topo. No computador, sempre
  // centralizado embaixo.
  const avisoNoTopo = showLeadCapture || step === 1 || step === 2
  const avisoErro = (pos: "topo" | "embaixo") => error ? (
    <div key={errorSeq} role="alert" aria-live="assertive" data-zona-escura
         onClick={() => setError("")}
         className={`absolute left-4 right-4 ${pos === "topo" ? "top-2 slide-in-from-top-2" : "bottom-3 slide-in-from-bottom-2"} lg:fixed lg:top-auto lg:left-1/2 lg:right-auto lg:bottom-8 lg:w-[440px] lg:-translate-x-1/2 flex items-start gap-3 rounded-2xl px-4 py-3.5 cursor-pointer animate-in fade-in duration-200`}
         style={{ background: "#211726", color: "#fff", border: "1px solid rgba(240,25,107,0.45)", boxShadow: "0 12px 32px rgba(0,0,0,0.35)" }}>
      <svg viewBox="0 0 24 24" className="w-5 h-5 shrink-0 mt-px" fill="none" stroke="#ff5c9a" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <circle cx="12" cy="12" r="10" /><path d="M12 8v4" /><path d="M12 16h.01" />
      </svg>
      <p className="text-[15px] leading-snug font-medium flex-1">{error}</p>
    </div>
  ) : null
  const internalQuestionProgress =
    step === 2 ? questionStep / Math.max(questions.length, 1) : 0
  // Versão B: 4 etapas na ordem em que a pessoa as vê (o passo 4 do código,
  // dados, vem DEPOIS do 5, refrão). [número mostrado, nome].
  const etapaHistoria: [number, string] =
    step === 3 ? [2, "Estilo"] : step === 5 ? [3, "Sua letra"] : step === 4 ? [3, "Sua letra"] : [1, "Sua história"]
  // Fluxo único desde 02/12/2026: história → estilo → letra → pagamento. Só
  // a letra pronta (perguntas no passo 2) usa ainda a contagem antiga.
  const fluxoNovo = modoHistoria || step === 3 || step === 5
  const progress = fluxoNovo
    ? ((etapaHistoria[0] - 1 + (step === 2 ? 0.5 : 0)) / 4) * 100
    : ((step - 1 + internalQuestionProgress) / totalSteps) * 100

  function clicarEstilo(item: string) {
    setMusicalStyle(musicalStyle === item ? "" : item)
  }

  /* ================================================= */
  /* PRÉVIA DA LETRA                                   */
  /* ================================================= */

  // Sair do resumo zera a prévia: a pessoa pode ter voltado justamente pra
  // mudar a história, e aí o refrão que está na tela é de um texto que não
  // existe mais. Se nada mudou, o servidor devolve o guardado na hora e sem
  // gastar geração — voltar pra conferir sai de graça.
  useEffect(() => {
    if (step !== 5) {
      setPreviaStatus("inicial")
      setRefrao("")
      setSecoes([])
      setDadosAbertos(false)
      previaAutoRef.current = false
      previaReq.current++
    }
  }, [step])

  // Geração automática: a pessoa não precisa mais clicar "Ver o refrão" — a
  // composição começa sozinha ao chegar no resumo. Substituiu o botão que
  // existia aqui (decisão original: só por clique explícito, pra funcionar
  // como consentimento implícito e micro-compromisso). Câmbio combinado com o
  // Audrei em 2026-08-17: builda expectativa pra quem só ia rolar a tela sem
  // interagir, ao custo de gerar pra todo mundo que chega aqui, mesmo quem
  // abandona antes de finalizar.
  useEffect(() => {
    if (step === 5 && previaStatus === "inicial" && !previaAutoRef.current) {
      previaAutoRef.current = true
      gerarPrevia()
    }
  }, [step, previaStatus])

  async function gerarPrevia() {
    if (!sessionId) { setPreviaStatus("calmo"); setDadosAbertos(true); return }
    const meu = ++previaReq.current
    setPreviaStatus("gerando")

    // O servidor lê a história da sessão, e o save normal é debounced em 500ms.
    // Sem forçar a gravação aqui, a prévia poderia ser gerada a partir do texto
    // anterior à última edição.
    if (saveTimeout.current) clearTimeout(saveTimeout.current)
    try {
      await fetch("/api/wizard-session", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: sessionId, step: 5, data: buildSessionData({ step: 5 }) }),
      })
    } catch {}

    try {
      const res = await fetch("/api/wizard/previa-letra", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId }),
      })
      const d = await res.json().catch(() => ({}))
      if (meu !== previaReq.current) return // saiu do resumo; outra prévia manda
      if (d?.status === "ok" && d?.refrao) {
        setRefrao(d.refrao)
        setSecoes(Array.isArray(d.secoes) ? d.secoes : [])
        setPreviaStatus("revelado")
        track("previa_letra", "revelada")
        return
      }
      track("previa_letra", d?.status === "limite" ? "limite" : "erro")
    } catch {
      if (meu !== previaReq.current) return
      track("previa_letra", "erro")
    }
    // Sem refrão a conferência assume o papel principal, senão a tela fica vazia.
    setPreviaStatus("calmo")
    setDadosAbertos(true)
  }

  /* ================================================= */
  /* NEXT STEP                                         */
  /* ================================================= */

  // Os dados de contato já estão completos e válidos?
  //
  function advanceQuestion() {
    setInterimText("")
    if (questionStep < questions.length - 1) {
      const nextQ = questionStep + 1
      setQuestionStep(nextQ)
      saveSession(buildSessionData({ questionStep: nextQ }), step)
    } else {
      const nextSt = 3
      setStep(nextSt)
      saveSession(buildSessionData({ step: nextSt }), nextSt)
    }
  }

  const nextStep = () => {
    setError("")

    if (step === 1) {
      if (!selectedContext || !selectedSubcategory) {
        mostrarErro("Selecione uma ocasião para continuar.")
        return
      }
    }

    // Versão B, passo 2: tema escolhido (pela IA ou à mão) e, se houver, a
    // pergunta extra respondida. Depois vai pro estilo, como na A.
    if (modoHistoria && step === 2) {
      if (!selectedContext || !selectedSubcategory) {
        mostrarErro("Escolha a ocasião da música.", "secao-tema")
        return
      }
      if (perguntaExtra && (answers[perguntaExtra] ?? "").trim().length < 3) {
        mostrarErro("Responda a pergunta ou toque em “Pular esta pergunta”.", "campo-pergunta-extra")
        return
      }
      setStep(3)
      saveSession(buildSessionData({ step: 3 }), 3)
      return
    }

    if (step === 2) {
      if (!answers[currentQuestion] || answers[currentQuestion].trim().length < 3) {
        mostrarErro("Responda a pergunta para continuar.")
        return
      }

      // Exibe captura de lead após a 3ª pergunta, apenas uma vez
      if (questionStep === 2 && !leadCaptured) {
        setShowLeadCapture(true)
        return
      }

      advanceQuestion()
      return
    }

    if (step === 3 && modoHistoria) {
      if (reavaliando) { mostrarErro("Só um instante: estamos conferindo a ocasião.", "secao-tema"); return }
      const i = essenciais.findIndex((e) => !(answers[e] ?? "").trim())
      if (i >= 0) { mostrarErro(`Falta responder: ${essenciais[i]}`, `essencial-${i}`); return }
    }

    if (step === 3) {
      const falta = !musicalStyle ? "estilo" : !voiceType ? "voz" : !emotion ? "emocao" : null
      if (falta) {
        setFaltaNoEstilo(falta)
        mostrarErro(
          falta === "estilo" ? "Falta escolher o estilo musical." :
          falta === "voz"    ? "Falta escolher o tipo de voz: masculina ou feminina." :
                               "Falta escolher a emoção da música.",
          `secao-${falta}`,
        )
        return
      }
      setFaltaNoEstilo(null)
      // Do estilo vai SEMPRE pra letra: desde 02/12/2026 nome, e-mail e
      // plano ficam na tela da letra (PlanosNaLetra), pra todo caminho.
      setStep(5)
      saveSession(buildSessionData({ step: 5 }), 5)
      return
    }

    if (step === 4) {
      if (!nome.trim()) {
        mostrarErro("Falta o seu nome.", "campo-nome")
        return
      }
      if (!emailEfetivo) {
        mostrarErro("Falta o seu e-mail.", "campo-email")
        return
      }
      if (!ehComposicao && !honoreeName.trim()) {
        mostrarErro("Informe para quem é essa música.", "campo-homenageado")
        return
      }
      if (!EMAIL_RE.test(emailEfetivo)) {
        mostrarErro("Confira o e-mail: parece que falta alguma parte.", "campo-email")
        return
      }
      // WhatsApp opcional desde 02/12/2026 (o link vai por e-mail). Se veio,
      // tem que estar certo: é por ele que avisamos que a música ficou pronta.
      if (whatsapp.trim() && !WHATSAPP_RE.test(whatsapp)) {
        mostrarErro("Confira o WhatsApp: use DDD + número, ex. (11) 91234-5678.", "campo-whatsapp")
        return
      }
      // Versão B: os dados são a ÚLTIMA tela do wizard (vêm depois do
      // refrão). Validados, cria o pedido e segue pro /produtos, igual à A.
      if (modoHistoria) {
        handleFinalizar()
        return
      }
    }

    const nextSt = step + 1
    setStep(nextSt)
    saveSession(buildSessionData({ step: nextSt }), nextSt)
  }

  const whatsappOk = /^\(\d{2}\) 9\d{4}-\d{4}$/.test(whatsapp)
  const whatsappDirty = whatsapp.length > 0

  const prevStep = () => {
    setError("")
    // Passo 1 é o primeiro — não existe passo 0 pra voltar dentro do wizard,
    // então "Voltar" aqui sai pro início do site (nenhuma tela do wizard fica
    // sem saída).
    if (step === 1) {
      router.push("/")
      return
    }
    // Versão B, de ré: dados(4) → refrão(5) → estilo(3) → pergunta(2, se
    // existiu) → história(1).
    if (modoHistoria) {
      const alvo = step === 4 ? 5 : step === 5 ? 3 : step === 3 ? (perguntaExtra || temaFalhou ? 2 : 1) : 1
      setStep(alvo)
      saveSession(buildSessionData({ step: alvo }), alvo)
      return
    }
    // Volta pulando o passo 4 pelo mesmo motivo que a ida pula: se não havia
    // nada a preencher, não há nada a rever. Sem isto o caminho ficaria
    // assimétrico — some indo, reaparece voltando — e a pessoa veria pela
    // primeira vez, de ré, uma tela que o wizard tinha decidido esconder.
    if (step === 5) {
      setStep(3)
      saveSession(buildSessionData({ step: 3 }), 3)
      return
    }
    // Caminho guiado (janela "Me ajude"): o estilo volta pra 1ª tela com a
    // janela aberta, já no tema e com as respostas dadas.
    if (step === 3 && !ehComposicao) {
      setModoHistoria(true)
      setStep(1)
      setAjuda("completo")
      saveSession(buildSessionData({ step: 1 }), 1)
      return
    }
    // 1ª pergunta do caminho antigo (letra pronta, ou sessão antiga da A):
    // a tela de temas da A não existe mais pra quem chega — volta pra
    // história, a 1ª tela de todo mundo desde 02/12/2026.
    if (step === 2 && questionStep === 0) {
      setModoHistoria(true)
      setSelectedContext("")
      setSelectedSubcategory("")
      setAnswers({})
      setStep(1)
      saveSession(buildSessionData({ step: 1, modoHistoria: true, selectedContext: "", selectedSubcategory: "", answers: {} }), 1)
      return
    }
    if (step === 2 && questionStep > 0) {
      const prevQ = questionStep - 1
      setQuestionStep(prevQ)
      saveSession(buildSessionData({ questionStep: prevQ }), step)
    } else {
      const prevSt = step - 1
      setStep(prevSt)
      saveSession(buildSessionData({ step: prevSt }), prevSt)
    }
  }

  /* ================================================= */
  /* APP ANDROID: voltar do sistema, saída e barra      */
  /* ================================================= */
  // As etapas do wizard mudam por estado (sem histórico), então o voltar do
  // Android saía do wizard INTEIRO no meio das perguntas. No app, cada tela
  // nova vira uma entrada no histórico e o voltar do sistema volta uma etapa.
  // Na primeira tela ele leva ao SpotFiz — nunca fecha o app no meio do
  // caminho (quem desiste conhece o app em vez de sair). Só no app: no site
  // o navegador já tem os botões dele e nada muda.
  const noApp = useNoAppPlay() === true
  const voltandoPeloSistema = useRef(false)
  const posicaoWizard = `${step}-${questionStep}-${selectedContext}-${showLeadCapture}`
  useEffect(() => {
    if (!noApp) return
    if (voltandoPeloSistema.current) { voltandoPeloSistema.current = false; return }
    window.history.pushState({ fmWizard: posicaoWizard }, "")
  }, [noApp, posicaoWizard])
  // O ouvinte é registrado UMA vez e lê o estado atual por esta referência.
  // Registrar a cada render não funcionava: o roteador do Next também ouve o
  // "voltar" (e é chamado antes), provoca um render no meio do disparo, o
  // nosso ouvinte era removido e recolocado — e o navegador não chama ouvinte
  // removido durante o disparo. O voltar do Android não fazia nada.
  const aoVoltarRef = useRef<() => void>(() => {})
  useEffect(() => { aoVoltarRef.current = () => {
    voltandoPeloSistema.current = true
    // Se o voltar não mudar nenhuma tela, o aviso não pode ficar preso
    // (senão a próxima tela nova não entraria no histórico).
    setTimeout(() => { voltandoPeloSistema.current = false }, 400)
    if (showLeadCapture) { setShowLeadCapture(false); return }
    if (step === 1) {
      if (selectedContext && !modoHistoria) { setSelectedContext(""); return }
      // Depois do Next restaurar /criar (ele também trata o "voltar"); no
      // mesmo instante a restauração dele vencia e a pessoa ficava aqui.
      setTimeout(() => router.replace("/minha-musica?aba=musicas"), 80)
      return
    }
    prevStep()
  } })
  useEffect(() => {
    if (!noApp) return
    const aoVoltar = () => aoVoltarRef.current()
    window.addEventListener("popstate", aoVoltar)
    return () => window.removeEventListener("popstate", aoVoltar)
  }, [noApp])

  // "← Voltar" da tela, no app, passa pelo histórico — assim o botão da tela
  // e o voltar do Android andam juntos e o histórico não acumula entradas.
  const voltarTela = () => (noApp ? window.history.back() : prevStep())

  // ✕ no app: sair é decisão consciente, e quem sai cai no SpotFiz.
  async function sairDoWizard() {
    const irParaSpotFiz = await confirmar({
      titulo: "Sair da criação?",
      mensagem: "Seu progresso fica salvo e você continua de onde parou.",
      botao: "🎧 Ouvir músicas no SpotFiz",
      cancelar: "Continuar criando",
    })
    if (irParaSpotFiz) router.push("/minha-musica?aba=musicas&retomar=1")
  }

  /* ================================================= */
  /* INIT SESSION on first subcategory click           */
  /* ================================================= */

  function handleSubcategoryClick(sub: WizardSubcategory, contextLabel: string) {
    // O contexto precisa entrar no ESTADO, não só na sessão salva: é dele que
    // sai a lista de perguntas do passo 2. Antes dava certo por acidente — o
    // clique na sanfona já tinha setado o contexto antes da subcategoria. Com
    // a porta amarela, que vai direto da capa pro passo 2, esse clique deixou
    // de existir e a tela caía em "Pergunta 1 de 0".
    setSelectedContext(contextLabel)
    setSelectedSubcategory(sub.label)
    setQuestionStep(0)
    setAnswers({})
    // Escolher tema/subtema é o caminho guiado (versão A), mesmo pra quem
    // sorteou B e preferiu "Responder perguntas" ou "Já tem a letra pronta".
    setModoHistoria(false)
    setPerguntaExtra("")

    // Entrar na composição livre APAGA o homenageado. Dá pra escolher uma
    // homenagem, digitar o nome, voltar ao passo 1 e trocar pra autoral — e o
    // nome ficava no estado. Some da tela de dados (o campo não existe lá), mas
    // continuava no resumo, que anunciava "HOMENAGEADO: Dona Marta" logo acima
    // do termo que declara ter autorização dessa pessoa.
    //
    // Limpar aqui, na origem, e não em cada leitor: o resumo, o payload e a
    // sessão salva passam a concordar sozinhos. A guarda no envio continua,
    // porque sessão gravada ANTES desta correção pode voltar com o nome.
    const viraComposicao = !!composicaoLivre && contextLabel === composicaoLivre.label
    if (viraComposicao) setHonoreeName("")

    let sid = sessionId
    if (!sid) {
      sid = crypto.randomUUID()
      initSession(sid)
    }

    setTimeout(() => {
      setStep(2)
      saveSession(
        buildSessionData({
          step: 2,
          questionStep: 0,
          answers: {},
          selectedContext: contextLabel,
          selectedSubcategory: sub.label,
          modoHistoria: false,
          perguntaExtra: "",
          ...(viraComposicao ? { honoreeName: "" } : {}),
        }),
        2,
        sid!,
      )
    }, 150)
  }

  /* ================================================= */
  /* VERSÃO B: história → tema pela IA → pergunta extra */
  /* ================================================= */

  const historia = answers[PERGUNTA_HISTORIA] ?? ""
  const setHistoria = (fn: (atual: string) => string) =>
    setAnswers((prev) => ({ ...prev, [PERGUNTA_HISTORIA]: fn(prev[PERGUNTA_HISTORIA] ?? "") }))

  async function enviarHistoria() {
    if (classificando) return
    setError("")
    const nomeH = honoreeName.trim()
    const hist = historia.trim()
    if (nomeH.length < 2) { mostrarErro("Falta o nome de quem vai receber a música.", "campo-homenageado"); return }
    if (hist.length < HISTORIA_MIN) { mostrarErro("Conte um pouco mais: uma ou duas frases já ajudam.", "campo-historia"); return }

    let sid = sessionId
    if (!sid) {
      sid = crypto.randomUUID()
      initSession(sid)
    }

    // Mesma história (e mesma dica) já classificada: segue sem chamar a IA.
    const chave = `${hist}|${dicaOcasiao}`
    if (chave === ultimaClassificada.current && selectedContext) {
      const proximo = perguntaExtra || temaFalhou ? 2 : 3
      setStep(proximo)
      saveSession(buildSessionData({ step: proximo }), proximo, sid)
      return
    }

    setClassificando(true)
    let r: {
      ok?: boolean; context?: string; subcategory?: string; pergunta?: string | null
      essenciais?: string[]; ritmos?: string[]; emocoes?: string[]
    } | null = null
    // Ocasião escolhida à mão antes: a IA só confere o que falta PRA ELA.
    const fixo = temaManual.current && selectedContext && selectedSubcategory
      ? { context: selectedContext, subcategory: selectedSubcategory }
      : null
    try {
      const res = await fetch("/api/wizard/historia", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ historia: hist, nome: nomeH, dica: dicaOcasiao || null, fixo }),
      })
      r = await res.json().catch(() => null)
    } catch { /* cai no "escolha a ocasião" */ }
    setClassificando(false)

    const deuCerto = !!(r?.ok && r.context && r.subcategory)
    track("recepcao", deuCerto ? "historia_enviada" : "historia_tema_falhou")
    // Respostas do caminho guiado ainda no estado (a pessoa foi pela janela,
    // voltou e preferiu escrever): o tema de lá não vale pra esta história.
    const veioDoGuiado = !ehRespostaDaHistoria(Object.keys(answers))
    let ctx = veioDoGuiado ? "" : selectedContext
    let sub = veioDoGuiado ? "" : selectedSubcategory
    if (deuCerto && !temaManual.current) { ctx = r!.context!; sub = r!.subcategory! }
    const extra = deuCerto ? (r!.pergunta ?? "").trim() : ""
    const ess = deuCerto && Array.isArray(r!.essenciais) ? r!.essenciais.filter((e) => typeof e === "string") : []
    // Pergunta nova = resposta antiga não serve mais (era de outra pergunta).
    const respostas: Record<string, string> = { [PERGUNTA_HISTORIA]: hist }
    if (extra && extra === perguntaExtra && answers[extra]) respostas[extra] = answers[extra]
    // Essencial que continua (mesma ocasião) mantém o que a pessoa já marcou.
    for (const e of ess) if (answers[e]) respostas[e] = answers[e]
    const ritmosIA = deuCerto && Array.isArray(r!.ritmos) ? r!.ritmos : []
    const emocoesIA = deuCerto && Array.isArray(r!.emocoes) ? r!.emocoes : []
    setEssenciais(ess)
    setSugestaoRitmos(ritmosIA)
    setSugestaoEmocoes(emocoesIA)
    if (ess.length) track("recepcao", "essenciais")

    ultimaClassificada.current = chave
    const falhou = !ctx || !sub
    setSelectedContext(ctx)
    setSelectedSubcategory(sub)
    setPerguntaExtra(extra)
    setAnswers(respostas)
    setTemaFalhou(falhou)
    if (extra) track("recepcao", "pergunta_extra")
    // Sem tema da IA: a janela de temas já abre, em vez de um botão a mais.
    if (falhou) setAjuda("tema")

    const proximo = extra || falhou ? 2 : 3
    setStep(proximo)
    saveSession(buildSessionData({
      step: proximo,
      selectedContext: ctx,
      selectedSubcategory: sub,
      perguntaExtra: extra,
      answers: respostas,
      honoreeName: nomeH,
      modoHistoria: true,
      essenciais: ess,
      sugestaoRitmos: ritmosIA,
      sugestaoEmocoes: emocoesIA,
    }), proximo, sid)
  }

  function pularPerguntaExtra() {
    track("recepcao", "pergunta_pulada")
    const respostas = { ...answers }
    delete respostas[perguntaExtra]
    setAnswers(respostas)
    setPerguntaExtra("")
    if (!selectedContext || !selectedSubcategory) { mostrarErro("Escolha a ocasião da música.", "secao-tema"); return }
    setStep(3)
    saveSession(buildSessionData({ step: 3, perguntaExtra: "", answers: respostas }), 3)
  }

  function trocarTema(ctx: string, sub: string) {
    track("recepcao", "tema_trocado")
    temaManual.current = true
    setSelectedContext(ctx)
    setSelectedSubcategory(sub)
    setTemaFalhou(false)
    saveSession(buildSessionData({ selectedContext: ctx, selectedSubcategory: sub }), step)
    reavaliarEssenciais(ctx, sub)
  }

  // Ocasião nova = essenciais novos. A IA confere quais a história já
  // responde; se ela falhar, aparecem todos os da ocasião (perguntar a mais
  // é chato, letra errada é pior).
  async function reavaliarEssenciais(ctx: string, sub: string) {
    const doCatalogo = occasions.find((o) => o.label === ctx)?.wizard_subcategories
      .find((x) => x.label === sub)?.wizard_questions.filter((q) => q.essencial).map((q) => q.label) ?? []
    if (!doCatalogo.length) {
      setEssenciais([])
      saveSession(buildSessionData({ selectedContext: ctx, selectedSubcategory: sub, essenciais: [] }), step)
      return
    }
    setReavaliando(true)
    let ess = doCatalogo
    try {
      const res = await fetch("/api/wizard/historia", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ historia: historia.trim(), nome: honoreeName.trim(), fixo: { context: ctx, subcategory: sub } }),
      })
      const j = await res.json().catch(() => null)
      if (j?.ok && Array.isArray(j.essenciais)) ess = j.essenciais.filter((e: unknown) => typeof e === "string" && doCatalogo.includes(e))
    } catch { /* fica com todos os do catálogo */ }
    setReavaliando(false)
    setEssenciais(ess)
    saveSession(buildSessionData({ selectedContext: ctx, selectedSubcategory: sub, essenciais: ess }), step)
  }

  // "Me ajude a contar a história": abre a janela do caminho guiado.
  function irParaGuiado() {
    track("recepcao", "historia_guiado")
    setAjuda("completo")
  }

  // Volta da janela. No "tema" (Trocar da ocasião), só troca o tema. No
  // "completo", o caminho guiado terminou: grava tema, subtema e respostas
  // EXATAMENTE como a versão A gravava (mesmas perguntas do catálogo, mesma
  // ordem), então prévia, pedido e letra não mudam — e segue pro estilo.
  function concluirAjuda(r: ResultadoAjuda) {
    const soTema = ajuda === "tema"
    setAjuda(null)
    if (soTema) {
      trocarTema(r.context, r.subcategory)
      // A IA não achou o tema e não há pergunta extra: escolhida a ocasião,
      // não sobra nada no passo 2 — segue direto pro estilo.
      if (step === 2 && !perguntaExtra) {
        setStep(3)
        saveSession(buildSessionData({ step: 3, selectedContext: r.context, selectedSubcategory: r.subcategory }), 3)
      }
      return
    }
    track("recepcao", "ajuda_concluida")
    let sid = sessionId
    if (!sid) {
      sid = crypto.randomUUID()
      initSession(sid)
    }
    const nPerguntas = occasions.find((o) => o.label === r.context)
      ?.wizard_subcategories.find((x) => x.label === r.subcategory)?.wizard_questions.length ?? 0
    const qStep = Math.max(0, nPerguntas - 1)
    setSelectedContext(r.context)
    setSelectedSubcategory(r.subcategory)
    setAnswers(r.answers)
    setHonoreeName(r.honoreeName)
    setModoHistoria(false)
    setPerguntaExtra("")
    setTemaFalhou(false)
    setQuestionStep(qStep)
    temaManual.current = false
    ultimaClassificada.current = ""
    setStep(3)
    saveSession(buildSessionData({
      step: 3,
      questionStep: qStep,
      selectedContext: r.context,
      selectedSubcategory: r.subcategory,
      answers: r.answers,
      honoreeName: r.honoreeName,
      modoHistoria: false,
      perguntaExtra: "",
    }), 3, sid)
  }

  // Refrão visto (ou não deu pra gerar): na B a próxima tela são os dados.
  // "Quero ouvir cantada" na tela da letra (02/12/2026): plano, nome e e-mail
  // estão na própria tela, e o clique cria o pedido e já abre o pagamento.
  // Vale pra A e pra B. Ver app/criar/PlanosNaLetra.tsx.
  function quererOuvir() {
    setError("")
    if (!planoPre) {
      mostrarErro("Escolha como quer a sua música.", "secao-planos")
      return
    }
    if (nome.trim().length < 2) { mostrarErro("Falta o seu nome.", "campo-nome"); return }
    if (!emailEfetivo) { mostrarErro("Falta o seu e-mail: é pra ele que mandamos a música.", "campo-email"); return }
    if (!EMAIL_RE.test(emailEfetivo)) { mostrarErro("Confira o e-mail: parece que falta alguma parte.", "campo-email"); return }
    if (!ehComposicao && !honoreeName.trim()) { mostrarErro("Informe para quem é essa música.", "campo-homenageado"); return }
    track(modoHistoria ? "recepcao" : "previa_letra", modoHistoria ? "historia_quero" : "quero_ouvir")
    handleFinalizar()
  }

  // Rótulo do botão da letra (desktop e barra do celular). Sem plano escolhido
  // ele não promete preço: pede a escolha e, no toque, rola até os planos.
  const rotuloQuererOuvir = submitting
    ? <><span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />Enviando…</>
    : !planoPre
      ? "Escolha o seu plano ↑"
      : `${previaStatus === "revelado" ? "Quero ouvir cantada" : "Quero a música completa"} · R$ ${planoPre.price.toLocaleString("pt-BR", { minimumFractionDigits: 2 })} →`

  /* ================================================= */
  /* FINALIZAR                                         */
  /* ================================================= */

  const handleFinalizar = async () => {
    setError("")
    if (!termsAccepted) {
      mostrarErro("Para continuar, marque que aceita os Termos de Uso e a Política de Privacidade.", "aceite-termos")
      return
    }
    setSubmitting(true)

    const payload: CreateOrderDTO = {
      nome,
      email: emailEfetivo,
      whatsapp,
      context: selectedContext,
      subcategory: selectedSubcategory,
      musicalStyle,
      voiceType,
      emotion,
      styleReference: styleReference.trim() || undefined,
      // Na autoral vai SEMPRE vazio, mesmo que o estado ainda carregue um
      // nome: dá pra escolher uma homenagem, digitar o nome, voltar ao passo 1
      // e trocar pra composição livre — o campo some da tela mas o valor fica.
      // Sem esta guarda ele seguiria pro player de uma música que não é
      // homenagem a ninguém.
      honoreeName: ehComposicao ? undefined : (honoreeName.trim() || undefined),
      // Serve só pra reaproveitar a letra da prévia como rascunho do pedido, e
      // apenas se a assinatura do conteúdo ainda bater com o que foi contratado.
      sessionId: sessionId ?? undefined,
      termsAccepted: true,
      termsVersion: TERMS_VERSION,
      honoreeConsent: !ehComposicao && !!honoreeName.trim(),
      answers: questions.map((q, i) => ({
        question: q,
        answer: answers[q] ?? "",
        position: i,
        context: selectedContext,
        subcategory: selectedSubcategory,
      })),
    }

    try {
      const isEditing = !!orderId
      const res = await fetch(
        isEditing ? `/api/orders/${orderId}` : "/api/orders",
        {
          method: isEditing ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      )

      const data = await res.json()

      if (!res.ok || (!isEditing && !data.success) || (isEditing && !data.success)) {
        setError(data.error ?? "Erro ao enviar. Tente novamente.")
        setSubmitting(false)
        return
      }

      const finalOrderId = isEditing ? orderId! : data.orderId

      // Salva orderId na sessão (sem debounce, antes de navegar)
      if (!isEditing && sessionId) {
        setOrderId(finalOrderId)
        const updated = buildSessionData({ orderId: finalOrderId, step })
        if (saveTimeout.current) clearTimeout(saveTimeout.current)
        try {
          await fetch("/api/wizard-session", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: sessionId, step, data: updated }),
          })
        } catch {}
      }

      // Pedido criado: vai direto escolher o produto. As fotos entram depois do
      // pagamento, na área do cliente — pedir foto antes de pagar alongava a
      // contratação e deixava imagem de terceiro em pedido que nunca converteu.
      //
      // `?produto=` é repassado quando a pessoa entrou clicando num plano da
      // vitrine da home: ela JÁ escolheu, e /produtos usa isso pra abrir com o
      // plano marcado em vez de pedir a mesma decisão de novo. Segue passando
      // por /produtos de propósito (e não direto pro checkout) porque é lá que
      // moram o cupom e o endereço dos planos com item físico.
      //
      // Desde 02/12/2026 o plano é escolhido na tela da letra, e o pedido vai
      // DIRETO ao pagamento. A /produtos continua sendo o caminho quando ela
      // tem algo a pedir que só ela sabe: prazo de entrega, endereço de item
      // físico, o aviso de compra bloqueada no app, ou o pacote de créditos.
      const plano = planoPre
      // Pacote escolhido (03/12/2026): compra o pacote JÁ vinculado a esta
      // música e vai direto ao pagamento — o mesmo que o bloco do pacote da
      // /produtos faz, sem a ida até lá. No app com compra bloqueada segue
      // pra /produtos, que sabe mostrar o aviso.
      if (plano && (plano.credits_granted ?? 0) > 0 && !compraBloqueadaNoApp) {
        const { data: { session } } = await supabase.auth.getSession()
        const rp = await fetch("/api/creditos/comprar", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(session ? { Authorization: `Bearer ${session.access_token}` } : {}),
          },
          body: JSON.stringify({ productId: plano.id, pedidoPendente: finalOrderId }),
        })
        const dp = await rp.json().catch(() => ({}))
        if (!rp.ok || !dp.orderId) {
          mostrarErro(dp.error ?? "Não foi possível iniciar a compra do pacote.")
          setSubmitting(false)
          return
        }
        const qsp = new URLSearchParams({
          orderId: dp.orderId, productId: dp.productId, productName: dp.productName, price: String(dp.price),
        })
        if (dp.pedidoVinculado) qsp.set("voltarPara", String(dp.pedidoVinculado))
        router.push(`/checkout?${qsp.toString()}`)
        return
      }
      const precisaDaProdutos =
        !plano || compraBloqueadaNoApp ||
        !!plano.tem_prazos || (plano.category ?? "").toUpperCase().includes("PHYSICAL")
      if (precisaDaProdutos) {
        router.push(`/produtos?orderId=${finalOrderId}${plano ? `&produto=${encodeURIComponent(plano.id)}` : ""}`)
        return
      }
      const qs = new URLSearchParams({
        orderId: finalOrderId,
        productId: plano.id,
        productName: plano.name,
        price: String(plano.price),
      })
      router.push(`/checkout?${qs.toString()}`)
    } catch {
      mostrarErro("Falha de conexão. Verifique sua internet.")
      setSubmitting(false)
    }
  }

  /* ================================================= */
  /* RESUMO                                            */
  /* ================================================= */

  const resumo = `CONTEXTO: ${selectedContext}
SUBCATEGORIA: ${selectedSubcategory}

${questions.map((q) => `${q}\n${answers[q] ?? ""}`).join("\n\n")}

ESTILO MUSICAL: ${musicalStyle}
TIPO DE VOZ: ${voiceType}
EMOÇÃO: ${emotion}

NOME: ${nome}
E-MAIL: ${email}
WHATSAPP: ${whatsapp}${honoreeName ? `\nHOMENAGEADO: ${honoreeName}` : ""}`

  // Emoções na tela de estilo (fase 2b): 6 + "Ver todas". Ver o comentário
  // junto da lista.
  const todasAsEmocoes = EMOCOES as readonly string[]
  const sugeridas = sugestaoEmocoes.filter((e) => todasAsEmocoes.includes(e))
  const emocoesTopo = sugeridas.length === EMOCOES_VISIVEIS ? sugeridas : todasAsEmocoes.slice(0, EMOCOES_VISIVEIS)
  const emocoesNaTela = todasEmocoes || (emotion && !emocoesTopo.includes(emotion)) ? todasAsEmocoes : emocoesTopo
  // Perguntas do catálogo da ocasião atual: tipo e opções dos essenciais.
  const perguntasDoSub = occasions.find((o) => o.label === selectedContext)
    ?.wizard_subcategories.find((x) => x.label === selectedSubcategory)?.wizard_questions ?? []

  // Recepção do anúncio na tela: sem barra de etapas, "Etapa 1 de 5" nem
  // Voltar — para quem ainda está decidindo se quer, aquilo era formulário
  // (e o Voltar, a saída mais à mão). Volta tudo ao escolher o tema.
  const naRecepcao = deFora && !modoHistoria && variante !== "B" && !selectedContext && !resumeBanner && step === 1 && !showLeadCapture
  // A 1ª tela da B também não leva barra de etapas nem Voltar: é a chegada
  // do anúncio, pelo mesmo motivo da recepção acima.
  const semCabecalho = naRecepcao || (modoHistoria && step === 1 && !showLeadCapture && !resumeBanner)

  /* ================================================= */
  /* RENDER                                            */
  /* ================================================= */

  return (
    <div className="text-white font-sans" style={{ background: "#07060d" }}>

      {/* Janela "Me ajude a contar a história" / "Trocar" da ocasião. Na raiz
          da tela: dentro do conteúdo ela ficaria presa no contexto de
          empilhamento da área que rola. */}
      {ajuda && (
        <AjudaHistoria
          temas={temas}
          temaInicial={selectedContext || dicaOcasiao}
          subInicial={selectedContext ? selectedSubcategory : ""}
          respostasIniciais={ehRespostaDaHistoria(Object.keys(answers)) ? {} : answers}
          honoreeName={honoreeName}
          soTema={ajuda === "tema"}
          onConcluir={concluirAjuda}
          onFechar={() => setAjuda(null)}
        />
      )}

      <div className="pointer-events-none fixed inset-0 z-0">
        <div className="absolute top-[-10%] left-[-5%] w-[55vw] h-[55vw] rounded-full blur-[120px] opacity-30"
             style={{ background: "radial-gradient(circle, #f0196b 0%, transparent 70%)" }} />
        <div className="absolute bottom-[-10%] right-[-5%] w-[45vw] h-[45vw] rounded-full blur-[120px] opacity-20"
             style={{ background: "radial-gradient(circle, #d946ef 0%, transparent 70%)" }} />
        <div className="absolute top-[40%] right-[20%] w-[30vw] h-[30vw] rounded-full blur-[100px] opacity-10"
             style={{ background: "radial-gradient(circle, #f0196b 0%, transparent 70%)" }} />
      </div>

      <div className="hidden lg:block">
        <Header showButton={false} progress={progress} />
      </div>

      <div className="fixed top-0 left-0 right-0 bottom-0 z-10 flex flex-col lg:static lg:inset-auto lg:z-auto lg:block lg:min-h-screen lg:pt-24"
           style={{ background: "#07060d", width: "100%", maxWidth: "100vw", overflowX: "hidden",
                    ...(teclado && { top: teclado.top, height: teclado.h, bottom: "auto" }) }}>

        {/* ── Logo no celular ──
            No computador o Header aparece; no celular o wizard não tinha marca
            nenhuma, e quem chega pelo anúncio (marca que ainda não conhece)
            via um formulário sem dono. NÃO é link: o funil não ganha saídas
            (ver a barra de navegação, que também fica fora daqui). Some com o
            teclado aberto, como a jornada logo abaixo. No tema claro o
            globals.css troca pela versão clara. */}
        <div className={`lg:hidden shrink-0 flex justify-center pt-2.5 pb-1 ${teclado ? "hidden" : ""}`}>
          <img src="/logo_fizmusica.png" alt="Fiz Música" className="h-10 w-auto" draggable={false} />
        </div>

        {/* ── Jornada completa (todas as páginas) ── */}
        <div className={`shrink-0 border-b border-white/[0.06] px-4 ${teclado ? "hidden" : ""} ${semCabecalho ? "max-lg:hidden" : ""}`}>
          <JourneyProgress current={fluxoNovo ? (etapaHistoria[0] as 1 | 2 | 3) : 1} />
        </div>

        {/* ── Mobile: barra de progresso + topo ── */}
        <div className={`lg:hidden shrink-0 ${semCabecalho ? "hidden" : ""}`}>
          <div className="h-1 w-full" style={{ background: "rgba(255,255,255,0.08)" }}>
            <div className="h-full transition-all duration-500"
                 style={{ width: `${progress}%`, background: "linear-gradient(90deg, #f0196b, #d946ef)" }} />
          </div>
          <div className="flex items-center justify-between px-5 pt-4 pb-2">
            {step >= 1 && !showLeadCapture ? (
              <button onClick={voltarTela} disabled={submitting}
                      className="text-white/50 text-sm disabled:opacity-30">← Voltar</button>
            ) : <div />}
            {/* A barra de cima (História · Estilo · Letra · Pagamento) é a jornada INTEIRA
                e fica no 1 durante todo o wizard — a pessoa respondia cinco
                telas sem ver nada andar. Este rótulo mostra o avanço dentro
                do wizard. */}
            <span className="text-[13px] font-medium text-white/55">
              {fluxoNovo
                ? <>Etapa {etapaHistoria[0]} de 4 · {etapaHistoria[1]}</>
                : <>Etapa {step} de {totalSteps} · {ETAPAS_WIZARD[step - 1]}</>}
            </span>
            {noApp ? (
              <button onClick={sairDoWizard} aria-label="Sair da criação"
                      className="w-9 h-9 -mr-2 flex items-center justify-center rounded-full text-white/60 hover:text-white text-xl leading-none">✕</button>
            ) : <div />}
          </div>
        </div>

        {/* ── Aviso de erro flutuante (no topo, celular) ── ver `avisoErro` */}
        {avisoNoTopo && (
          <div className="relative h-0 shrink-0 z-30">{avisoErro("topo")}</div>
        )}

        {/* ── Área de conteúdo ── */}
        <div ref={contentRef} className="flex-1 overflow-y-auto lg:overflow-visible" style={{ overflowX: "hidden", width: "100%" }}>
          <div className="px-5 py-4 pb-32 lg:pb-0 lg:max-w-3xl lg:mx-auto lg:px-6 lg:py-12" style={{ width: "100%", boxSizing: "border-box" }}>

            {/* ── Plano escolhido na home / no anúncio ──
                Aparece em TODOS os passos: quem clicou num plano na vitrine
                passa vários minutos preenchendo o briefing e, sem isso, não
                tem nenhum sinal de que a escolha sobreviveu.

                "Trocar" abre a lista dos planos de música ALI MESMO. Antes
                ele só sumia com o aviso, sem mostrar nada — o Audrei clicou
                pelo link do anúncio e achou que estava quebrado. Trocar não
                navega: atualiza o ?produto= no lugar (o resto da URL, com a
                origem do anúncio, fica). */}
            {/* Na tela da letra (5) o plano escolhido aparece na própria lista
                (PlanosNaLetra), marcado e com "Trocar": a caixinha daqui
                repetia a mesma informação duas vezes. */}
            {planoPre && step !== 5 && (
              <div className="mb-6 rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3">
                <div className="flex items-center gap-3">
                  <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0" style={{ color: "#22c55e" }}
                       fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
                    <path d="m5 12 5 5L20 7" />
                  </svg>
                  <p className="text-sm text-white/70 leading-snug flex-1 min-w-0">
                    Plano{" "}
                    <span className="font-semibold text-white">{planoPre.name}</span>
                    <span className="text-white/50"> — R$ {planoPre.price.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}</span>
                    {step === 1 && (!(planoPre.credits_granted ?? 0) && (planoPre.photo_limit ?? 0) === 0 && planosDeMusica.some((p) => (p.photo_limit ?? 0) > 0) ? (
                      // Sem fotos segue DITO (o vídeo do anúncio tem fotos),
                      // mas como caminho, não como falta.
                      <span className="block text-[13px] text-white/50 mt-0.5">
                        Música{planoPre.feat_lyrics_sync ? " com letra sincronizada" : ""}. Com fotos:{" "}
                        <button type="button" onClick={() => setTrocandoPlano(true)}
                                className="font-semibold text-pink-400 underline underline-offset-2">ver planos</button>
                      </span>
                    ) : (
                      <span className="block text-[13px] text-white/50 mt-0.5">{resumoDoPlano(planoPre)}</span>
                    ))}
                  </p>
                  {planosDeMusica.length + (pacote ? 1 : 0) > 1 && (
                    <button
                      type="button"
                      onClick={() => setTrocandoPlano((v) => !v)}
                      aria-expanded={trocandoPlano}
                      className="shrink-0 text-sm font-semibold text-white/50 hover:text-white underline underline-offset-2 transition-colors"
                    >
                      {trocandoPlano ? "Fechar" : "Trocar"}
                    </button>
                  )}
                </div>
                {trocandoPlano && (
                  <div className="mt-3 grid gap-2">
                    {[...planosDeMusica, ...(pacote ? [pacote] : [])].map((p) => {
                      const atual = p.id === planoPre.id
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => {
                            setPlanoPre(p)
                            setTrocandoPlano(false)
                            // replaceState em vez de router.replace: com
                            // staleTimes dynamic=0 o replace busca o RSC e o
                            // wizard inteiro pisca no meio do preenchimento.
                            try {
                              const u = new URL(window.location.href)
                              u.searchParams.set("produto", p.id)
                              window.history.replaceState(window.history.state, "", u.toString())
                            } catch {}
                          }}
                          className={`text-left rounded-xl border px-3.5 py-2.5 transition-colors ${atual ? "border-pink-500 bg-pink-500/10" : "border-white/10 bg-black/20 hover:border-pink-500/60"}`}
                        >
                          <span className="flex items-baseline justify-between gap-2">
                            <span className="text-[15px] font-semibold text-white">{p.name}</span>
                            <span className="text-sm text-white/70 shrink-0">R$ {p.price.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}</span>
                          </span>
                          <span className="block text-[13px] text-white/50 mt-0.5">{resumoDoPlano(p)}</span>
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            )}

            {/* ── Banner de retomada ── */}
            {resumeBanner && (
              <div className="mb-6 rounded-2xl p-5 border"
                   style={{ background: "rgba(240,25,107,0.08)", borderColor: "rgba(240,25,107,0.3)" }}>
                <p className="text-sm font-semibold text-white mb-1">
                  🎵 Encontramos sua música em andamento!
                </p>
                <p className="text-sm text-white/60 mb-4">
                  Você já havia respondido parte do formulário. Deseja continuar de onde parou?
                </p>
                <div className="flex gap-3">
                  <button
                    onClick={() => resumeSession(resumeBanner)}
                    className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-white"
                    style={{ background: "linear-gradient(135deg, #f0196b, #d946ef)" }}
                  >
                    Continuar de onde parei
                  </button>
                  <button
                    onClick={startFresh}
                    className="flex-1 py-2.5 rounded-xl text-sm font-medium text-white/60 border border-white/10"
                  >
                    Começar do zero
                  </button>
                </div>
              </div>
            )}

            <div className="wizard-card">
              <div className="py-2 lg:py-0">

          {/* ===== LEAD CAPTURE — aparece após 1ª pergunta ===== */}
          {showLeadCapture && (
            <div>
              <div className="mb-6">
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full mb-4 text-[13px] font-semibold"
                     style={{ background: "rgba(240,25,107,0.15)", color: "#f0196b" }}>
                  ✨ Sua história já está sendo construída
                </div>
                <h1 className="text-xl font-bold tracking-tight mb-2">
                  Informe seu contato para continuar de qualquer dispositivo
                </h1>
                <p className="text-white/50 text-[15px]">
                  Assim suas respostas ficam salvas e você não perde nada se precisar pausar.
                </p>
              </div>

              <div className="space-y-4">
                {/* Nome */}
                <div className="space-y-2">
                  <label className="text-sm text-gray-200 font-medium pl-2">Seu nome completo</label>
                  <input
                    id="lead-nome" value={leadNome}
                    onChange={(e) => setLeadNome(e.target.value)}
                    placeholder="Ex: João Silva"
                    className="w-full bg-black/40 border border-white/10 rounded-3xl px-6 py-4 text-base outline-none focus:border-pink-500 transition-colors"
                  />
                </div>

                {/* E-mail */}
                <div className="space-y-2">
                  <label className="text-sm text-gray-200 font-medium pl-2">Seu e-mail</label>
                  <div className="relative">
                    <input
                      type="text" inputMode="email" autoComplete="email"
                      autoCapitalize="none" autoCorrect="off" spellCheck={false}
                      id="lead-email" value={leadEmail}
                      onChange={(e) => setLeadEmail(e.target.value)}
                      placeholder="Ex: joao@email.com"
                      className="w-full bg-black/40 rounded-3xl px-6 py-4 text-base outline-none transition-colors pr-12"
                      style={{
                        border: leadEmailDirty
                          ? leadEmailOk
                            ? "1px solid rgba(34,197,94,0.6)"
                            : "1px solid rgba(240,25,107,0.6)"
                          : "1px solid rgba(255,255,255,0.1)",
                      }}
                    />
                    {leadEmailDirty && (
                      <span className="absolute right-5 top-1/2 -translate-y-1/2 text-lg">
                        {leadEmailOk ? "✅" : "❌"}
                      </span>
                    )}
                  </div>
                  {emailSuggestion && (
                    <button
                      type="button"
                      onClick={() => setLeadEmail(emailSuggestion)}
                      className="text-sm text-yellow-400 hover:text-yellow-300 pl-2 text-left"
                    >
                      Você quis dizer <span className="underline font-medium">{emailSuggestion}</span>? Toque para corrigir.
                    </button>
                  )}
                </div>

                {/* WhatsApp */}
                <div className="space-y-2">
                  <label className="text-sm text-gray-200 font-medium pl-2">WhatsApp com DDD</label>
                  <div className="relative">
                    <input
                      type="tel"
                      inputMode="numeric"
                      id="lead-whatsapp" value={leadWhatsapp}
                      onChange={(e) => setLeadWhatsapp(maskWhatsapp(e.target.value))}
                      placeholder="(11) 99999-9999"
                      maxLength={16}
                      className="w-full bg-black/40 rounded-3xl px-6 py-4 text-base outline-none transition-colors pr-12"
                      style={{
                        border: leadWhatsappDirty
                          ? leadWhatsappOk
                            ? "1px solid rgba(34,197,94,0.6)"
                            : "1px solid rgba(240,25,107,0.6)"
                          : "1px solid rgba(255,255,255,0.1)",
                      }}
                    />
                    {leadWhatsappDirty && (
                      <span className="absolute right-5 top-1/2 -translate-y-1/2 text-lg">
                        {leadWhatsappOk ? "✅" : "❌"}
                      </span>
                    )}
                  </div>
                  {leadWhatsappDirty && !leadWhatsappOk && (
                    <p className="text-sm pl-2" style={{ color: "#f0196b" }}>
                      Formato: (XX) 9XXXX-XXXX — somente celular
                    </p>
                  )}
                </div>

                {/* Nome do homenageado — destaque especial.
                    NÃO aparece na composição livre: ali a pessoa está
                    escrevendo a própria música, não presenteando ninguém.
                    Medido em 30/10/2026 nos 88 pedidos autorais que
                    preencheram o campo: quase nada era pessoa. Vinha nome
                    artístico (um mesmo autor repetiu o dele 30 vezes),
                    gênero ("Metal", "Brasil Dance"), título da música e, num
                    caso, o prompt de estilo inteiro colado. E isso vaza pro
                    player público, que escreve "Uma música especial para
                    {nome}" — virou "Uma música especial para Metal". */}
                {!ehComposicao && (
                <div className="space-y-2 rounded-2xl p-4" style={{ background: "rgba(240,25,107,0.06)", border: "1px solid rgba(240,25,107,0.2)" }}>
                  <label className="text-sm font-semibold pl-1 flex items-center gap-2" style={{ color: "#f0196b" }}>
                    🎵 Para quem é essa música?
                  </label>
                  <p className="text-sm text-white/40 pl-1 -mt-1">Nome de quem vai receber a homenagem</p>
                  <div className="relative">
                    <input
                      id="lead-homenageado" value={leadHonoreeName}
                      onChange={(e) => setLeadHonoreeName(e.target.value)}
                      placeholder="Ex: Maria, Vovó Lúcia, Papai…"
                      className="w-full rounded-2xl px-5 py-3.5 text-base outline-none transition-colors"
                      style={{ background: "rgba(0,0,0,0.4)", border: "1px solid rgba(240,25,107,0.3)" }}
                    />
                  </div>
                </div>
                )}
              </div>


              <div className="mt-6 flex flex-col gap-3">
                <button
                  onClick={handleLeadSave}
                  data-acao-teclado
                  className={`w-full py-4 rounded-2xl text-base font-semibold text-white ${barraNoTeclado ? "max-lg:hidden" : ""}`}
                  style={{ background: "linear-gradient(135deg, #f0196b, #d946ef)", boxShadow: "0 4px 20px rgba(240,25,107,0.35)" }}
                >
                  Salvar e continuar →
                </button>
                <button
                  onClick={handleLeadSkip}
                  className="w-full py-3 rounded-2xl text-sm text-white/40 hover:text-white/60 transition-colors"
                >
                  Pular por agora
                </button>
              </div>
            </div>
          )}

          {/* ===== STEP 1 (versão B) — Para quem + a história ===== */}
          {!showLeadCapture && step === 1 && modoHistoria && (
            <PrimeiraTelaHistoria
              honoreeName={honoreeName}
              setHonoreeName={setHonoreeName}
              historia={historia}
              setHistoria={setHistoria}
              enviando={classificando}
              esconderBotao={barraNoTeclado}
              onContinuar={enviarHistoria}
              onGuiado={irParaGuiado}
              onLetraPronta={composicaoLivre && composicaoLivre.wizard_subcategories[0]
                ? () => {
                    track("recepcao", "porta_autoral")
                    handleSubcategoryClick(composicaoLivre.wizard_subcategories[0], composicaoLivre.label)
                  }
                : undefined}
            />
          )}

          {/* ===== STEP 1 — Ocasião ===== */}
          {!showLeadCapture && step === 1 && !modoHistoria && (
            <div>
              {naRecepcao && <RecepcaoAnuncio onCriar={irParaTemas} />}
              <div ref={temasRef} className="mb-5 scroll-mt-4">
                {/* Quem vem de anúncio veio pelo presente: o título manda
                    escolher a ocasião. Quem vem pela home vê também a porta do
                    compositor, que não é "ocasião" — pra esse segue a pergunta
                    aberta (posicionamento: música pra qualquer história). */}
                <h1 className="text-2xl lg:text-3xl font-bold tracking-tight">
                  {deFora ? "Escolha a ocasião da sua música" : "Qual história você quer transformar em música?"}
                </h1>
              </div>

              {/* Duas portas, não uma lista de sete.
                  A tela separa por INTENÇÃO: quem já compôs (e só precisa da
                  música) de quem vem presentear (e precisa ser guiado). Antes,
                  "Composição Livre" era o primeiro item de uma lista onde tudo
                  pesava igual — o compositor tinha que garimpar a opção dele
                  no meio de seis temas de homenagem.

                  O amarelo é o mesmo da arte da home (amostrado dos pixels do
                  letreiro), e o texto por cima dele é escuro: branco sobre
                  esse amarelo dá 1,9:1 e reprova em legibilidade. */}
              {occasions.length === 0 ? (
                <div className="grid lg:grid-cols-2 gap-3">
                  {[0, 1].map((i) => (
                    <div key={i} className="border border-white/10 bg-black/20 rounded-2xl p-5 animate-pulse">
                      <div className="h-4 w-40 bg-white/10 rounded mb-3" />
                      <div className="h-2.5 w-56 bg-white/5 rounded" />
                    </div>
                  ))}
                </div>
              ) : (
                <div className="grid lg:grid-cols-2 gap-3 items-start">

                  {/* ── Porta 1: quem já tem a letra ──
                      `order-last`: aparece DEPOIS da homenagem (embaixo no
                      celular, à direita no computador). Homenagem é o uso
                      principal; com o compositor em cima, o primeiro — e mais
                      chamativo — botão da tela era o do caminho de nicho. */}
                  {/* Quem chega de anúncio (deFora) veio pelo PRESENTE: a porta
                      do compositor vira um link discreto no fim, em vez de um
                      cartão amarelo com o botão mais chamativo da tela. */}
                  {composicaoLivre && composicaoLivre.wizard_subcategories[0] && deFora && (
                    <button
                      onClick={() => {
                        track("recepcao", "porta_autoral")
                        handleSubcategoryClick(composicaoLivre.wizard_subcategories[0], composicaoLivre.label)
                      }}
                      className="order-last text-[14px] text-white/50 underline underline-offset-4 decoration-white/25 py-2 justify-self-center"
                    >
                      Já tem a letra pronta? Cole aqui
                    </button>
                  )}
                  {composicaoLivre && composicaoLivre.wizard_subcategories[0] && !deFora && (
                    <button
                      onClick={() => {
                        if (deFora) track("recepcao", "porta_autoral")
                        handleSubcategoryClick(composicaoLivre.wizard_subcategories[0], composicaoLivre.label)
                      }}
                      className="order-last text-left rounded-2xl p-5 transition-all hover:brightness-110 active:scale-[0.99]"
                      style={{ background: "rgba(248,171,8,0.06)", border: "1px solid rgba(248,171,8,0.45)" }}
                    >
                      <span className="inline-block text-[11px] uppercase tracking-[0.12em] rounded-full px-2.5 py-1 mb-3"
                            style={{ color: "#f8ab08", border: "1px solid rgba(248,171,8,0.4)" }}>
                        Para quem compõe
                      </span>
                      <h2 className="text-base font-semibold mb-1.5 flex items-center gap-2">
                        <span>🎧</span>
                        <span style={{ background: "linear-gradient(90deg,#f6b440,#f8ab08 55%,#e98811)", WebkitBackgroundClip: "text", backgroundClip: "text", color: "transparent" }}>
                          Quero fazer música
                        </span>
                      </h2>
                      <p className="text-sm leading-relaxed mb-4" style={{ color: "rgba(255,255,255,0.55)" }}>
                        Cole a sua letra e escolha o estilo.
                      </p>
                      <span className="block text-center rounded-xl py-3 text-sm font-bold"
                            style={{ background: "linear-gradient(135deg,#f6b440,#f8ab08 55%,#e98811)", color: "#1a1205" }}>
                        Colar minha letra →
                      </span>
                    </button>
                  )}

                  {/* ── Porta 2: homenagem, com os temas em quadrante ── */}
                  <div className="rounded-2xl p-5" style={{ background: "rgba(255,255,255,0.02)", border: "1px solid rgba(240,25,107,0.35)" }}>
                    <span className="inline-block text-[11px] uppercase tracking-[0.12em] rounded-full px-2.5 py-1 mb-3"
                          style={{ color: "#f0196b", border: "1px solid rgba(240,25,107,0.4)" }}>
                      Para presentear
                    </span>
                    <h2 className="text-base font-semibold mb-1.5 flex items-center gap-2">
                      <span>💝</span><span style={{ color: "#f0196b" }}>Quero homenagear alguém</span>
                    </h2>

                    {/* O tema escolhido TROCA o quadrante pela lista dele, em vez
                        de expandir empurrando os outros pra baixo: mantém o
                        alinhamento da grade e não cria um passo novo no funil. */}
                    {temaAberto ? (
                      <>
                        <button
                          onClick={() => (noApp ? window.history.back() : setSelectedContext(""))}
                          className="text-[13px] text-white/45 hover:text-white/70 transition-colors mb-3"
                        >
                          ← todos os temas
                        </button>
                        <p className="text-sm font-medium text-white/70 mb-2">{temaAberto.emoji} {temaAberto.label}</p>
                        <div className="grid gap-2">
                          {temaAberto.wizard_subcategories.map((sub) => (
                            <button
                              key={sub.id}
                              onClick={() => handleSubcategoryClick(sub, temaAberto.label)}
                              className={`rounded-xl px-4 py-3 border text-left text-[15px] transition-all ${
                                selectedSubcategory === sub.label
                                  ? "border-pink-500 bg-pink-500/10"
                                  : "border-white/10 bg-black/30 hover:border-pink-500"
                              }`}
                            >
                              {sub.emoji} {sub.label}
                            </button>
                          ))}
                        </div>
                      </>
                    ) : (
                      <>
                        <p className="text-sm leading-relaxed mb-4" style={{ color: "rgba(255,255,255,0.55)" }}>
                          Você conta, a gente escreve a letra.
                        </p>
                        <div className="grid grid-cols-2 gap-2">
                          {temas.map((occasion) => (
                            <button
                              key={occasion.id}
                              onClick={() => {
                                if (deFora) track("recepcao", `grade_${occasion.label}`)
                                setSelectedContext(occasion.label)
                              }}
                              className="relative rounded-xl p-3 pr-7 border border-white/15 bg-black/30 hover:border-pink-500/60 active:border-pink-500 active:bg-pink-500/10 transition-all text-left"
                            >
                              <span className="block text-lg leading-none mb-1.5">{occasion.emoji}</span>
                              <span className="block text-[15px] text-white leading-snug">{occasion.label}</span>
                              {/* Seta: sem ela o quadrante parecia ilustração, e o
                                  único "botão" visível era o da letra pronta. */}
                              <span aria-hidden className="absolute right-2.5 top-1/2 -translate-y-1/2 text-pink-400 text-lg leading-none">›</span>
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                  </div>

                </div>
              )}
            </div>
          )}

          {/* ===== STEP 2 (versão B) — Tema entendido + pergunta extra ===== */}
          {!showLeadCapture && step === 2 && modoHistoria && (
            <PerguntaExtraTela
              tema={<TemaEntendido context={selectedContext} subcategory={selectedSubcategory} onTrocar={() => setAjuda("tema")} />}
              pergunta={perguntaExtra}
              resposta={answers[perguntaExtra] ?? ""}
              setResposta={(fn) => setAnswers((prev) => ({ ...prev, [perguntaExtra]: fn(prev[perguntaExtra] ?? "") }))}
              esconderBotao={barraNoTeclado}
              onContinuar={nextStep}
              onPular={pularPerguntaExtra}
            />
          )}

          {/* ===== STEP 2 — Perguntas ===== */}
          {!showLeadCapture && step === 2 && !modoHistoria && (
            <div>
              <div className="mb-5">
                <h1 className="text-xl font-bold tracking-tight">Vamos criar algo inesquecível</h1>
              </div>

              <div className="rounded-2xl p-5" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.08)" }}>
                <div className="flex items-center justify-between mb-4">
                  <span className="text-sm text-pink-400 font-medium">
                    Pergunta {questionStep + 1} de {questions.length}
                  </span>
                  <div className="flex gap-1">
                    {questions.map((_, i) => (
                      <div
                        key={i}
                        className={`h-1.5 rounded-full transition-all ${
                          i < questionStep
                            ? "bg-pink-500 w-4"
                            : i === questionStep
                            ? "bg-pink-400 w-6"
                            : "bg-white/20 w-3"
                        }`}
                      />
                    ))}
                  </div>
                </div>

                <h2 data-contexto-teclado className="text-lg font-bold mb-3">{currentQuestion}</h2>

                <div className="relative">
                  <textarea
                    rows={4}
                    value={answers[currentQuestion] || ""}
                    onChange={(e) =>
                      setAnswers({ ...answers, [currentQuestion]: e.target.value })
                    }
                    placeholder="Escreva com carinho… cada detalhe faz diferença ❤️"
                    className="w-full bg-black/40 border border-white/10 rounded-2xl px-4 py-3 pr-14 text-sm outline-none focus:border-pink-500 resize-none transition-colors placeholder:text-white/30"
                  />
                  <div className="absolute bottom-3 right-3">
                    <MicButton
                      onResult={(text) =>
                        setAnswers((prev) => ({
                          ...prev,
                          [currentQuestion]: prev[currentQuestion]
                            ? prev[currentQuestion].trimEnd() + " " + text
                            : text,
                        }))
                      }
                      onInterim={setInterimText}
                    />
                  </div>
                </div>

                {interimText && (
                  <p className="text-sm text-pink-300/70 px-1 mt-1 italic animate-pulse">
                    🎤 {interimText}…
                  </p>
                )}

                <button
                  onClick={nextStep}
                  data-acao-teclado
                  className={`${barraNoTeclado ? "hidden" : "lg:hidden"} w-full mt-3 py-3.5 rounded-2xl text-base font-semibold text-white`}
                  style={{ background: "linear-gradient(135deg, #f0196b, #d946ef)", boxShadow: "0 4px 20px rgba(240,25,107,0.35)" }}
                >
                  Continuar →
                </button>
              </div>
            </div>
          )}

          {/* ===== STEP 3 — Estilo musical ===== */}
          {!showLeadCapture && step === 3 && (
            <div>
              {/* Na B, o tema escolhido pela IA fica à vista (e trocável)
                  também aqui: sem pergunta extra, esta é a 1ª tela depois
                  da história. */}
              {!ehComposicao && (
                <div className="mb-4">
                  <TemaEntendido
                    context={selectedContext}
                    subcategory={selectedSubcategory}
                    daIA={modoHistoria}
                    onTrocar={() => setAjuda(modoHistoria ? "tema" : "completo")}
                  />
                </div>
              )}

              {/* ── Essenciais da ocasião que a história não trouxe (fase 2b) ──
                  Ex.: chá revelação sem dizer se é menino ou menina. Tipo
                  "select" vira botões; texto ganha sugestões tocáveis. */}
              {modoHistoria && reavaliando && (
                <p className="mb-4 text-sm text-white/55 animate-pulse">Conferindo o que a letra precisa pra essa ocasião…</p>
              )}
              {modoHistoria && !reavaliando && essenciais.length > 0 && (
                <div id="secao-essenciais" className="mb-6 rounded-2xl border border-pink-500/40 bg-pink-500/[0.06] p-4 scroll-mt-6 lg:scroll-mt-28">
                  <h2 className="text-base font-bold mb-3">Pra letra ficar certinha</h2>
                  <div className="flex flex-col gap-4">
                    {essenciais.map((label, i) => {
                      const q = perguntasDoSub.find((x) => x.label === label)
                      const opcoes = (q?.opcoes ?? []).filter(Boolean)
                      const valor = answers[label] ?? ""
                      const setValor = (v: string) => setAnswers((prev) => ({ ...prev, [label]: v }))
                      return (
                        <div key={label} id={`essencial-${i}`} className="scroll-mt-6 lg:scroll-mt-28">
                          <p className="text-[15px] font-semibold mb-2">{label}</p>
                          {q?.type === "select" && opcoes.length ? (
                            <div className="flex flex-wrap gap-2">
                              {opcoes.map((op) => (
                                <button key={op} type="button" aria-pressed={valor === op} onClick={() => setValor(op)}
                                        className={`rounded-xl px-4 py-2.5 border text-[15px] font-medium transition-colors ${
                                          valor === op ? "border-pink-500 bg-pink-500/15 text-white" : "border-white/15 bg-black/30 text-white/85"
                                        }`}>
                                  {op}
                                </button>
                              ))}
                            </div>
                          ) : (
                            <>
                              <input
                                value={valor}
                                onChange={(e) => setValor(e.target.value)}
                                maxLength={300}
                                aria-label={label}
                                className="w-full rounded-xl px-3 py-2.5 border border-white/15 bg-black/30 text-base text-white outline-none focus:border-pink-500"
                              />
                              {opcoes.length > 0 && (
                                <div className="flex flex-wrap gap-1.5 mt-2">
                                  {opcoes.map((op) => (
                                    <button key={op} type="button" onClick={() => setValor(op)}
                                            className="rounded-full px-3 py-1.5 text-[13px] border border-white/15 bg-black/30 text-white/80">
                                      {op}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}
              <div className="mb-4">
                <h1 className="text-xl font-bold tracking-tight">Defina o estilo</h1>
              </div>

              <div className="mb-4">
                <h2 id="secao-estilo" className="text-xs font-semibold mb-2 uppercase tracking-widest scroll-mt-6 lg:scroll-mt-28" style={{ color: "#f0196b" }}>Estilo musical</h2>
                {faltaNoEstilo === "estilo" && !musicalStyle && (
                  <p className="text-sm text-red-300 mb-2">Escolha uma opção abaixo.</p>
                )}

                <div className="grid grid-cols-2 md:grid-cols-3 gap-2 overflow-hidden">
                  {/* Lista em lib/ritmo.ts, compartilhada com o catálogo.
                      Era um literal solto aqui, e o emoji faz parte do texto
                      GRAVADO em musicalStyle: quando o emoji de um ritmo
                      mudava, os pedidos antigos seguiam com o velho e o
                      catálogo passava a enxergar dois ritmos onde há um
                      ("🎵 Forró" e "🪗 Forró"). Uma lista só impede novas
                      divergências; as antigas o lib unifica na leitura. */}
                  {RITMOS.map((item) => (
                    <button
                      key={item}
                      onClick={() => clicarEstilo(item)}
                      className={`min-w-0 w-full rounded-xl px-3 py-2.5 border transition-all text-left text-[15px] font-medium overflow-hidden ${
                        musicalStyle === item
                          ? "border-pink-500 bg-pink-500/10 text-white"
                          : "border-white/10 bg-black/30 hover:border-pink-500/50 text-gray-300"
                      }`}
                    >
                      {item}
                      {sugestaoRitmos.includes(item) && (
                        <span className="ml-1.5 align-middle inline-block rounded-full px-1.5 py-0.5 text-[11px] font-semibold text-pink-300 border border-pink-500/50">combina</span>
                      )}
                    </button>
                  ))}
                </div>
              </div>

              <div className="mb-4">
                <h2 id="secao-voz" className="text-xs font-semibold mb-2 uppercase tracking-widest scroll-mt-6 lg:scroll-mt-28" style={{ color: "#f0196b" }}>Tipo de voz</h2>
                {faltaNoEstilo === "voz" && !voiceType && (
                  <p className="text-sm text-red-300 mb-2">Escolha uma opção abaixo.</p>
                )}
                <div className="grid grid-cols-2 gap-2 overflow-hidden">
                  {["👨 Masculina", "👩 Feminina"].map((item) => (
                    <button
                      key={item}
                      onClick={() => setVoiceType(item)}
                      className={`min-w-0 w-full rounded-xl px-3 py-2.5 border transition-all text-left text-[15px] font-medium overflow-hidden ${
                        voiceType === item
                          ? "border-pink-500 bg-pink-500/10 text-white"
                          : "border-white/10 bg-black/30 hover:border-pink-500/50 text-gray-300"
                      }`}
                    >
                      {item}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                {/* Referência do cliente — entre o estilo e a emoção, que é
                    onde ela pertence: é o mesmo assunto (como a música soa).
                    NÃO substitui a lista de gêneros: o `musicalStyle` é o
                    dado estruturado que alimenta as facetas de busca da Rede
                    ("🎶 Pagode · 5"). Trocar um pelo outro derrubaria os
                    filtros do catálogo. */}
                <h2 className="text-xs font-semibold mb-2 uppercase tracking-widest" style={{ color: "#f0196b" }}>
                  Alguma referência? <span className="text-white/35 normal-case tracking-normal font-normal">(opcional)</span>
                </h2>
                <input
                  value={styleReference}
                  onChange={(e) => setStyleReference(e.target.value)}
                  maxLength={120}
                  placeholder="ex.: tipo Legião Urbana, com o peso do Foo Fighters"
                  className="w-full rounded-xl px-3 py-2.5 border border-white/10 bg-black/30 text-sm text-white placeholder:text-white/25 outline-none focus:border-pink-500/60 transition-colors mb-1"
                />
                <p className="text-[13px] text-white/35 mb-5">
                  Uma música ou banda que lembre o que você imagina. Usamos só a <strong className="text-white/50">sonoridade</strong> como inspiração — a sua música é original.
                </p>

                <h2 id="secao-emocao" className="text-xs font-semibold mb-2 uppercase tracking-widest scroll-mt-6 lg:scroll-mt-28" style={{ color: "#f0196b" }}>Emoção da música</h2>
                {faltaNoEstilo === "emocao" && !emotion && (
                  <p className="text-sm text-red-300 mb-2">Escolha uma opção abaixo.</p>
                )}
                {/* 6 primeiro (as que a IA viu combinar com a história; sem
                    IA, as 6 mais usadas) e "Ver todas" — nada some: as 15
                    continuam a um toque. Emoção já escolhida fora das 6 abre
                    a lista inteira, senão a escolha ficaria escondida. */}
                <div className="grid grid-cols-2 md:grid-cols-3 gap-2 overflow-hidden">
                  {emocoesNaTela.map((item) => (
                    <button
                      key={item}
                      onClick={() => setEmotion(item)}
                      className={`min-w-0 w-full rounded-xl px-3 py-2.5 border transition-all text-left text-[15px] font-medium overflow-hidden ${
                        emotion === item
                          ? "border-pink-500 bg-pink-500/10 text-white"
                          : "border-white/10 bg-black/30 hover:border-pink-500/50 text-gray-300"
                      }`}
                    >
                      {item}
                    </button>
                  ))}
                </div>
                {emocoesNaTela.length < EMOCOES.length && (
                  <button type="button" onClick={() => setTodasEmocoes(true)}
                          className="mt-2 text-sm font-medium text-pink-300 underline underline-offset-2">
                    Ver todas as {EMOCOES.length} emoções
                  </button>
                )}
              </div>
            </div>
          )}

          {/* ===== STEP 4 — Dados de contato ===== */}
          {!showLeadCapture && step === 4 && (
            <div>
              <div className="mb-5">
                <h1 className="text-xl font-bold tracking-tight">
                  {modoHistoria ? "Para onde mandamos a música?" : leadCaptured && nome ? "Confirme seus dados para o envio" : "Preencha os dados para o envio"}
                </h1>
                {modoHistoria && (
                  <p className="text-white/50 text-sm mt-1">Ela fica pronta em poucos minutos depois do pagamento.</p>
                )}
                {leadCaptured && nome && (
                  <p className="text-white/50 text-sm mt-1">Seus dados foram preenchidos automaticamente ✓</p>
                )}
              </div>

              <div className="grid md:grid-cols-2 gap-5">
                <div className="space-y-2">
                  <label className="text-sm text-gray-200 font-medium pl-2">
                    Seu nome completo
                  </label>
                  <div className="relative">
                    <input
                      value={nome}
                      onChange={(e) => setNome(e.target.value)}
                      id="campo-nome" placeholder="Ex: João Silva"
                      className="w-full bg-black/40 border border-white/10 rounded-3xl px-6 py-5 text-lg outline-none focus:border-pink-500 transition-colors"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="text-sm text-gray-200 font-medium pl-2">
                    Seu e-mail
                  </label>
                  {contaEmail ? (
                    // Informação, não campo desabilitado: campo apagado dá
                    // vontade de clicar e frustra. A saída é trocar de conta,
                    // que é exatamente o que comprar com outro e-mail significa.
                    <div className="w-full bg-black/20 border border-white/10 rounded-3xl px-6 py-5">
                      <p className="text-lg truncate">{contaEmail}</p>
                      <p className="text-sm text-white/40 mt-1">
                        Sua música vai para esta conta.{" "}
                        <a href="/minha-musica" className="text-pink-400 underline">Não é você?</a>
                      </p>
                    </div>
                  ) : (
                    <input
                      type="text" inputMode="email" autoComplete="email"
                      autoCapitalize="none" autoCorrect="off" spellCheck={false}
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      id="campo-email" placeholder="Ex: joao@email.com"
                      className="w-full bg-black/40 border border-white/10 rounded-3xl px-6 py-5 text-lg outline-none focus:border-pink-500 transition-colors"
                    />
                  )}
                </div>

                <div className="space-y-2 md:col-span-2">
                  <label className="text-sm text-gray-200 font-medium pl-2">
                    WhatsApp com DDD
                  </label>
                  <div className="relative max-w-sm">
                    <input
                      type="tel"
                      inputMode="numeric"
                      value={whatsapp}
                      onChange={(e) => setWhatsapp(maskWhatsapp(e.target.value))}
                      id="campo-whatsapp" placeholder="(11) 99999-9999"
                      maxLength={16}
                      className="w-full bg-black/40 rounded-3xl px-6 py-5 text-lg outline-none transition-colors pr-12"
                      style={{
                        border: whatsappDirty
                          ? whatsappOk
                            ? "1px solid rgba(34,197,94,0.6)"
                            : "1px solid rgba(240,25,107,0.6)"
                          : "1px solid rgba(255,255,255,0.1)",
                      }}
                    />
                    {whatsappDirty && (
                      <span className="absolute right-5 top-1/2 -translate-y-1/2 text-lg">
                        {whatsappOk ? "✅" : "❌"}
                      </span>
                    )}
                  </div>
                  {whatsappDirty && !whatsappOk && (
                    <p className="text-sm pl-2" style={{ color: "#f0196b" }}>
                      Formato: (XX) 9XXXX-XXXX — somente celular
                    </p>
                  )}
                </div>
              </div>

              {/* Nome do homenageado — some na composição livre, pelo mesmo
                  motivo da captura de lead (ver o comentário lá). O rótulo
                  aqui dizia "(opcional)" na autoral, mas opcional não bastava:
                  o campo continuava convidando, e o que entrava nele ia parar
                  no player como destinatário. */}
              {/* Na B o nome de quem recebe já foi pedido na 1ª tela. */}
              {!ehComposicao && !modoHistoria && (
              <div className="mt-5 rounded-2xl p-5" style={{ background: "rgba(240,25,107,0.06)", border: "1px solid rgba(240,25,107,0.2)" }}>
                <label className="text-sm font-semibold flex items-center gap-2 mb-1" style={{ color: "#f0196b" }}>
                  🎵 Para quem é essa música?
                  {ehComposicao && <span className="text-[13px] font-normal text-white/40">(opcional)</span>}
                </label>
                <p className="text-sm text-white/40 mb-3">
                  {ehComposicao
                    ? "Se for uma homenagem, o nome aparece no player. Pode deixar em branco."
                    : "Nome de quem vai receber a homenagem"}
                </p>
                <div className="relative">
                  <input
                    value={honoreeName}
                    onChange={(e) => setHonoreeName(e.target.value)}
                    id="campo-homenageado" placeholder="Ex: Maria, Vovó Lúcia, Papai…"
                    className="w-full rounded-2xl px-5 py-3.5 text-base outline-none transition-colors"
                    style={{ background: "rgba(0,0,0,0.4)", border: "1px solid rgba(240,25,107,0.3)" }}
                  />
                </div>
              </div>

              )}

              <div className="mt-4 bg-white/5 border border-white/10 rounded-2xl p-5 text-[15px] text-gray-200 leading-relaxed">
                🔒 Seus dados são privados e usados exclusivamente para entrega da sua música.
              </div>
            </div>
          )}

          {/* ===== STEP 5 — Resumo ===== */}
          {!showLeadCapture && step === 5 && (
            <div>
              {/* Título do resumo só sem a revelação: gerando e revelado têm
                  o próprio título (RevelacaoLetra.tsx). */}
              {(previaStatus === "inicial" || previaStatus === "calmo") && (
              <div className="mb-5">
                <h1 className="text-xl font-bold tracking-tight">{modoHistoria ? "Veja como ficou" : "Confira o resumo antes de finalizar"}</h1>
              </div>
              )}

              {/* ── Prévia da letra ── (30/11/2026: revelação com a letra
                  inteira — ver app/criar/RevelacaoLetra.tsx)
                  "inicial" não renderiza nada: dura só o instante entre o
                  mount do passo 5 e o efeito que dispara gerarPrevia(),
                  passando pra "gerando" sozinho. */}

              {previaStatus === "gerando" && <ComposicaoSuspense nome={honoreeName} />}

              {previaStatus === "revelado" && (
                <RevelacaoLetra
                  secoes={secoes}
                  refrao={refrao}
                  nome={honoreeName}
                  precoMinimo={planosDeMusica[0]?.price ?? null}
                />
              )}

              {/* Mesmos cards de sempre, só menores e sem o brilho: o glow
                  passa a ser exclusivo do card da letra, pra que os dois possam
                  ser rosa sem disputar a atenção. Desde a revelação (30/11)
                  ficam DEPOIS da letra: o protagonista é ela. */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-5">
                {[
                  { label: "Ocasião", value: selectedSubcategory },
                  { label: "Estilo",  value: musicalStyle },
                  { label: "Emoção",  value: emotion },
                  { label: "Voz",     value: voiceType },
                ].map(({ label, value }) => (
                  <div key={label} className="border border-pink-500/40 bg-pink-500/10 rounded-xl px-3 py-2.5">
                    <p className="text-[11px] text-pink-400 font-medium mb-0.5 uppercase tracking-wider">{label}</p>
                    <p className="text-sm font-semibold text-white leading-snug">{value}</p>
                  </div>
                ))}
              </div>

              {previaStatus === "calmo" && (
                <div className="flex items-start gap-2.5 rounded-2xl px-4 py-3.5 mb-5"
                     style={{ border: "1px solid rgba(255,255,255,0.12)" }}>
                  <span className="text-sm">🎵</span>
                  <p className="text-sm text-white/60 leading-relaxed">
                    Sua música vai ser composta assim que você finalizar.
                  </p>
                </div>
              )}

              {/* Plano + contato na própria tela da letra (02/12/2026).
                  Esperando a letra ("gerando") não aparece: o momento é dela. */}
              {previaStatus !== "gerando" && previaStatus !== "inicial" && (
                <PlanosNaLetra
                  planos={planosDeMusica}
                  selecionado={planoPre}
                  onSelecionar={(p) => {
                    setPlanoPre(p)
                    track("previa_letra", `plano:${p.id}`.slice(0, 120))
                  }}
                  nome={nome}
                  setNome={setNome}
                  email={email}
                  setEmail={setEmail}
                  emailDaConta={contaEmail}
                  termsAccepted={termsAccepted}
                  setTermsAccepted={setTermsAccepted}
                  temHomenageado={!ehComposicao && !!honoreeName.trim()}
                  pacote={pacote}
                  precoFotosDepois={precoFotosDepois}
                />
              )}

              {/* ── Conferência: sempre disponível, em qualquer estado ──
                  Fora na B: ali ainda não há dados pra conferir nem corrigir
                  (eles vêm na tela seguinte). */}
              {!modoHistoria && (
              <div className="border-t border-white/10 pt-3 mb-2">
                <button
                  onClick={() => setDadosAbertos(!dadosAbertos)}
                  className="w-full flex items-center justify-between"
                >
                  <span className="text-sm text-white/60">👤 Seus dados e respostas</span>
                  <span className="text-white/35 text-sm">{dadosAbertos ? "▲" : "▼"}</span>
                </button>
                {dadosAbertos && (
                  <>
                    <div className="mt-3 bg-black/40 border border-white/10 rounded-2xl p-5 whitespace-pre-wrap text-gray-300 leading-relaxed text-sm max-h-80 overflow-y-auto">
                      {resumo}
                    </div>
                    {/* Nome e e-mail se corrigem logo abaixo, nos campos da
                        própria tela (PlanosNaLetra): a tela de dados saiu. */}
                  </>
                )}
              </div>
              )}

            </div>
          )}

            </div>
            </div>


            {/* Botões de navegação — desktop */}
            {!showLeadCapture && (
              <>
              {/* Termos: desde 02/12/2026 ficam na tela da letra, junto do
                  botão que cria o pedido (app/criar/PlanosNaLetra.tsx). */}
              <div className="hidden lg:flex justify-between items-center mt-10">
                {step >= 1 ? (
                  <button onClick={prevStep} disabled={submitting}
                          className="transition-all px-7 py-3.5 rounded-2xl text-sm font-medium text-white/60 hover:text-white disabled:opacity-40"
                          style={{ background: "rgba(255,255,255,0.05)", border: "1px solid rgba(255,255,255,0.09)" }}>
                    ← Voltar
                  </button>
                ) : <div />}
                {step > 1 && step < 5 && !(modoHistoria && step === 2) && (
                  <button onClick={nextStep} disabled={submitting}
                          className="transition-all px-9 py-3.5 rounded-2xl text-base font-semibold text-white disabled:opacity-60 flex items-center gap-3"
                          style={{ background: "linear-gradient(135deg, #f0196b, #d946ef)", boxShadow: "0 4px 20px rgba(240,25,107,0.35)" }}>
                    {modoHistoria && step === 4
                      ? (submitting ? <><span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />Enviando…</> : "Finalizar e escolher produto →")
                      : "Continuar →"}
                  </button>
                )}
                {step === 5 && previaStatus !== "gerando" && previaStatus !== "inicial" && (
                  <button onClick={quererOuvir} disabled={submitting}
                          className="transition-all px-9 py-3.5 rounded-2xl text-base font-semibold text-white disabled:opacity-60 flex items-center gap-3"
                          style={{ background: "linear-gradient(135deg, #f0196b, #d946ef)", boxShadow: "0 4px 24px rgba(240,25,107,0.4)" }}>
                    {rotuloQuererOuvir}
                  </button>
                )}
              </div>
              </>
            )}

          </div>
        </div>

        {/* ── Aviso de erro flutuante (embaixo) ── ver `avisoErro` */}
        {!avisoNoTopo && (
          <div className="relative h-0 shrink-0 z-30">{avisoErro("embaixo")}</div>
        )}

        {/* Botão fixo no rodapé — mobile.
            Estilo, dados e prévia têm sempre. As perguntas e o "Informe seu
            contato" têm o botão no meio do conteúdo — mas com o TECLADO
            ABERTO ele passa pra cá, preso logo acima do teclado. Tentar
            rolar o conteúdo pra caber campo + botão falhava em celular
            pequeno (iPhone SE: faltava 1px) e voltaria a falhar com qualquer
            pergunta mais longa; a barra fixa aparece em qualquer tamanho. */}
        {(barraNoTeclado || (!showLeadCapture && step !== 1 && step !== 2 && !(step === 5 && (previaStatus === "gerando" || previaStatus === "inicial")))) && (
          <div className={`lg:hidden shrink-0 px-5 border-t border-white/[0.06] ${teclado ? "py-2" : "py-4"}`}
               style={{ background: "rgba(7,6,13,0.95)", backdropFilter: "blur(16px)" }}>
            {showLeadCapture ? (
              // onMouseDown/preventDefault: o toque no botão não tira o foco do
              // campo antes do clique — sem isso o teclado começa a fechar, a
              // barra desce junto e o toque cai no vazio.
              <button onMouseDown={(e) => e.preventDefault()} onClick={handleLeadSave}
                      className="w-full py-3 rounded-2xl text-base font-semibold text-white"
                      style={{ background: "linear-gradient(135deg, #f0196b, #d946ef)", boxShadow: "0 4px 20px rgba(240,25,107,0.35)" }}>
                Salvar e continuar →
              </button>
            ) : step < 5 ? (
              // Na B: 1ª tela (só aparece aqui com o teclado aberto) envia a
              // história; a tela de dados (4) é a última e cria o pedido.
              <button onClick={modoHistoria && step === 1 ? enviarHistoria : nextStep}
                      onMouseDown={(e) => { if (teclado) e.preventDefault() }}
                      disabled={submitting || classificando}
                      className={`w-full rounded-2xl text-base font-semibold text-white disabled:opacity-60 flex items-center justify-center gap-3 ${teclado ? "py-3" : "py-4"}`}
                      style={{ background: "linear-gradient(135deg, #f0196b, #d946ef)", boxShadow: "0 4px 20px rgba(240,25,107,0.35)" }}>
                {submitting || classificando
                  ? <><span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />{classificando ? "Lendo a sua história…" : "Enviando…"}</>
                  : modoHistoria && step === 4 ? "Finalizar e escolher produto →" : "Continuar →"}
              </button>
            ) : (
              <button onClick={quererOuvir} disabled={submitting}
                      className="w-full py-4 rounded-2xl text-base font-semibold text-white disabled:opacity-60 flex items-center justify-center gap-3"
                      style={planoPre
                        ? { background: "linear-gradient(135deg, #f0196b, #d946ef)", boxShadow: "0 4px 24px rgba(240,25,107,0.4)" }
                        : { background: "transparent", border: "1.5px solid #f0196b", color: "#f9a8d4" }}>
                {rotuloQuererOuvir}
              </button>
            )}
          </div>
        )}

        <div className="hidden lg:block">
          <Footer />
        </div>

        {/* App: na PRIMEIRA tela (escolha do tema) a barra de abas aparece —
            a pessoa ainda está explorando e precisa ver que o app tem SpotFiz,
            Carreira etc. A partir da primeira pergunta ela some e o foco é
            terminar a música (decisão de 2026-08-28 segue valendo daí em diante). */}
        {noApp && step === 1 && !showLeadCapture && (
          <TabBarMobile
            aba={null}
            onAba={(a) => router.push(a === "home" ? "/" : `/minha-musica?aba=${a}`)}
            onCriar={() => {}}
          />
        )}

      </div>
    </div>
  )
}
