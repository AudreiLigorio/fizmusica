"use client"

import { useEffect, useState, useRef } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { Suspense } from "react"
import { supabase } from "@/lib/supabase"
import type { User } from "@supabase/supabase-js"
import Header from "@/app/components/Header"
import Footer from "@/app/components/Footer"
import QRModal from "@/app/components/QRModal"
import PreparoFlow from "./PreparoFlow"
import DetalhesPedido from "./DetalhesPedido"
import AjudaCliente from "./AjudaCliente"
import EscolherVersao from "./EscolherVersao"
import VersoesEntregues, { type OfertaFotos, type OfertaPacote } from "./VersoesEntregues"
import DatasEspeciais from "./DatasEspeciais"
import ReferirAmigos from "./ReferirAmigos"
import MinhasMusicas, { type LibraryTrack } from "./MinhasMusicas"
import MinhasPublicadas from "./MinhasPublicadas"
import AbaMusicas from "./AbaMusicas"
import { CatalogoProvider } from "./CatalogoContext"
import { PlayerProvider } from "./PlayerContext"
import { ToastProvider } from "./ToastContext"
import MiniPlayer from "./MiniPlayer"
import InfoTooltip from "./InfoTooltip"
import { TabBarMobile, TabsDesktop, FecharPlayerForaDeMusicas, type Aba } from "./AreaTabs"
import CarreiraPainel from "./CarreiraPainel"
import AreaPublica from "./AreaPublica"
import MinhaCarreira from "./MinhaCarreira"
import SaldoCreditos from "./SaldoCreditos"
import { confirmar } from "@/app/components/Dialogo"
import { apelidoPadrao } from "@/lib/apelido"
import ExcluirConta from "./ExcluirConta"
import { dbTime } from "@/lib/date"
import type { PlanFeatures } from "@/lib/planFeatures"
import AvisoCompraApp from "@/app/components/AvisoCompraApp"
import { useBloquearCompraNoApp, estaNoAppPlay } from "@/lib/canal"

// Pedido antigo/sem produto vem sem `features` da API — libera tudo, mesma
// regra do servidor: dado faltando não pode cancelar recurso já pago.
const TUDO: PlanFeatures = { fotos: 10, letraSincronizada: true, qrcode: true, download: true, revisao: true }

type Order = {
  id: string
  nome?: string
  email?: string
  whatsapp?: string
  context: string
  subcategory: string
  musicalStyle?: string
  voiceType?: string
  emotion?: string
  honoreeName?: string | null
  status: string
  paymentStatus: string
  createdAt: string
  photo_token?: string | null
  slug?: string | null
  products?: { name: string; price: number } | null
  features?: PlanFeatures
  payments?: { amount: number; mpStatus: string | null; paidAt?: string | null } | null
  revision?: { status: string } | null
  is_revision?: boolean
  mp3Url?: string | null
  musicName?: string | null
  // false = link público vencido pelo expurgo (Admin → Operação).
  linkAtivo?: boolean
  linkPrazoDias?: number | null
  lyrics?: string | null
  lyricsLrc?: string | null
  sharing_term_accepted_at?: string | null
  lyricsApproved?: boolean
  // Termo de estilo que o sistema removeu sozinho pra conseguir gerar (o
  // estúdio não aceita nome de artista). Mostrado como aviso: o pedido dela
  // foi alterado, e ela precisa saber o quê e por quê.
  estilo_termo_removido?: string | null
  photoCount?: number
  ofertaFotos?: OfertaFotos | null
  ofertaPacote?: OfertaPacote | null
  productId?: string | null
  musicStatus?: string | null
  tracks?: { audioId: string; audioUrl: string; imageUrl: string | null; title: string | null; duration: number | null }[] | null
  publication_consent?: boolean
  // Tirada da Rede pelo admin após denúncia: o cliente segue ouvindo, mas o
  // link público dá 404 — então nada de selo "na Rede" nem compartilhar.
  rede_oculta?: boolean
  answers?: { question: string; answer: string; position: number }[]
  shipping_name?: string | null
  shipping_cep?: string | null
  shipping_address?: string | null
  shipping_number?: string | null
  shipping_complement?: string | null
  shipping_neighborhood?: string | null
  shipping_city?: string | null
  shipping_state?: string | null
  shipping_phone?: string | null
}

type StepState = "done" | "current" | "todo"

// Jornada do cliente pós-pagamento. Cada passo é um ESTADO REAL do pedido —
// se não dá pra derivar de uma flag, não vira passo.
//
// "Versão" (escolher entre as 2 faixas do Suno) existe porque é ação pendente
// do cliente: antes ela não aparecia e o stepper seguia marcando "Produção",
// que já tinha terminado. "Fotos" saiu porque travam na aprovação da letra
// (ver o card de produção abaixo) — destacar um passo que não dá mais pra
// executar confunde em vez de guiar. Elas seguem editáveis depois da entrega,
// no passo "Suas fotos" de VersoesEntregues.
const AVISO_ESTILO_KEY = "fiz:aviso-estilo-visto"

const JOURNEY = [
  { key: "pago",    label: "Pagamento", icon: "💳" },
  { key: "letra",   label: "Letra",     icon: "✍️" },
  { key: "prod",    label: "Produção",  icon: "🎵" },
  { key: "versao",  label: "Versão",    icon: "🎚️" },
  { key: "entrega", label: "Entrega",   icon: "✅" },
]

// Versões liberadas e ainda sem escolha (sem slug). Mesma regra usada no card;
// vive aqui pra que o stepper e o conteúdo nunca discordem sobre o estado.
function escolhaPendenteDe(order: Order): boolean {
  return order.paymentStatus === "PAID"
    && order.musicStatus === "RELEASED"
    && !order.slug
    && (order.tracks?.length ?? 0) > 0
}

// Índice da etapa ATUAL (foco).
function currentStepIndex(order: Order): number {
  if (order.status === "DELIVERED") return 4                  // Entrega
  if (escolhaPendenteDe(order)) return 3                      // Versão (ação do cliente)
  if (!order.lyricsApproved) return 1                         // Letra (bloqueante)
  return 2                                                    // Em produção / espera
}

// Precisa da ação do cliente AGORA — vira card grande no topo, sem aba.
// Não pago (ainda não abandonado), letra pendente, escolha de versão
// pendente ou termo de entrega pendente. Tudo o mais (em produção,
// entregue) vira capinha no carrossel. Abandonado não aparece em lugar
// nenhum aqui — isso já é coberto pelo e-mail de recuperação.
function precisaAcao(order: Order): boolean {
  const paid = order.paymentStatus === "PAID"
  if (!paid) return order.status !== "ABANDONED"
  const delivered = order.status === "DELIVERED"
  const approved  = !!order.lyricsApproved
  const termAccepted = !!order.sharing_term_accepted_at
  if (!delivered && !approved) return true
  if (escolhaPendenteDe(order)) return true
  if (delivered && order.slug && !termAccepted) return true
  return false
}

// Prioridade de exibição dos pedidos pagos: ação pendente no topo.
function paidPriority(order: Order): number {
  if (order.status === "DELIVERED") return 2          // entregue (mais embaixo)
  if (!order.lyricsApproved) return 0                  // precisa aprovar letra (topo)
  return 1                                             // em produção
}

function journeyStepState(order: Order, index: number): StepState {
  const delivered = order.status === "DELIVERED"
  const approved  = !!order.lyricsApproved
  const escolha   = escolhaPendenteDe(order)
  // done por marco
  const done = [
    true,                                       // 0 pagamento (o stepper só aparece em pedido pago)
    approved,                                   // 1 letra
    escolha || delivered,                       // 2 produção (as versões já saíram do Suno)
    delivered,                                  // 3 versão (escolhida — ou entrega legada de 1 faixa)
    delivered,                                  // 4 entrega
  ]
  if (done[index]) return "done"
  if (index === currentStepIndex(order)) return "current"
  return "todo"
}

function MinhaMusicaContent() {
  const router       = useRouter()
  const searchParams = useSearchParams()
  const orderId      = searchParams.get("orderId")

  const [user, setUser]     = useState<User | null>(null)
  // Dentro do app da Play Store não vendemos (ver lib/canal.ts).
  const noApp = useBloquearCompraNoApp() === true
  const [orders, setOrders] = useState<Order[]>([])
  const [loading, setLoading] = useState(true)

  const [qrUrl, setQrUrl] = useState<string | null>(null)
  // Aviso "Ajustamos o estilo" aparece UMA vez por pedido (Audrei,
  // 2026-12-02: ficava em cima da música para sempre, toda vez que a pessoa
  // voltava pra ouvir). A lista dos já vistos é lida UMA vez, na abertura:
  // quem vê o aviso agora continua vendo até sair da tela, e na próxima
  // visita ele não volta. `null` = ainda não lido — não desenha, pra não
  // piscar pra quem já viu. Fica no aparelho (localStorage): em outro
  // aparelho ele aparece mais uma vez, e é só isso.
  const [avisoEstiloVisto, setAvisoEstiloVisto] = useState<Record<string, true> | null>(null)
  useEffect(() => {
    let vistos: Record<string, true> = {}
    try { vistos = JSON.parse(localStorage.getItem(AVISO_ESTILO_KEY) ?? "{}") ?? {} } catch {}
    // localStorage só existe no navegador: ler no render daria hidratação
    // diferente do servidor. Um render a mais, uma vez, na abertura.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setAvisoEstiloVisto(vistos)
  }, [])
  useEffect(() => {
    const novos = orders.filter((o) => o.estilo_termo_removido && o.paymentStatus === "PAID").map((o) => o.id)
    if (!novos.length) return
    try {
      const vistos = JSON.parse(localStorage.getItem(AVISO_ESTILO_KEY) ?? "{}") ?? {}
      let mudou = false
      for (const id of novos) if (!vistos[id]) { vistos[id] = true; mudou = true }
      if (mudou) localStorage.setItem(AVISO_ESTILO_KEY, JSON.stringify(vistos))
    } catch {}
  }, [orders])
  const [openDetails, setOpenDetails] = useState<Record<string, boolean>>({})
  const [termChecked, setTermChecked] = useState<Record<string, boolean>>({})
  const [acceptingTerm, setAcceptingTerm] = useState<string | null>(null)
  const [gaveUpProd, setGaveUpProd] = useState(false)
  // Modo resultado da aba Músicas, informado por AbaMusicas (busca/filtro
  // vivem no CatalogoContext, não aqui).
  const [modoResultado, setModoResultado] = useState(false)
  // Pedido entregue (sem ação pendente) vira linha compacta por padrão —
  // senão a tela cresce sem fim conforme o cliente acumula pedidos.
  // Modal de detalhes — substitui o antigo colapsar/expandir inline: pedido
  // sem ação pendente vira capinha no carrossel, detalhes abrem aqui.
  const [openDetailOrderId, setOpenDetailOrderId] = useState<string | null>(null)
  // Prateleiras abertas por toque do cliente. `null` = ele não mexeu, e aí
  // vale a regra automática (ver `prateleiraFechada`).
  const [prateleiraAberta, setPrateleiraAberta] = useState<boolean | null>(null)

  // Autorização de publicação marcada no MESMO portão da entrega.
  //
  // Estado separado do `termChecked` porque continuam sendo DOIS aceites: o
  // termo de entrega é obrigatório (sem ele o cliente não ouve o que pagou) e
  // a publicação é opcional — dá pra desmarcar e receber a música do mesmo
  // jeito, e o botão nunca exige a segunda caixa.
  //
  // O que mudou em 2026-10-27 (decisão do Audrei, depois de clientes
  // reclamarem de "muito aceite"): marcar o termo obrigatório passa a marcar
  // a publicação junto. Os documentos 02, 03, 07 e 09 foram reescritos no
  // mesmo commit, porque os quatro afirmavam o contrário — documento que
  // descreve um comportamento que o sistema não tem é pior que documento
  // nenhum.
  //
  // `pubTouched` existe pra que o automático NUNCA passe por cima de uma
  // escolha explícita: se o cliente desmarcar a publicação e depois mexer no
  // termo de entrega, a caixa continua desmarcada. Sem isso a tela
  // responderia "não" com "sim", que é o único jeito de essa automação virar
  // de fato um consentimento falso.
  const [pubChecked, setPubChecked] = useState<Record<string, boolean>>({})
  const [pubTouched, setPubTouched] = useState<Record<string, boolean>>({})

  // Pedidos cuja música foi liberada NESTA sessão.
  //
  // Sem isto, aceitar o termo fazia o cartão sumir: `precisaAcao` deixa de ser
  // verdadeiro no mesmo instante, o pedido cai na prateleira e vira uma
  // capinha de 176px. A pessoa clicava em "Aceitar e liberar minha música" e
  // era devolvida pra lista de entregues, sem a música na frente — justo no
  // momento mais importante da jornada inteira.
  //
  // É o mesmo problema que já foi resolvido uma vez em "em produção" (ver o
  // comentário de `emProducaoOrders`): no instante em que o cliente faz a
  // parte dele, a tela encolhia. A regra ali virou "manter o cliente na visão
  // de gestão"; aqui vale igual.
  //
  // Vive só em memória, de propósito: na próxima visita o pedido já é um
  // entregue como os outros e a prateleira é o lugar certo dele.
  const [recemLiberados, setRecemLiberados] = useState<string[]>([])

  // Depois de uma ação que muda DRASTICAMENTE o tamanho do card (aprovar a
  // letra, escolher a versão, aceitar o termo), só recarregar não basta: a
  // rolagem fica onde estava, mas o conteúdo daquele ponto sumiu.
  //
  // Aprovar a letra é o caso extremo — o fluxo inteiro (letra, fotos, botão)
  // colapsa num cartão curto de "em produção". O Audrei aprovou e foi parar
  // no rodapé da página, em "Indique amigos", sem ver que tinha dado certo.
  //
  // Por isso a seção de pedidos volta pro campo de visão. `block: "start"`
  // e não `scrollTo(0,0)`: o alvo é o topo da LISTA, não o topo absoluto —
  // assim o cabeçalho "Meus pedidos" aparece junto e dá contexto.
  const pedidosRef = useRef<HTMLDivElement>(null)

  // `alvo` opcional: por padrão volta pro topo da seção de pedidos, mas a
  // liberação da música manda o foco pro CARTÃO daquela música (ver
  // `acceptDeliveryTerm`).
  async function recarregarEMostrarPedidos(alvo?: () => HTMLElement | null) {
    await loadOrders()

    // Rolagem INSTANTÂNEA, não suave — e repetida.
    //
    // A versão suave falhava justamente nestes momentos. Ela anima por
    // centenas de milissegundos, e é exatamente nesse intervalo que o
    // cartão colapsa (o fluxo da letra vira "em produção", ou o portão do
    // termo vira capinha). A página encurta no meio da animação, o
    // navegador corta o scroll no ponto em que estava, e a pessoa para num
    // lugar qualquer — foi o que o Audrei viu duas vezes.
    //
    // Instantânea não tem janela pra ser interrompida. E como a altura
    // ainda muda depois (players montando, imagens carregando), a posição
    // é reafirmada mais duas vezes: só corrige se tiver saído do lugar, e
    // para de insistir se a pessoa rolou por conta própria.
    const irParaOTopo = () => {
      const el = alvo ? alvo() : pedidosRef.current
      if (!el) return
      const y = el.getBoundingClientRect().top
      // Já está no lugar (a margem do cabeçalho fixo é 5rem = 80px).
      if (Math.abs(y - 80) < 24) return
      el.scrollIntoView({ behavior: "auto", block: "start" })
    }

    requestAnimationFrame(() => requestAnimationFrame(irParaOTopo))
    const t1 = setTimeout(irParaOTopo, 150)
    const t2 = setTimeout(irParaOTopo, 500)
    // Se a pessoa rolar de propósito, para de insistir.
    const desiste = () => { clearTimeout(t1); clearTimeout(t2) }
    window.addEventListener("wheel", desiste, { once: true, passive: true })
    window.addEventListener("touchmove", desiste, { once: true, passive: true })
  }

  async function acceptDeliveryTerm(orderId: string) {
    setAcceptingTerm(orderId)
    const { data: { session } } = await supabase.auth.getSession()
    const auth = { Authorization: `Bearer ${session?.access_token ?? ""}` }

    const res = await fetch(`/api/orders/${orderId}/aceitar-entrega`, { method: "POST", headers: auth })

    // Publicação só é enviada se a pessoa marcou. Vai DEPOIS e em separado:
    // se esta falhar, a música é liberada do mesmo jeito — a entrega não pode
    // ficar refém de um opt-in opcional.
    if (res.ok && pubChecked[orderId]) {
      await fetch(`/api/orders/${orderId}/publicacao`, {
        method: "POST",
        headers: { ...auth, "Content-Type": "application/json" },
        body: JSON.stringify({ consent: true }),
      }).catch(() => {})
    }

    setAcceptingTerm(null)
    if (!res.ok) return
    setRecemLiberados((p) => (p.includes(orderId) ? p : [...p, orderId]))
    await recarregarEMostrarPedidos(() => document.getElementById(`pedido-${orderId}`))
  }

  const [linkPrompt, setLinkPrompt] = useState<{ code: string; maskedEmail: string } | null>(null)
  const [linking, setLinking]       = useState(false)
  const [claimOpen, setClaimOpen]   = useState(false)
  const [claimEmail, setClaimEmail] = useState("")
  const [claimMsg, setClaimMsg]     = useState<{ ok: boolean; text: string } | null>(null)
  const [claiming, setClaiming]     = useState(false)
  const claimed = searchParams.get("reivindicado")

  // "Minhas Músicas" e "Rede Fiz Música" guardam a lista de playlists cada
  // uma na sua própria memória (design já existente) — esse contador avisa
  // a raia de "Minhas Playlists" pra recarregar sempre que uma das duas
  // criar/alterar uma playlist, sem precisar compartilhar estado de verdade.
  const [playlistsVersion, setPlaylistsVersion] = useState(0)

  // Busca da aba Músicas. As contagens vêm das próprias prateleiras (a Rede
  // busca o catálogo por conta) — usar os setters direto como callback mantém
  // a referência estável e evita laço de render.
  // Apelido do próprio cliente — nas músicas dele o apelido aparece sempre,
  // sem depender do mostrar_apelido (aquele controla só o que OUTROS veem).
  const [meuApelido, setMeuApelido] = useState<string | null>(null)

  // Com que nome a música vai aparecer assinada na Rede, SE for publicada.
  //
  // Precisa ser dito ANTES do aceite. Quem autoriza a publicação e ainda não
  // escolheu apelido ganha um automático — o primeiro nome da conta — e ele
  // já nasce visível (ver /api/orders/[id]/publicacao). Hoje esse aceite vem
  // marcado junto com o Termo de Entrega: sem este aviso, a pessoa publicaria
  // o próprio nome num clique, sem nunca ter visto o nome.
  //
  // `null` quando não há o que assinar: cliente que já escolheu apelido e
  // DESLIGOU "mostrar meu apelido" segue anônimo, e prometer assinatura ali
  // seria mentira.
  const [assinaturaNaRede, setAssinaturaNaRede] = useState<string | null>(null)

  useEffect(() => {
    ;(async () => {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) return
      const d = await fetch("/api/perfil", { headers: { Authorization: `Bearer ${session.access_token}` } })
        .then((r) => r.json()).catch(() => ({}))
      setMeuApelido(d.apelido ?? null)
      const u = session.user
      setAssinaturaNaRede(
        d.apelido?.trim()
          ? (d.mostrarApelido ? d.apelido.trim() : null)
          : apelidoPadrao(u.user_metadata?.full_name as string | undefined, u.email),
      )
    })()
  }, [])


  // Aba no endereço (?aba=musicas): sem isso, atualizar a página ou usar o
  // botão Voltar jogava o cliente de volta em Pedidos sem explicação.
  const abaUrl = searchParams.get("aba")
  const abaDaUrl: Aba = abaUrl === "musicas" || abaUrl === "carreira" ? abaUrl : "pedidos"
  // No app Android, sem aba no endereço, a área abre no SpotFiz: quem acabou
  // de instalar não tem pedido, e Pedidos vazio não mostra nada do produto.
  // Exceção: pedido pago esperando o cliente (letra, versão, termo) abre em
  // Pedidos — aí isso é o mais importante do app (Audrei, 2026-10-15).
  // Pedido não pago não conta: o SpotFiz do app já tem o cartão "continuar".
  // Link com ?aba= (e-mail, QR) manda sempre. No site segue Pedidos.
  const abaExplicita = abaUrl === "pedidos" || abaUrl === "musicas" || abaUrl === "carreira"
  const abaDoAppDecidida = useRef(false)

  // A aba vive em estado local, não direto no endereço. Motivo: staleTimes
  // dynamic=0 (next.config) faz cada router.replace buscar o RSC no servidor,
  // e a tela só trocava DEPOIS da resposta — em conexão instável o clique
  // parecia não funcionar, e só "pegava" ao clicar noutra aba. Agora troca na
  // hora e o endereço acompanha atrás.
  const [aba, setAba] = useState<Aba>(abaDaUrl)
  // Endereço mudando por fora (Voltar/Avançar do navegador, link direto).
  useEffect(() => { setAba(abaDaUrl) }, [abaDaUrl])

  // Sair da Rede pela prateleira de Pedidos.
  //
  // Era um selo de 128px com confirmação por DOIS TOQUES ("Na Rede" →
  // "Tirar?"), porque num selo daquele tamanho um diálogo seria
  // desproporcional. O cartão passou a ter a largura e o botão de "Minhas
  // músicas publicadas" (pedido do Audrei: mesmo formato), então agora usa a
  // MESMA confirmação de lá — texto que diz o que acontece, em vez de um
  // rótulo que troca sozinho e some em 3s.
  const [saindoDaRede, setSaindoDaRede] = useState<string | null>(null)

  async function tirarDaRede(orderId: string, titulo: string) {
    if (!(await confirmar({
      titulo: `Tirar “${titulo}” da Rede?`,
      mensagem: "Ela some da Rede e o link público para de funcionar. Você pode publicar de novo quando quiser.",
      botao: "Tirar da Rede",
      perigo: true,
    }))) return
    setSaindoDaRede(orderId)
    const { data: { session } } = await supabase.auth.getSession()
    await fetch(`/api/orders/${orderId}/publicacao`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token ?? ""}` },
      body: JSON.stringify({ consent: false }),
    }).catch(() => {})
    setSaindoDaRede(null)
    // Recarrega em vez de mexer no estado local: o selo some porque o dado
    // mudou de verdade, não porque a tela fingiu que mudou.
    await loadOrders()
  }

  function irPara(a: Aba) {
    // "Home" é a landing, não uma seção daqui — sai da área do cliente.
    if (a === "home") { router.push("/"); return }
    setAba(a)
    const qs = new URLSearchParams(Array.from(searchParams.entries()))
    // O endereço diz SEMPRE em que aba a pessoa está, inclusive em Pedidos.
    //
    // Antes, Pedidos apagava o `?aba=` pra deixar a URL limpa — e isso
    // colidia com a regra do app, que lê "endereço sem aba" como "acabou de
    // abrir, manda pro SpotFiz". No app, estar em Pedidos ficava com a URL
    // idêntica a nunca ter escolhido nada, e aí o Voltar da tela da música
    // caía no SpotFiz em vez de voltar pra Pedidos (relatado pelo Audrei,
    // 2026-10-28). Endereço ambíguo é o bug; escrever a aba o desfaz.
    qs.set("aba", a)

    // history.replaceState, NÃO router.replace.
    //
    // A aba é estado do cliente — trocar de aba não precisa de nada do
    // servidor. Mas `router.replace` avisa o roteador do Next, e com
    // `staleTimes.dynamic: 0` (next.config) ele refaz o RSC a cada
    // navegação: medido, um clique em "Pedidos" disparava DUAS idas ao
    // servidor (`/minha-musica?_rsc=…`) e levava ~1s pra tela responder.
    //
    // O replaceState do próprio navegador mantém a URL compartilhável e o
    // botão Voltar iguais, sem round-trip. O `aba` já está no state, então
    // ninguém depende do searchParams se atualizar.
    window.history.replaceState(null, "", qs.toString() ? `/minha-musica?${qs}` : "/minha-musica")
    // Aba nova começa no topo, na hora (rolagem suave podia ser cancelada no
    // celular e deixar a aba nova no meio).
    window.scrollTo(0, 0)
  }

  async function loadOrders() {
    const { data: { session } } = await supabase.auth.getSession()
    const res = await fetch(`/api/orders`, {
      headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {},
      cache: "no-store",
    })
    const d = await res.json()
    const orders: Order[] = d.orders ?? []

    // Busca revisões pendentes
    const revisions = await Promise.all(
      orders.map((o) =>
        fetch(`/api/orders/${o.id}/contestar`, {
          headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {},
        }).then((r) => r.json()).catch(() => ({ revision: null }))
      )
    )
    const ordersWithRevisions = orders.map((o, i) => ({ ...o, revision: revisions[i]?.revision ?? null }))

    setOrders(ordersWithRevisions)
    if (!abaDoAppDecidida.current) {
      abaDoAppDecidida.current = true
      const esperandoCliente = ordersWithRevisions.some((o) => o.paymentStatus === "PAID" && precisaAcao(o))
      if (!abaExplicita && !esperandoCliente && estaNoAppPlay()) {
        setAba("musicas")
        // Registra a escolha no endereço também. Sem isto a URL continua sem
        // `aba` depois de a regra já ter decidido, e qualquer volta a esta
        // tela refaz a decisão do zero — que é metade do problema do botão
        // Voltar da tela da música.
        try {
          const qs = new URLSearchParams(window.location.search)
          qs.set("aba", "musicas")
          window.history.replaceState(null, "", `/minha-musica?${qs}`)
        } catch { /* sem history: a aba já trocou no estado, que é o que importa */ }
      }
    }
    setLoading(false)
  }

  async function submitClaim(e: React.FormEvent) {
    e.preventDefault()
    setClaiming(true)
    setClaimMsg(null)
    const { data: { session } } = await supabase.auth.getSession()
    const res = await fetch("/api/conta/claim", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token ?? ""}` },
      body: JSON.stringify({ purchaseEmail: claimEmail }),
    })
    const d = await res.json()
    setClaiming(false)
    if (res.ok) {
      setClaimMsg({ ok: true, text: `Enviamos um e-mail de confirmação para ${d.sentTo}. Clique no link de lá para vincular o pedido.` })
      setClaimEmail("")
    } else {
      setClaimMsg({ ok: false, text: d.error ?? "Erro ao reivindicar." })
    }
  }

  // Sem sessão NÃO redireciona mais pra /entrar: a tela tem uma versão pro
  // visitante (AreaPublica), e mandar quem chegou pela propaganda direto pra
  // um formulário de login era perder a visita antes de mostrar qualquer
  // música. Quem quiser entrar tem o botão lá dentro.
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setUser(data.session?.user ?? null)
      // Só o visitante sai do loading aqui. Pro logado quem desliga é o
      // loadOrders — antecipar faria a tela piscar "nenhum pedido" antes de
      // os pedidos chegarem.
      if (!data.session?.user) setLoading(false)
    })
    const { data: listener } = supabase.auth.onAuthStateChange((_e, session) => {
      setUser(session?.user ?? null)
    })
    return () => listener.subscription.unsubscribe()
  }, [router])

  useEffect(() => {
    if (!user) return
    loadOrders().catch(() => setLoading(false))
    // Pedido recém-comprado com e-mail diferente do login? Oferece vincular.
    if (orderId) {
      supabase.auth.getSession().then(async ({ data: { session } }) => {
        const r = await fetch(`/api/conta/link-order?orderId=${orderId}`, {
          headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {},
          cache: "no-store",
        }).then((res) => res.json()).catch(() => null)
        if (r?.status === "linkable") setLinkPrompt({ code: r.code, maskedEmail: r.maskedEmail })
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user])


  async function confirmLink() {
    setLinking(true)
    const { data: { session } } = await supabase.auth.getSession()
    const res = await fetch("/api/conta/link-order", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token ?? ""}` },
      body: JSON.stringify({ orderId }),
    })
    setLinking(false)
    setLinkPrompt(null)
    if (res.ok) await loadOrders()
  }

  // handleLogout removido junto com o bloco de identidade — quem desloga
  // agora é o Header, que tem a mesma lógica (signOut + volta pra "/").

  // Auto-refresh enquanto algum pedido está em produção: re-checa a cada 8s e a
  // tela troca sozinha (o stepper avança / abre "escolher versão") quando fica
  // pronta. Pausa com a aba oculta; desiste após ~3 min (rede de segurança).
  const anyInProduction = orders.some((o) => {
    const paid = o.paymentStatus === "PAID"
    const escolhaPendente = paid && o.musicStatus === "RELEASED" && !o.slug && (o.tracks?.length ?? 0) > 0
    return paid && !!o.lyricsApproved && o.status !== "DELIVERED" && !escolhaPendente
  })

  useEffect(() => {
    if (!anyInProduction || !user) return
    setGaveUpProd(false)
    const started = Date.now()
    const id = setInterval(() => {
      if (document.hidden) return
      if (Date.now() - started > 3 * 60 * 1000) { setGaveUpProd(true); clearInterval(id); return }
      loadOrders()
    }, 8000)
    return () => clearInterval(id)
    // eslint-disable-next-line
  }, [anyInProduction, user])

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center" style={{ background: "#07060d" }}>
        <div className="w-10 h-10 border-2 border-pink-500 border-t-transparent rounded-full animate-spin" />
      </div>
    )
  }

  // Sem conta: a mesma casa, com as portas pessoais vazias. Antes daqui saía
  // um spinner infinito — o visitante batia numa tela travada.
  // Render só depois do loading (já no navegador): ler o app aqui é seguro.
  if (!user) return <AreaPublica abaInicial={!abaExplicita && estaNoAppPlay() ? "musicas" : abaDaUrl} />

  const firstName = (user.user_metadata?.full_name as string)?.split(" ")[0] || user.email?.split("@")[0]

  // Sem abas: topo = só quem precisa de ação agora (empilhado, sem "escolher
  // um principal"); carrossel = todo o resto (em produção ou entregue).
  // Abandonado não vira card grande (perderia o "escolher um principal" pra
  // sempre), mas também não some da tela — entra discreto no carrossel.
  const heroOrders = orders
    .filter((o) => precisaAcao(o))
    .sort((a, b) => paidPriority(a) - paidPriority(b) || dbTime(b.createdAt) - dbTime(a.createdAt))

  // EM PRODUÇÃO: pago, letra aprovada, música ainda não entregue.
  //
  // Antes caía na prateleira e virava capinha (a regra era "quem não precisa
  // de ação vira capinha"). Só que assim, no instante em que o cliente aprova
  // a letra, a tela dele encolhe: some o stepper, some o aviso de que a
  // música está sendo feita, e sobra um quadradinho — justo na hora em que
  // ele está mais ansioso e sem nada pra fazer além de esperar.
  //
  // Pedido do Audrei: manter o cliente na visão de gestão enquanto aguarda.
  // Agora segue como cartão inteiro, com o stepper mostrando onde está.
  // Não entra em "Precisa de você" porque NÃO precisa dele — tem cabeçalho
  // próprio.
  //
  // Efeito colateral bom: esses pedidos apareciam como capinha "🎵 Em
  // produção" debaixo do cabeçalho "ENTREGUES", que era simplesmente falso.
  const emProducaoOrders = orders
    .filter((o) => o.paymentStatus === "PAID" && !precisaAcao(o) && o.status !== "DELIVERED")
    .sort((a, b) => dbTime(b.createdAt) - dbTime(a.createdAt))

  // Liberado agora segue como cartão inteiro (ver `recemLiberados`), então
  // sai da prateleira — senão apareceria nos dois lugares.
  const liberadosAgora = orders
    .filter((o) => recemLiberados.includes(o.id) && !precisaAcao(o) && o.status === "DELIVERED")

  // ENTREGUES COMEÇA FECHADO quando há pedido esperando por ele.
  //
  // Pedido do Audrei: com um "Continuar →" na tela, duas capinhas de músicas
  // prontas logo abaixo competem por atenção com a única coisa que ele
  // precisa fazer.
  //
  // FECHADO, não escondido, e essa diferença importa: quem tem um pedido em
  // andamento e abre Pedidos pra pegar o link de uma música antiga ainda
  // precisa alcançá-la. Sumir seria repetir o defeito que já apareceu três
  // vezes aqui — a funcionalidade certa atrás de uma condição de tela. A
  // contagem no cabeçalho é o que impede a sensação de "sumiu".
  //
  // A regra é por ESTADO, não pelo caminho de chegada: amarrar a "veio de
  // uma aprovação" faria a mesma tela parecer diferente dependendo de como
  // se chegou nela.
  const shelfOrders = orders
    .filter((o) => !recemLiberados.includes(o.id))
    .filter((o) => (o.paymentStatus === "PAID" && !precisaAcao(o) && o.status === "DELIVERED") || (o.paymentStatus !== "PAID" && o.status === "ABANDONED"))
    .sort((a, b) => paidPriority(a) - paidPriority(b) || dbTime(b.createdAt) - dbTime(a.createdAt))

  // Toque do cliente vence a regra automática.
  const temAlgoPedindoAcao = heroOrders.length > 0
  const prateleiraFechada = prateleiraAberta === null ? temAlgoPedindoAcao : !prateleiraAberta

  // "Minhas músicas" não é dado novo — é derivado dos mesmos pedidos entregues
  // que já alimentam o carrossel, só que reempacotado como prateleira.
  //
  // Soma os recém-liberados: eles saíram de `shelfOrders` pra não aparecer
  // duas vezes na tela de pedidos, mas continuam sendo músicas entregues do
  // cliente. Sem isto, a música recém-liberada sumiria de "Minhas músicas",
  // das playlists e da fila do player — justo a que ele acabou de destravar.
  const libraryTracks: LibraryTrack[] = [...shelfOrders, ...liberadosAgora]
    .filter((o) => o.status === "DELIVERED" && o.slug)
    .map((o) => {
      const principal = o.tracks?.find((t) => t.audioUrl === o.mp3Url) ?? o.tracks?.[0]
      return {
        id: o.id,
        // Nome que o cliente escolheu ao aprovar a letra. O title do Suno é o
        // último recurso: ele costuma ser o nome do homenageado ("Médicos",
        // "Lucas"), que não é o nome da música.
        title: o.musicName?.trim() || principal?.title || o.subcategory,
        occasion: o.subcategory,
        musicalStyle: o.musicalStyle ?? null,
        slug: o.slug as string,
        imageUrl: principal?.imageUrl ?? null,
        // Cai pro mp3Url quando não há sunoTracks: entrega antiga (manual,
        // antes da IA) guarda o áudio só ali. Sem isso o card aparecia na
        // prateleira com o botão morto, mesmo tendo a música.
        audioUrl: principal?.audioUrl ?? o.mp3Url ?? null,
        lyrics: o.lyrics ?? null,
        lyricsLrc: o.lyricsLrc ?? null,
        publico: !!o.publication_consent && !o.rede_oculta,
      }
    })

  // Conteúdo completo de um pedido — usado tanto no card grande (hero, quando
  // precisa de ação) quanto dentro do modal (aberto a partir do carrossel).
  // Nunca duplicado: as duas chamadas vêm daqui.
  function renderOrderDetail(order: Order) {
    const paid       = order.paymentStatus === "PAID"
    const delivered  = order.status === "DELIVERED"
    const approved   = !!order.lyricsApproved
    // Escolha pendente: versões liberadas e o cliente ainda não escolheu (sem slug).
    const escolhaPendente = paid && order.musicStatus === "RELEASED" && !order.slug && (order.tracks?.length ?? 0) > 0
    const inProdPhase = paid && approved && !delivered && !escolhaPendente
    const hasRevision      = !!order.revision
    const revisionPending  = order.revision?.status === "PENDING"
    const termAccepted     = !!order.sharing_term_accepted_at
    const musicaPronta     = delivered && !!order.slug && termAccepted && (order.tracks?.length ?? 0) > 1

    return (
      <>
        <div className="flex items-start justify-between gap-3 mb-4">
          <div>
            <div className="flex items-center gap-2 mb-1 flex-wrap">
              <p className="font-bold text-lg">{order.subcategory}</p>
              {order.is_revision && (
                <span className="text-[13px] px-2 py-0.5 rounded-full border border-fuchsia-500/40 bg-fuchsia-500/15 text-fuchsia-300 font-semibold">REVISÃO</span>
              )}
              {order.products?.name && (
                <span className="text-[13px] px-2 py-0.5 rounded-full border border-pink-500/40 bg-pink-500/15 text-pink-200 font-semibold">
                  {order.products.name}
                </span>
              )}
            </div>
            <p className="text-sm text-gray-400">#{order.id.slice(0, 8).toUpperCase()}</p>
          </div>
          {order.payments?.amount != null && (
            <p className="text-pink-400 font-bold whitespace-nowrap text-sm">
              R$ {Number(order.payments.amount).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}
            </p>
          )}
        </div>

        {/* JORNADA — stepper de 5 passos (ações do cliente + espera). Continua
            visível mesmo entregue (tudo verde) — abaixo dela, VersoesEntregues
            mostra a navegação "o que fazer agora", que é outra coisa. */}
        {paid && (
          <div className="flex items-start mb-5">
            {JOURNEY.map((s, i) => {
              const st = journeyStepState(order, i)
              return (
                <div key={s.key} className="flex items-center flex-1 last:flex-none">
                  <div className="flex flex-col items-center w-12">
                    <span className={`w-7 h-7 rounded-full flex items-center justify-center text-[11px] transition-all ${
                      st === "done"    ? "bg-green-400 text-black font-bold" :
                      st === "current" ? "bg-fuchsia-500 ring-4 ring-fuchsia-500/25 animate-pulse" :
                                         "bg-white/10 text-white/30"
                    }`}>
                      {st === "done" ? "✓" : <span className="text-sm">{s.icon}</span>}
                    </span>
                    <span className={`text-[13px] mt-1.5 text-center leading-tight ${
                      st === "done"    ? "text-green-400" :
                      st === "current" ? "text-fuchsia-300 font-semibold" :
                                         "text-gray-600"
                    }`}>{s.label}</span>
                  </div>
                  {i < JOURNEY.length - 1 && (
                    <span className={`h-0.5 flex-1 mx-1 mb-4 ${
                      journeyStepState(order, i) === "done" ? "bg-green-400/50" : "bg-white/10"
                    }`} />
                  )}
                </div>
              )
            })}
          </div>
        )}

        {!paid && (
          <p className="text-yellow-400 text-sm mb-4">⏳ Aguardando confirmação do pagamento</p>
        )}

        {/* FLUXO GUIADO: Letra → Fotos → Aprovar & gerar */}
        {paid && !delivered && !approved && (
          <PreparoFlow
            orderId={order.id}
            photoToken={order.photo_token}
            isRevision={order.is_revision}
            temFotos={(order.features ?? TUDO).fotos > 0}
            estiloMusical={order.musicalStyle}
            onApproved={recarregarEMostrarPedidos}
          />
        )}

        {/* ESCOLHER VERSÃO — versões liberadas, cliente ainda não escolheu */}
        {escolhaPendente && (
          <EscolherVersao orderId={order.id} tracks={order.tracks!} temQrCode={(order.features ?? TUDO).qrcode} onChosen={recarregarEMostrarPedidos} />
        )}

        {/* AJUSTE AUTOMÁTICO NO PEDIDO: o estúdio de IA não grava citando nome
            de artista, então o sistema tirou o termo e gerou sem ele. Isso
            acontecia em silêncio — a pessoa pedia "estilo Racionais", recebia
            uma música sem a referência e nunca ficava sabendo. Mudança feita
            por nós no pedido de alguém precisa ser contada, com o que mudou e
            por quê. Conta UMA vez (ver `avisoEstiloVisto`): na produção ou na
            entrega, o que vier primeiro — depois sai de cima da música. */}
        {paid && order.estilo_termo_removido && avisoEstiloVisto && !avisoEstiloVisto[order.id] && (
          <div className="rounded-xl border border-sky-500/25 bg-sky-500/[0.07] px-4 py-3 mb-3">
            <div className="flex items-start justify-between gap-3">
              <p className="text-sky-200 text-sm font-semibold">ℹ️ Ajustamos o estilo da sua música</p>
              <button
                onClick={() => setAvisoEstiloVisto((v) => ({ ...(v ?? {}), [order.id]: true }))}
                className="text-[13px] font-semibold text-sky-200/80 hover:text-sky-100 underline underline-offset-2 shrink-0"
              >
                Entendi
              </button>
            </div>
            <p className="text-white/65 text-sm mt-1 leading-relaxed">
              Tiramos a referência a <span className="text-sky-200">“{order.estilo_termo_removido}”</span>,
              porque o estúdio de IA não grava citando nome de artista. O gênero, a
              emoção e a sua letra foram mantidos — só a menção ao artista saiu.
            </p>
          </div>
        )}

        {/* EM PRODUÇÃO (sem ação): card pulsante. Fotos já foram travadas na aprovação. */}
        {inProdPhase && (
          <div className="flex items-center gap-3 rounded-xl px-4 py-3 mb-3 bg-fuchsia-500/10 border border-fuchsia-500/20">
            <span className="relative flex h-3 w-3 shrink-0">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-fuchsia-400 opacity-75" />
              <span className="relative inline-flex rounded-full h-3 w-3 bg-fuchsia-500" />
            </span>
            <div>
              <p className="text-fuchsia-300 font-semibold text-sm">Sua música está sendo criada</p>
              <p className="text-fuchsia-400/70 text-sm leading-relaxed">
                Pode fechar a página — avisamos por e-mail assim que ficar pronta.
                <strong className="text-fuchsia-200"> Você não precisa fazer nada.</strong>
              </p>
              <div className="mt-2 flex items-center gap-3 flex-wrap">
                <span className="text-fuchsia-300/70 text-[13px]">
                  {gaveUpProd
                    ? "Está demorando um pouco mais que o normal — avisamos por e-mail. 💜"
                    : "⏳ Esta tela atualiza sozinha quando ficar pronta."}
                </span>
                <button
                  onClick={() => { setGaveUpProd(false); loadOrders() }}
                  className="text-[13px] underline text-fuchsia-300 hover:text-fuchsia-200"
                >
                  Atualizar agora
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Badge de revisão */}
        {hasRevision && revisionPending && (
          <div className="flex items-center gap-2 rounded-xl px-4 py-3 mb-3 border border-orange-500/25 bg-orange-500/8">
            <span className="text-orange-400 text-lg">✏️</span>
            <div>
              <p className="text-orange-300 font-semibold text-sm">Revisão em análise</p>
              <p className="text-orange-400/60 text-sm">Nossa equipe vai entrar em contato em breve.</p>
            </div>
          </div>
        )}
        {hasRevision && !revisionPending && (
          <div className="flex items-center gap-2 rounded-xl px-4 py-3 mb-3 border border-fuchsia-500/25 bg-fuchsia-500/8">
            <span className="text-fuchsia-400 text-lg">✅</span>
            <div>
              <p className="text-fuchsia-300 font-semibold text-sm">Revisão aceita</p>
              <p className="text-fuchsia-400/60 text-sm">Sua nova versão está sendo produzida — veja o pedido de revisão na lista.</p>
            </div>
          </div>
        )}

        {/* Portão do Termo de Entrega Digital — antes de liberar o acesso */}
        {delivered && order.slug && !termAccepted && (
          <div className="rounded-xl border border-pink-500/25 bg-pink-500/[0.06] p-4 mb-2">
            <p className="text-sm font-semibold text-white mb-1">🔒 Sua música está pronta!</p>
            <p className="text-sm text-white/50 mb-3">
              Antes de ouvir, baixar e compartilhar, confirme o termo abaixo.
            </p>
            <label className="flex items-start gap-2 cursor-pointer mb-3">
              <input
                type="checkbox"
                checked={!!termChecked[order.id]}
                onChange={(e) => {
                  const marcado = e.target.checked
                  setTermChecked((p) => ({ ...p, [order.id]: marcado }))
                  // Marca a publicação junto — só ao MARCAR, e só enquanto o
                  // cliente não tiver mexido nela por conta própria.
                  if (marcado && !pubTouched[order.id]) setPubChecked((p) => ({ ...p, [order.id]: true }))
                }}
                className="w-4 h-4 mt-0.5 accent-pink-500 shrink-0"
              />
              <span className="text-sm text-white/60 leading-relaxed">
                Li e aceito o{" "}
                <a href="/legal/entrega-digital" className="text-pink-400 underline">Termo de Entrega Digital</a>
                {" "}e entendo que o <strong className="text-white/80">compartilhamento da música é de minha responsabilidade</strong>.
              </span>
            </label>
            {/* Segundo aceite, OPCIONAL — no mesmo momento, em caixa própria.
                Antes só aparecia depois, escondido no fim do card da música
                entregue, e quase ninguém chegava lá: 52 dos pedidos estavam
                publicados sem registro de aceite nenhum, herdados do default
                antigo da coluna. Aqui o cliente resolve tudo de uma vez e
                fica prova de que ele escolheu. */}
            <label className="flex items-start gap-2 cursor-pointer mb-3 rounded-lg border border-fuchsia-500/20 bg-fuchsia-500/[0.06] p-2.5">
              <input
                type="checkbox"
                checked={!!pubChecked[order.id]}
                onChange={(e) => {
                  setPubTouched((p) => ({ ...p, [order.id]: true }))
                  setPubChecked((p) => ({ ...p, [order.id]: e.target.checked }))
                }}
                className="w-4 h-4 mt-0.5 accent-fuchsia-500 shrink-0"
              />
              {/* Texto encurtado (Audrei, 2026-10-27: "as pessoas reclamaram
                  que tinha muito aceite"). Eram ~60 palavras num aceite que é
                  opcional — o volume de texto é parte do que faz a tela
                  parecer um cartório.

                  O que NÃO podia encurtar: a fórmula "autorizo a Fiz Música a
                  divulgar a música e a letra" é a do termo 07, e o aviso de
                  que a obra pode conter nomes e a história real é o que torna
                  o consentimento informado — é dado de terceiro.

                  "Revogar" saiu: é palavra de contrato e não diz o que fazer.
                  No lugar, os DOIS lugares reais onde se desfaz isso, ambos
                  com botão "Tirar da Rede". */}
              <span className="text-sm text-white/60 leading-relaxed">
                <strong className="text-fuchsia-200">Opcional:</strong> autorizo a Fiz Música a divulgar{" "}
                <strong className="text-white/80">minha música e a letra</strong> no SpotFiz — pode conter nomes e a
                história real. <strong className="text-white/80">Suas fotos não aparecem</strong>, só a capa.
                Dá pra <strong className="text-white/80">despublicar quando quiser</strong>, no seu pedido ou em
                SpotFiz › Minhas músicas publicadas.{" "}
                <a href="/legal/autorizacao-de-publicacao" className="text-fuchsia-300 underline">Ler o termo</a>.
                {/* A assinatura sai AQUI, antes do aceite — e não num segundo
                    passo. O pedido do Audrei é que uma autorização só deixe
                    tudo pronto; informar não custa um clique a mais, custa uma
                    linha. Some quando não há o que assinar (quem desligou
                    "mostrar meu apelido" publica anônimo). O nome é editável
                    em Carreira › Meu apelido. */}
                {assinaturaNaRede && (
                  <span className="block mt-1.5 text-white/50">
                    Vai aparecer assinada como <strong className="text-white/80">{assinaturaNaRede}</strong> — dá pra
                    trocar em Carreira › Meu apelido.
                  </span>
                )}
              </span>
            </label>
            <button
              onClick={() => acceptDeliveryTerm(order.id)}
              disabled={!termChecked[order.id] || acceptingTerm === order.id}
              className="w-full py-3 rounded-xl text-sm font-bold transition-all hover:brightness-110 disabled:opacity-40 disabled:cursor-not-allowed"
              style={{ background: "linear-gradient(135deg, #f0196b, #d946ef)" }}
            >
              {acceptingTerm === order.id ? "Liberando…" : "Aceitar e liberar minha música →"}
            </button>
          </div>
        )}

        {/* Música pronta com as 2 versões do Suno — ambas disponíveis */}
        {musicaPronta && (
          <VersoesEntregues
            orderId={order.id}
            tracks={order.tracks!}
            principalUrl={order.mp3Url ?? null}
            slug={order.slug ?? null}
            photoToken={order.photo_token}
            photoCount={order.photoCount}
            ofertaFotos={order.ofertaFotos ?? null}
            ofertaPacote={order.ofertaPacote ?? null}
            features={order.features ?? TUDO}
            canRevise={!hasRevision && !order.is_revision}
            linkAtivo={order.linkAtivo !== false}
            linkPrazoDias={order.linkPrazoDias ?? null}
            onQr={() => setQrUrl(`https://fizmusica.com.br/m/${order.slug}`)}
            onNaoGostei={() => router.push(`/contestar/${order.id}`)}
            onChanged={loadOrders}
          />
        )}

        {/* Ações — entrega legada (1 música, sem versões do Suno) */}
        <div className="flex flex-wrap gap-2">
          {delivered && order.slug && termAccepted && (order.tracks?.length ?? 0) <= 1 && (
            <>
              {/* Link vencido pelo expurgo: ouvir no player e QR saem do ar
                  (levariam a uma página bloqueada). Baixar continua. */}
              {order.linkAtivo !== false && (
                <a
                  href={`/m/${order.slug}`}
                  className="flex-1 min-w-[140px] text-center py-3 rounded-xl text-sm font-bold transition-all hover:brightness-110"
                  style={{ background: "linear-gradient(135deg, #f0196b, #d946ef)", boxShadow: "0 6px 24px rgba(240,25,107,0.35)" }}
                >
                  ▶ Ouvir minha música
                </a>
              )}
              {order.mp3Url && (order.features ?? TUDO).download && (
                <a
                  href={`/api/orders/${order.id}/musica/download`}
                  download
                  className="flex-1 min-w-[140px] text-center py-3 rounded-xl text-sm font-semibold border border-white/15 text-white/80 hover:bg-white/5 transition-colors"
                >
                  ⬇ Baixar MP3
                </a>
              )}
              {!hasRevision && (order.features ?? TUDO).qrcode && order.linkAtivo !== false && (
                <button
                  onClick={() => setQrUrl(`https://fizmusica.com.br/m/${order.slug}`)}
                  className="flex-1 min-w-[140px] text-center py-3 rounded-xl text-sm font-semibold border border-[#B8963E]/40 text-[#B8963E] hover:bg-[#B8963E]/10 transition-colors"
                >
                  📱 Imprimir QR e fazer a surpresa
                </button>
              )}
              {order.linkAtivo === false && (
                <p className="w-full text-[13px] text-white/40 leading-relaxed">
                  🔒 Terminou o prazo{order.linkPrazoDias ? ` de ${order.linkPrazoDias} dias` : ""} de
                  link público do seu plano — {(() => {
                    const f = order.features ?? TUDO
                    const itens = [f.qrcode ? "o QR Code" : null, "o compartilhamento", f.fotos > 0 ? "as fotos" : null].filter(Boolean) as string[]
                    const lista = itens.length === 1 ? itens[0] : `${itens.slice(0, -1).join(", ")} e ${itens[itens.length - 1]}`
                    return `${lista} ${itens.length === 1 ? "saiu" : "saíram"} do ar.`
                  })()}
                  A música continua sua: dá pra baixar o MP3 aqui.
                </p>
              )}
            </>
          )}
          {delivered && termAccepted && !hasRevision && !order.is_revision && (order.features ?? TUDO).revisao && (order.tracks?.length ?? 0) <= 1 && (
            <button
              onClick={() => router.push(`/contestar/${order.id}`)}
              className="w-full mt-1 py-2.5 rounded-xl text-sm font-medium border border-white/10 text-white/40 hover:border-red-500/30 hover:text-red-400 transition-colors"
            >
              Não gostei dessa versão →
            </button>
          )}
        </div>

        {/* O CONVITE a publicar saiu daqui (Audrei, 2026-10-27).
            Era o bloco "Quer ajudar mais pessoas a se emocionarem?", que
            ficava FORA das abas e por isso reaparecia embaixo de Principal,
            Fotos, Surpresa e Player — quatro vezes o mesmo pedido, numa tela
            em que o cliente foi ouvir a música. E desde o aceite da entrega
            marcar a publicação junto, ele é redundante: quem chegou aqui já
            decidiu, de um jeito ou de outro.

            Quem não publicou e mudar de ideia depois encontra o convite em
            SpotFiz › Minhas músicas publicadas, que tem o texto completo do
            termo — publicar continua exigindo o aceite próprio, não um
            interruptor.

            O que FICA é a saída, numa linha: o termo 07 e o texto do aceite
            prometem que dá pra despublicar "no seu pedido", e o botão da
            capinha não existe no cartão inteiro — que é justamente como o
            pedido aparece logo depois de liberado, o momento em que alguém
            mais provavelmente se arrepende de ter exposto o nome de quem
            homenageou. */}
        {delivered && order.slug && termAccepted && !!order.publication_consent && !order.rede_oculta && (
          <div className="flex items-center justify-between gap-3 mt-3 pt-3 border-t border-white/5">
            <p className="text-[13px] font-semibold text-green-300">🌐 Na Rede</p>
            <button
              onClick={() => tirarDaRede(order.id, order.musicName?.trim() || order.subcategory)}
              disabled={saindoDaRede === order.id}
              className="text-[13px] text-white/50 hover:text-white underline underline-offset-2 disabled:opacity-40 transition-colors"
            >
              {saindoDaRede === order.id ? "Tirando…" : "Tirar da Rede"}
            </button>
          </div>
        )}

        {/* Convite a indicar, no pico emocional: a música acabou de ficar
            pronta e a pessoa está ouvindo. UMA LINHA, não o bloco inteiro —
            o bloco de indicação mora só na Carreira agora, e repetir ele
            aqui era o que fazia todo mundo aprender a pular.

            Fica FORA do bloco da entrega legada de propósito: entrega tem
            dois caminhos (VersoesEntregues do Suno e a legada de 1 música),
            e coisa que roda só num deles já quebrou aqui antes. A guarda é a
            mesma da autorização acima, então vale para os dois. */}
        {delivered && order.slug && termAccepted && (
          <button
            onClick={() => {
              irPara("carreira")
              // Instantâneo e reafirmado, pelo mesmo motivo documentado em
              // `recarregarEMostrarPedidos`: trocar de aba remonta a tela
              // inteira, a altura muda por centenas de ms (personagem,
              // painel, ajuda) e um scroll suave é cortado no meio do
              // caminho, largando a pessoa em lugar nenhum.
              const ir = () => document
                .getElementById("indicar-amigos")
                ?.scrollIntoView({ behavior: "auto", block: "start" })
              requestAnimationFrame(() => requestAnimationFrame(ir))
              setTimeout(ir, 200)
              setTimeout(ir, 600)
            }}
            className="w-full mt-3 flex items-center gap-2 rounded-xl border border-fuchsia-500/20 bg-fuchsia-500/[0.06] px-3 py-2.5 text-left hover:border-fuchsia-400/40 hover:bg-fuchsia-500/[0.10] transition-colors group"
          >
            <span className="text-base shrink-0" aria-hidden="true">💜</span>
            <span className="text-sm text-white/70 flex-1 min-w-0">
              Gostou? <strong className="text-white/90">Indique um amigo</strong> e ganhe discos.
            </span>
            <span className="text-white/30 group-hover:text-fuchsia-300 transition-colors shrink-0">›</span>
          </button>
        )}

        {/* Detalhes do pedido — resumo do que foi preenchido */}
        <div className="mt-4 pt-3 border-t border-white/5">
          {openDetails[order.id] && <DetalhesPedido order={order} />}
          <button
            onClick={() => setOpenDetails((p) => ({ ...p, [order.id]: !p[order.id] }))}
            className="w-full text-center text-white/40 hover:text-white/70 text-sm py-1.5 transition-colors"
          >
            {openDetails[order.id] ? "Ocultar detalhes ▲" : "Ver detalhes do pedido ▾"}
          </button>
        </div>
      </>
    )
  }

  // O mesmo bloco aparece em dois lugares: na Carreira (onde sempre esteve) e
  // na aba Pedidos vazia. Quem comprou com outro e-mail e cria conta nova cai
  // numa tela que diz "suas músicas ficam aqui" — sem esta saída ali, ele não
  // teria como descobrir que o pedido dele existe, só está em outro endereço.
  const blocoVincular = (
            <div className="mt-8 border-t border-white/10 pt-6">
              {!claimOpen ? (
                // Com explicação, não só o link: sozinho ("Fez um pedido com
                // outro e-mail?") ninguém entendia pra que servia — e parecia
                // coisa solta no meio da Carreira (Audrei, 2026-10-09).
                <div>
                  <h2 className="text-xl font-bold mb-1">Pedidos em outro e-mail</h2>
                  <p className="text-sm text-white/55 leading-relaxed mb-3">
                    Comprou com outro e-mail — do trabalho, de alguém da família ou um que você não usa mais?
                    Traga esses pedidos para esta conta. A gente manda uma confirmação para aquele e-mail e,
                    ao confirmar, as músicas aparecem aqui em Pedidos, na sua playlist e contam na sua Carreira.
                  </p>
                  <button onClick={() => setClaimOpen(true)}
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-pink-500/40 text-pink-300 hover:text-white hover:border-pink-400 text-sm font-semibold transition-colors">
                    Vincular outro e-mail →
                  </button>
                </div>
              ) : (
                <form onSubmit={submitClaim} className="bg-white/[0.03] border border-white/10 rounded-2xl p-5 space-y-3">
                  <p className="text-sm font-medium">Vincular pedidos feitos com outro e-mail</p>
                  <p className="text-sm text-gray-500">Enviaremos um e-mail de confirmação para o e-mail usado na compra. Ao confirmar, todos os pedidos daquele e-mail entram na sua conta.</p>
                  <input
                    type="email" value={claimEmail} onChange={(e) => setClaimEmail(e.target.value)}
                    placeholder="E-mail usado na compra"
                    className="w-full bg-black/50 border border-white/10 rounded-xl px-3 py-2.5 text-sm outline-none focus:border-pink-500"
                  />
                  {claimMsg && (
                    <p className={`text-sm px-3 py-2 rounded-lg ${claimMsg.ok ? "bg-green-500/10 text-green-300" : "bg-red-500/10 text-red-300"}`}>
                      {claimMsg.text}
                    </p>
                  )}
                  <div className="flex gap-2">
                    <button type="submit" disabled={claiming}
                      className="bg-pink-500 hover:bg-pink-600 disabled:opacity-50 px-5 py-2.5 rounded-xl text-sm font-semibold transition-colors">
                      {claiming ? "Enviando…" : "Enviar confirmação"}
                    </button>
                    <button type="button" onClick={() => { setClaimOpen(false); setClaimMsg(null) }}
                      className="px-4 py-2.5 rounded-xl text-sm text-gray-400 hover:text-white border border-white/10">
                      Cancelar
                    </button>
                  </div>
                </form>
              )}
            </div>
  )

  return (
    <PlayerProvider>
    <ToastProvider>
    <CatalogoProvider>
    <div className="relative min-h-screen text-white font-sans overflow-hidden" style={{ background: "#07060d" }}>
      {/* Fundo gradiente da marca */}
      <div className="pointer-events-none fixed inset-0 z-0">
        <div className="absolute inset-0" style={{ background: "radial-gradient(55% 45% at 12% 6%, rgba(240,25,107,0.26) 0%, transparent 60%)" }} />
        <div className="absolute inset-0" style={{ background: "radial-gradient(55% 50% at 90% 96%, rgba(168,85,247,0.24) 0%, transparent 62%)" }} />
      </div>

      {/* Popup: vincular pedido recém-comprado com e-mail diferente */}
      {qrUrl && <QRModal url={qrUrl} onClose={() => setQrUrl(null)} />}

      {linkPrompt && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-5">
          <div className="bg-[#15131d] border border-white/10 rounded-3xl p-7 max-w-sm w-full text-center">
            <div className="text-4xl mb-3">🔗</div>
            <h2 className="text-xl font-bold mb-2">Vincular seu pedido?</h2>
            <p className="text-gray-300 text-sm leading-relaxed mb-5">
              Você entrou com <strong>{user.email}</strong>, mas o pedido <strong className="text-pink-300">#{linkPrompt.code}</strong> foi feito com <strong>{linkPrompt.maskedEmail}</strong>.
              Quer vincular este pedido a esta conta e usar <strong>{user.email}</strong> daqui pra frente?
            </p>
            <div className="space-y-2">
              <button
                onClick={confirmLink}
                disabled={linking}
                className="w-full bg-pink-500 hover:bg-pink-600 disabled:opacity-50 py-3 rounded-2xl font-semibold transition-colors"
              >
                {linking ? "Vinculando…" : "Sim, vincular à minha conta"}
              </button>
              <button onClick={() => setLinkPrompt(null)} className="w-full text-gray-400 hover:text-white text-sm py-2">
                Agora não
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="relative z-10">
        <Header showButton={false} />

        {/* Mais largo no desktop: as raias agora quebram em linha em vez de
            rolar na horizontal, então largura extra vira mais capa visível. */}
        {/* pb extra no celular: a barra de abas fixa cobriria o fim da lista. */}
        <section className="max-w-3xl lg:max-w-5xl mx-auto px-5 pt-24 pb-40 sm:pb-16">
          {/* Sem bloco de identidade aqui.
              Ele mostrava "Olá, {nome} / e-mail / Sair" e ficava FORA do
              switch de abas, então repetia nas três (Pedidos, Músicas,
              Carreira) comendo ~120px antes do conteúdo em toda troca de aba.
              O "Sair" ainda duplicava com o do Header desde `2c5fa08`.
              Identidade e sessão vivem no topo agora (avatar + Sair no
              Header); o e-mail continua visível na aba Carreira, no painel
              de perfil, que é onde a pergunta "estou na conta certa?"
              realmente aparece. */}
          <TabsDesktop aba={aba} onAba={irPara} onCriar={() => router.push("/criar")} />

          {claimed === "ok" && (
            <div className="mb-4 bg-green-500/10 border border-green-500/20 text-green-300 rounded-2xl px-4 py-3 text-sm">
              ✅ Pedido vinculado à sua conta com sucesso!
            </div>
          )}
          {claimed === "erro" && (
            <div className="mb-4 bg-red-500/10 border border-red-500/20 text-red-300 rounded-2xl px-4 py-3 text-sm">
              ❌ Link de vinculação inválido ou expirado.
            </div>
          )}

          {/* ── ABA PEDIDOS ────────────────────────────────────────────── */}
          {aba === "pedidos" && <>
          {orders.length === 0 ? (
            /* Conta sem pedido é situação legítima desde que a área abriu pro
               visitante: quem cria conta pra guardar favoritos cai aqui. O
               texto antigo ("Nenhum pedido encontrado") foi escrito pra outra
               pessoa — o cliente cujo pedido não vinculou — e soava como
               defeito pra quem nunca comprou. Esse cliente continua atendido
               pelo "Fez um pedido com outro e-mail?" logo abaixo, que aparece
               em todas as abas. Como a tela não sabe distinguir os dois, o
               texto acolhe e a saída fica visível: assim nenhum dos dois erra. */
            <div className="text-center py-16 mb-6">
              <div className="text-5xl mb-4">🎁</div>
              <h2 className="text-2xl font-bold mb-2">Suas músicas ficam aqui</h2>
              <p className="text-gray-400 text-sm leading-relaxed max-w-xs mx-auto mb-6">
                Quando você encomendar uma música, é nesta tela que ela aparece — com a letra, as fotos e o link pra presentear.
              </p>
              <button
                onClick={() => router.push("/criar")}
                className="px-7 py-3 rounded-full font-semibold text-white transition-transform hover:scale-[1.03] active:scale-95"
                style={{ background: "linear-gradient(135deg, #f0196b, #d946ef)" }}
              >
                Criar minha música
              </button>

              {/* Saída pro cliente que comprou com outro e-mail: sem isso, a
                  mensagem acolhedora vira armadilha pra ele — diria que não
                  tem música nenhuma quando na verdade tem, noutro endereço. */}
              <div className="max-w-sm mx-auto mt-10 text-left">{blocoVincular}</div>
            </div>
          ) : (
            <div className="mb-9" ref={pedidosRef} style={{ scrollMarginTop: "5rem" }}>
              {/* `scrollMarginTop` por causa do cabeçalho fixo: sem ele o
                  título "Meus pedidos" para EMBAIXO da barra do topo. */}
              {/* Sem card/borda — título grande e em negrito separa a seção,
                  mesma lógica das telas de música. */}
              <div className="flex items-center gap-2.5 mb-1">
                <h2 className="text-xl font-bold flex-1 min-w-0 truncate">Meus pedidos</h2>
                <InfoTooltip text="Acompanhe o status de cada pedido e edite conforme a sua necessidade." />
              </div>
              <p className="text-sm text-white/50 mb-4">Gerencie suas músicas e edições</p>

              {heroOrders.length > 0 ? (
                <p className="text-[10.5px] uppercase tracking-wide font-bold text-fuchsia-300 mb-2.5 flex items-center gap-1.5">🔥 Precisa de você</p>
              ) : emProducaoOrders.length === 0 && shelfOrders.length > 0 ? (
                // Só quando NÃO há nada em produção: com uma música sendo
                // feita, "tudo em dia" competia com o cartão logo abaixo que
                // diz "estamos produzindo" — dois recados sobre o mesmo
                // estado, um deles dizendo que não há nada acontecendo.
                <div className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl bg-green-500/8 border border-green-500/20 mb-1">
                  <span className="text-lg">✅</span>
                  <p className="text-sm font-semibold text-green-300">Tudo em dia — nada pendente no momento.</p>
                </div>
              ) : null}

              {heroOrders.length > 0 && (
                <div className="space-y-4 mb-2">
                  {heroOrders.map((order) => {
                    if (order.paymentStatus !== "PAID") {
                      // Sem CTA de compra aqui (pedido do Audrei: "tirar esse
                      // botão de escolher produto durante a composição,
                      // totalmente errado"). Estes cartões ficam empilhados
                      // junto com o pedido PAGO que está em composição, e um
                      // botão rosa de comprar no meio disso parecia um passo
                      // da composição em vez de outro pedido, parado, esperando
                      // pagamento.
                      //
                      // O cartão CONTINUA na tela, e não some: pedido não pago
                      // e não abandonado não aparece em nenhum outro lugar
                      // (a prateleira "Pendentes" só recebe os abandonados),
                      // então apagá-lo esconderia um pedido de verdade. Agora
                      // ele abre os detalhes, onde o "Finalizar pagamento"
                      // segue disponível — a retomada continua a um toque,
                      // só deixa de gritar no meio da composição.
                      return (
                        <button
                          key={order.id}
                          type="button"
                          onClick={() => setOpenDetailOrderId(order.id)}
                          className="w-full text-left rounded-2xl border border-white/8 bg-white/[0.02] p-4 flex items-center justify-between gap-3 hover:border-white/20 transition-colors"
                        >
                          <div className="min-w-0">
                            <p className="font-medium text-sm text-white/85 truncate">{order.subcategory}</p>
                            <p className="text-[13px] text-white/40 truncate">
                              {order.products?.name ?? order.context} · #{order.id.slice(0, 8).toUpperCase()}
                            </p>
                          </div>
                          <span className="shrink-0 text-[13px] font-bold px-2.5 py-1 rounded-full bg-white/10 text-white/55">
                            💳 Pendente
                          </span>
                        </button>
                      )
                    }
                    return (
                      // Âncora pra rolagem: quando a música é liberada mas
                      // ainda falta escolher a versão principal, o pedido
                      // CONTINUA aqui em "Precisa de você" — e o foco depois
                      // do aceite tem que achar este cartão, não o de baixo.
                      <div key={order.id} id={`pedido-${order.id}`} style={{ scrollMarginTop: "5rem" }}
                           className="rounded-2xl border border-white/10 bg-white/[0.04] overflow-hidden">
                        <div className="p-6">{renderOrderDetail(order)}</div>
                      </div>
                    )
                  })}
                </div>
              )}

              {/* MÚSICA LIBERADA AGORA — fica onde estava, como cartão
                  inteiro, em vez de virar capinha na prateleira.
                  Cabeçalho próprio e comemorativo: é o fim da jornada, e o
                  cartão abaixo já traz o player, a escolha da versão e as
                  fotos — tudo o que o aceite acabou de destravar. */}
              {liberadosAgora.length > 0 && (
                <>
                  <p className="text-[10.5px] uppercase tracking-wide font-bold text-green-300 mb-2.5 mt-4 flex items-center gap-1.5">
                    🎉 Sua música está liberada
                  </p>
                  <div className="space-y-4 mb-2">
                    {liberadosAgora.map((order) => (
                      <div
                        key={order.id}
                        id={`pedido-${order.id}`}
                        style={{ scrollMarginTop: "5rem" }}
                        className="rounded-2xl border border-green-500/25 bg-green-500/[0.04] overflow-hidden"
                      >
                        <div className="p-6">{renderOrderDetail(order)}</div>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {/* EM PRODUÇÃO — cartão inteiro, não capinha (pedido do Audrei:
                  "manter o cliente sempre nessa tela de gestão"). Cabeçalho
                  próprio porque estes NÃO precisam de ação: o cliente já fez
                  a parte dele e está esperando. O conteúdo é o mesmo detalhe
                  de sempre, então o stepper mostra em que etapa a música
                  está. */}
              {emProducaoOrders.length > 0 && (
                <>
                  <p className="text-[10.5px] uppercase tracking-wide font-bold text-fuchsia-300/80 mb-2.5 mt-4 flex items-center gap-1.5">
                    🎵 Em produção
                  </p>
                  <div className="space-y-4 mb-2">
                    {emProducaoOrders.map((order) => (
                      <div key={order.id} className="rounded-2xl border border-white/10 bg-white/[0.04] overflow-hidden">
                        <div className="p-6">{renderOrderDetail(order)}</div>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {(() => {
                // Duas raias separadas — entregue/em produção em cima,
                // pendente (abandonado) embaixo. Antes vinham misturados
                // numa fileira só, difícil de escanear com o olho.
                const producedShelf = shelfOrders.filter((o) => o.paymentStatus === "PAID")
                const pendingShelf  = shelfOrders.filter((o) => o.paymentStatus !== "PAID")

                function tile(order: Order) {
                  const delivered = order.status === "DELIVERED"
                  const abandonado = order.paymentStatus !== "PAID"
                  const principal = order.tracks?.find((t) => t.audioUrl === order.mp3Url) ?? order.tracks?.[0]
                  // Selo SÓ quando a música ESTÁ na Rede.
                  //
                  // Mostrar também o "não publicada" encheria a prateleira de
                  // etiqueta cinza — publicar é opt-in e vem desligado, então
                  // a maioria cairia nesse estado. Uma fileira de negativas lê
                  // como aviso de erro e como cobrança. Estado positivo ganha
                  // selo; o padrão não ganha nada.
                  const naRede = !!order.publication_consent && !order.rede_oculta
                  const titulo = order.musicName?.trim() || order.subcategory
                  return (
                    // Mesmo formato de "Minhas músicas publicadas" (pedido do
                    // Audrei): cartão com moldura, capa quadrada, e o estado
                    // da Rede como LINHA DE TEXTO abaixo do título, não como
                    // etiqueta sobre a capa.
                    //
                    // A etiqueta antiga ficava no canto superior direito da
                    // capa, e a de entrega no esquerdo: numa capa de 128px as
                    // duas se encontravam no meio e "✓ Entregue" aparecia
                    // cortado em "✓ Entr". O cartão agora tem a largura do
                    // outro (w-44) e cada informação tem lugar próprio.
                    <div key={order.id} className={`relative shrink-0 w-44 rounded-2xl border border-white/10 bg-white/[0.03] p-2.5 flex flex-col group ${abandonado ? "opacity-60 hover:opacity-90" : ""}`}>
                    <button
                      onClick={() => setOpenDetailOrderId(order.id)}
                      className="w-full text-left"
                    >
                      <div
                        className="relative w-full aspect-square rounded-xl flex items-center justify-center text-2xl bg-cover bg-center"
                        style={{ background: principal?.imageUrl ? `url(${principal.imageUrl}) center/cover` : abandonado ? "linear-gradient(135deg,#3a3a3a,#1f1f1f)" : "linear-gradient(135deg,#3a1440,#7a1f5c)" }}
                      >
                        {!principal?.imageUrl && (abandonado ? "💳" : "🎁")}
                        <span className={`absolute top-1.5 left-1.5 text-[11px] font-bold px-2 py-0.5 rounded-full ${
                          abandonado ? "bg-white/15 text-white/70" : delivered ? "bg-green-500/90 text-green-950" : "bg-fuchsia-500/90 text-fuchsia-950"
                        }`}>
                          {abandonado ? "💳 Pendente" : delivered ? "✓ Entregue" : "🎵 Em produção"}
                        </span>
                      </div>
                      {/* TÍTULO da música primeiro (pedido do Audrei). Antes a
                          capinha mostrava a ocasião, e como várias músicas
                          nascem da mesma ocasião a prateleira virava três
                          "Já tenho a composiç…" seguidos — nada distinguia
                          uma da outra.
                          O título é o nome que o próprio cliente escolheu ao
                          aprovar a letra. Sem ele (entrega antiga, ou pedido
                          em que o nome não foi definido), cai pra ocasião,
                          que é o que havia antes.
                          Na 2ª linha entra a ocasião, não mais o plano: ela
                          diz mais sobre a música, e o plano continua visível
                          no cartão que abre ao tocar. */}
                      <p className="text-sm font-medium mt-2 truncate group-hover:text-fuchsia-300 transition-colors">
                        {titulo}
                      </p>
                      <p className="text-[13px] text-white/40 truncate">
                        {order.musicName?.trim() ? order.subcategory : order.products?.name}
                      </p>
                    </button>

                    {/* Linha de estado SÓ quando a música ESTÁ na Rede.
                        Mostrar também o "não publicada" encheria a prateleira
                        de etiqueta cinza — publicar é opt-in e vem desligado,
                        então a maioria cairia nesse estado. Uma fileira de
                        negativas lê como aviso de erro e como cobrança.
                        Estado positivo ganha selo; o padrão não ganha nada. */}
                    {naRede && (
                      <p className="text-[11px] uppercase tracking-wide font-bold mt-1 text-green-300">
                        🌐 Na Rede
                      </p>
                    )}

                    {/* Botão IRMÃO da capinha, não filho: botão dentro de
                        botão é HTML inválido e o clique de dentro dispararia
                        o de fora.

                        Só SAIR mora aqui. Publicar continua no cartão, com a
                        caixa e o link do termo — os documentos afirmam que o
                        consentimento é "livre, informado e inequívoco" e
                        coletado "em caixa própria e separada"; conceder num
                        toque de etiqueta contradiz isso. Revogar é o
                        contrário: o termo promete que o cliente tira "a
                        qualquer momento e por conta própria". Facilitar a
                        saída é obrigação; facilitar a entrada é risco.

                        `mt-auto` encosta o botão no rodapé do cartão: numa
                        fileira onde só parte das músicas está na Rede, os
                        cartões têm alturas diferentes e sem isso o botão
                        flutuaria em alturas distintas. */}
                    {naRede && (
                      <div className="mt-auto pt-3">
                        <button
                          onClick={() => tirarDaRede(order.id, titulo)}
                          disabled={saindoDaRede === order.id}
                          className="w-full py-2 rounded-xl text-[13px] font-semibold border border-white/15 text-white/70 hover:text-white hover:border-white/35 disabled:opacity-40 transition-colors"
                        >
                          {saindoDaRede === order.id ? "Tirando…" : "Tirar da Rede"}
                        </button>
                      </div>
                    )}
                    </div>
                  )
                }

                return (
                  <>
                    {producedShelf.length > 0 && (
                      <>
                        {/* Abrir/fechar as entregues é um BOTÃO com cara de
                            botão. Era um rótulo de 10,5px em caixa-alta com
                            um ▾ de 11px — com 53 músicas atrás dele, parecia
                            legenda de seção e ninguém tocava (2026-11-23).
                            Fechado, ele É a prateleira inteira, então precisa
                            dizer quantas tem e o que acontece ao tocar. */}
                        <button
                          // Primeiro toque parte do que está na tela: se a
                          // regra fechou (há ação pendente), abre; se estava
                          // aberta, fecha. Daí em diante é só inverter.
                          onClick={() => setPrateleiraAberta((v) => (v === null ? temAlgoPedindoAcao : !v))}
                          aria-expanded={!prateleiraFechada}
                          className="w-full flex items-center gap-3 mt-5 mb-3 px-4 py-3.5 rounded-2xl border border-white/10 bg-white/[0.04] hover:bg-white/[0.07] hover:border-white/20 text-left transition-colors"
                        >
                          <span aria-hidden className="shrink-0 w-10 h-10 rounded-xl bg-fuchsia-500/15 flex items-center justify-center text-lg">🎵</span>
                          <span className="flex-1 min-w-0">
                            <span className="block text-base font-semibold text-white leading-snug">Músicas entregues</span>
                            <span className="block text-[13px] text-white/55 leading-snug">
                              {producedShelf.length} {producedShelf.length === 1 ? "música pronta" : "músicas prontas"}
                            </span>
                          </span>
                          <span className="shrink-0 flex items-center gap-1 text-sm font-semibold text-fuchsia-300">
                            {prateleiraFechada ? "Ver todas" : "Recolher"}
                            <svg viewBox="0 0 24 24" aria-hidden
                                 className={`w-4 h-4 transition-transform ${prateleiraFechada ? "" : "rotate-180"}`}
                                 fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
                              <path d="m6 9 6 6 6-6" />
                            </svg>
                          </span>
                        </button>
                        {!prateleiraFechada && (
                          <div className="flex items-start gap-3 overflow-x-auto sm:flex-wrap sm:overflow-x-visible pb-2 -mx-5 sm:mx-0 px-5 sm:px-0">
                            {producedShelf.map(tile)}
                          </div>
                        )}
                      </>
                    )}

                    {pendingShelf.length > 0 && (
                      <>
                        <div className="flex items-center gap-2.5 mt-4 mb-3">
                          <span className="text-[11px] uppercase tracking-wide font-bold text-white/50 whitespace-nowrap">Pendentes</span>
                          <span className="h-px flex-1 bg-white/10" />
                        </div>
                        <div className="flex items-start gap-3 overflow-x-auto sm:flex-wrap sm:overflow-x-visible pb-2 -mx-5 sm:mx-0 px-5 sm:px-0">
                          {pendingShelf.map(tile)}
                        </div>
                      </>
                    )}
                  </>
                )
              })()}
            </div>
          )}

          {/* Modal de detalhes — aberto a partir de uma capinha do carrossel */}
          {openDetailOrderId && (() => {
            const order = orders.find((o) => o.id === openDetailOrderId)
            if (!order) return null
            return (
              <div
                className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
                onClick={() => setOpenDetailOrderId(null)}
              >
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="relative w-full max-w-lg max-h-[85vh] overflow-y-auto rounded-2xl border border-white/10 bg-[#15111f] p-6 pt-16"
                >
                  {/* Botão de verdade, não um "✕" solto.
                      Antes era `float-right` com o glifo em text-lg: saía do
                      fluxo e caía EM CIMA do preço, virando um alvo minúsculo
                      e escondido. Agora é um círculo de 36px, fixo no canto,
                      com fundo próprio — e o `pt-16` do modal garante que o
                      conteúdo comece abaixo dele, sem depender do que cada
                      variação do cartão renderiza no topo.
                      SVG em vez do caractere: glifo tem peso e alinhamento
                      diferentes por fonte/aparelho (mesma razão dos ícones
                      das abas). */}
                  <button
                    onClick={() => setOpenDetailOrderId(null)}
                    aria-label="Fechar"
                    className="absolute top-4 right-4 z-10 w-9 h-9 rounded-full flex items-center justify-center bg-white/[0.06] border border-white/10 text-white/60 hover:text-white hover:bg-white/[0.14] hover:border-white/25 transition-colors"
                  >
                    <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round">
                      <path d="M6 6l12 12M18 6L6 18" />
                    </svg>
                  </button>
                  {order.paymentStatus !== "PAID" ? (
                    <div>
                      <p className="font-bold text-lg mb-1">{order.subcategory}</p>
                      <p className="text-sm text-gray-400 mb-4">
                        {order.products?.name ?? order.context} · #{order.id.slice(0, 8).toUpperCase()}
                      </p>
                      <p className="text-sm text-white/60 mb-4">
                        Esse pedido não foi finalizado. Se ainda quiser essa música, é só retomar o pagamento.
                      </p>
                      {noApp ? <AvisoCompraApp compacto /> : <a
                        href={
                          order.productId && order.products?.price
                            ? `/checkout?orderId=${order.id}&productId=${order.productId}&productName=${encodeURIComponent(order.products.name)}&price=${order.products.price}`
                            : `/produtos?orderId=${order.id}`
                        }
                        className="block text-center py-3 rounded-xl text-sm font-bold transition-all hover:brightness-110"
                        style={{ background: "linear-gradient(135deg, #f0196b, #d946ef)" }}
                      >
                        {order.productId && order.products?.price ? "Finalizar pagamento →" : "Escolher produto →"}
                      </a>}
                    </div>
                  ) : (
                    renderOrderDetail(order)
                  )}
                </div>
              </div>
            )
          })()}

          </>}

          {/* ── ABA MÚSICAS ────────────────────────────────────────────── */}
          {aba === "musicas" && <>
          <AbaMusicas
            minhas={libraryTracks}
            meuApelido={meuApelido}
            onPlaylistsChanged={() => setPlaylistsVersion((v) => v + 1)}
            onModoResultado={setModoResultado}
            onAbrirCarreira={() => irPara("carreira")}
          >
            {/* Minhas músicas & playlists — auto-populado dos pedidos entregues.
                As raias de playlist (uma por playlist, com as músicas já
                dentro) ficam embutidas aqui, logo abaixo de "Minha Playlist". */}
            <MinhasMusicas tracks={libraryTracks} playlistsVersion={playlistsVersion} meuApelido={meuApelido} onPlaylistsChanged={() => setPlaylistsVersion((v) => v + 1)} />

            {/* Logo abaixo das playlists: situação de cada música na Rede,
                desempenho (palmas, reproduções, ranking/Top 10) e publicar ou
                tirar. Esta aba só renderiza logado — visitante não vê. */}
            <MinhasPublicadas biblioteca={libraryTracks} meuApelido={meuApelido} />

          </AbaMusicas>
          </>}

          {/* ── ABA CARREIRA ───────────────────────────────────────────── */}
          {/* Nasce com indicação, datas e conta. Nível e discos entram aqui
              quando o programa de fidelidade existir. */}
          {aba === "carreira" && <>
          {/* Saldo do pacote ANTES da carreira, e em caixa separada: são duas
              moedas no mesmo produto. Disco é fidelidade — ganho, vira
              desconto em porcentagem. Crédito é pré-pago — comprado, vira
              música inteira. Juntos na mesma caixa, a pessoa passa a achar
              que disco vira música. O painel some sozinho para quem nunca
              comprou pacote. */}
          <SaldoCreditos />

          {/* A carreira vem primeiro: é o herói da aba. Dados da conta ficam
              logo abaixo, como apoio. */}
          <MinhaCarreira />

          <CarreiraPainel nome={firstName ?? ""} email={user.email ?? ""} />
          </>}

          {/* Indicação e datas ficam FORA do switch de abas, montados uma vez
              só. Estavam repetidos nas três abas — como cada aba os coloca
              numa posição diferente da árvore, o React desmontava e remontava
              a cada troca, refazendo /api/referral/code e /api/special-dates
              toda vez (medido). São os mesmos dados da conta em qualquer aba.

              `hidden` em vez de não renderizar: some da tela onde não deve
              aparecer sem destruir o componente — que é justamente o que
              causava a busca repetida. */}
          <div
            id="indicar-amigos"
            // As classes de display só entram quando o bloco APARECE. Somar
            // `hidden` a um `lg:grid` fixo não esconderia nada no desktop: a
            // regra do `lg:` mora numa media query, que vence o `hidden` por
            // vir depois na folha de estilo. Trocar o conjunto inteiro evita
            // a disputa.
            className={aba === "carreira" ? "lg:grid lg:grid-cols-2 lg:gap-6 lg:items-start" : "hidden"}
          >
            <ReferirAmigos />
            <DatasEspeciais />
          </div>

          {/* Vincular pedidos de outro e-mail: na Carreira fica DEPOIS das
              datas especiais (pedido do Audrei) — antes ficava entre o perfil
              e o "Indique amigos". Continua também na aba Pedidos vazia. */}
          {aba === "carreira" && blocoVincular}

          {/* Ajuda da aba atual, sempre por último: quem precisa dela já
              tentou resolver na tela primeiro. Um componente só, escolhendo
              o conteúdo pela aba — três componentes separados vira três
              lugares pra uma regra mudar e duas ficarem desatualizadas, que
              foi exatamente o que aconteceu entre esta ajuda e a FAQ da home
              ("nossa equipe avalia" numa, proibido na outra). */}
          {aba !== "home" && <AjudaCliente aba={aba} />}

          {/* Exigência da Play Store: excluir a conta tem que ser achável
              dentro do app. Fica na Carreira — é a aba da "identidade" do
              cliente (apelido, foto, discos) — e sempre por último. */}
          {aba === "carreira" && <ExcluirConta />}
        </section>

        <Footer />
      </div>
    </div>
    <MiniPlayer />
    <FecharPlayerForaDeMusicas aba={aba} />
    <TabBarMobile aba={aba} onAba={irPara} onCriar={() => router.push("/criar")} />
    </CatalogoProvider>
    </ToastProvider>
    </PlayerProvider>
  )
}

export default function MinhaMusica() {
  return (
    <Suspense fallback={
      <div className="min-h-screen flex items-center justify-center" style={{ background: "#07060d" }}>
        <div className="w-10 h-10 border-2 border-pink-500 border-t-transparent rounded-full animate-spin" />
      </div>
    }>
      <MinhaMusicaContent />
    </Suspense>
  )
}
