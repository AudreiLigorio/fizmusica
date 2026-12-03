"use client"

import { useState } from "react"
import VerComoFica from "../produtos/VerComoFica"
import { itensDoPacote, destaqueDoPlano } from "@/lib/planoItens"
import type { PlanoResumo } from "./CriarClient"

// Escolha do plano e contato LOGO ABAIXO da letra revelada (02/12/2026).
//
// Por quê: na campanha pamela-v4, de 6 pessoas que viram a letra pela versão B,
// só 1 abriu o pagamento. Entre a letra e o PIX havia 3 telas (dados → planos
// → pagamento), e a emoção da revelação esfriava no caminho. Agora a pessoa
// escolhe o plano e deixa nome e e-mail ali mesmo, e o próximo clique já é o
// pagamento.
//
// Regras combinadas com o Audrei:
// - Todos os planos de MÚSICA aparecem (o pacote de créditos não é música e
//   fica fora da lista — ver o caso de 30/10 na DOCUMENTACAO). Plano que veio
//   do anúncio/home já vem marcado; sem origem, nenhum vem marcado.
// - Desde 03/12/2026: quem chega com um plano escolhido vê SÓ esse plano,
//   aberto, com "Trocar" (antes via a lista inteira de novo, e a caixinha do
//   topo repetia o plano). E o pacote virou escolha de verdade: aparece
//   quando é o escolhido (veio da home ou do Essencial) e é oferecido dentro
//   dos detalhes do Essencial — o plano que o crédito paga.
// - Os detalhes de cada plano abrem AQUI, um de cada vez, com a mesma lista
//   ✓/✕ da /produtos (lib/planoItens.ts). "Ver como fica" abre por cima.
// - Contato: só nome e e-mail (o link da música chega no e-mail). WhatsApp era
//   opcional no pagamento e está desligado (PEDIR_WHATS_NO_CHECKOUT). Pedir contato ANTES da letra afastava gente
//   na 1ª tela; aqui é o pico da emoção e o motivo é óbvio.

const fmt = (v: number) => v.toLocaleString("pt-BR", { minimumFractionDigits: 2 })

export default function PlanosNaLetra(props: {
  planos: PlanoResumo[]
  selecionado: PlanoResumo | null
  onSelecionar: (p: PlanoResumo) => void
  nome: string
  setNome: (v: string) => void
  email: string
  setEmail: (v: string) => void
  /** E-mail da conta logada: já é o destino, não pede de novo. */
  emailDaConta: string | null
  termsAccepted: boolean
  setTermsAccepted: (v: boolean) => void
  temHomenageado: boolean
  /** Pacote de créditos (fora da lista; entra quando escolhido). */
  pacote: PlanoResumo | null
  /** Preço das fotos compradas depois (produto `upgrade-fotos`). */
  precoFotosDepois?: number | null
}) {
  const { planos, selecionado } = props
  // Plano com os detalhes abertos. Começa no escolhido: quem veio do anúncio
  // vê de cara o que leva (e o ✕ "Sem fotos" do Essencial).
  const [aberto, setAberto] = useState<string | null>(selecionado?.id ?? null)
  const [previa, setPrevia] = useState<PlanoResumo | null>(null)
  // Plano que o "Escolher" da prévia marca. É o próprio, menos no pacote: a
  // prévia dele mostra a música do Essencial (é o que cada crédito vira), mas
  // escolher ali tem que manter o PACOTE.
  const [previaPara, setPreviaPara] = useState<PlanoResumo | null>(null)
  // Chegou com plano escolhido (home, anúncio, retomada): só ele, com Trocar.
  const [verLista, setVerLista] = useState(!selecionado)

  if (!planos.length) return null

  const { pacote } = props
  const ehPacote = (p: PlanoResumo | null) => !!p && (p.credits_granted ?? 0) > 0
  const pacoteEscolhido = ehPacote(selecionado) ? selecionado : null
  // O plano que o crédito paga (Essencial). É ele que o pacote "barateia", e é
  // nos detalhes dele que o pacote é oferecido.
  const planoDoCredito = planos.filter((p) => (p.credit_price ?? 0) > 0).sort((a, b) => a.price - b.price)[0] ?? null
  const porMusica = pacote && (pacote.credits_granted ?? 0) > 0 ? pacote.price / (pacote.credits_granted ?? 1) : null
  const visiveis: PlanoResumo[] = !verLista && selecionado
    ? [selecionado]
    : [...planos, ...(pacoteEscolhido ? [pacoteEscolhido] : [])]
  const destaque = (p: PlanoResumo) => ehPacote(p)
    ? `esta música + ${(p.credits_granted ?? 1) - 1} pra criar depois`
    : destaqueDoPlano(p)
  const itens = (p: PlanoResumo) => ehPacote(p)
    ? [
        { ok: true, texto: `${p.credits_granted} músicas: esta agora e mais ${(p.credits_granted ?? 1) - 1} quando quiser` },
        ...(porMusica != null ? [{ ok: true, texto: `Sai R$ ${fmt(porMusica)} por música${planoDoCredito ? ` (avulsa: R$ ${fmt(planoDoCredito.price)})` : ""}` }] : []),
        ...(planoDoCredito ? itensDoPacote(planoDoCredito) : []),
      ]
    : itensDoPacote(p)

  // Plano com fotos mais barato: no aviso do plano sem fotos, quando o preço
  // das fotos depois é o MESMO dele, a frase diz isso — é a informação que
  // decide, e esconder viraria reclamação ("se eu soubesse…").
  const comFotos = planos.filter((p) => (p.photo_limit ?? 0) > 0).sort((a, b) => a.price - b.price)[0] ?? null

  return (
    <div className="mt-2 mb-4">
      <div className="flex items-baseline justify-between gap-3 mb-3">
        <h2 id="secao-planos" className="text-lg font-bold tracking-tight scroll-mt-6 lg:scroll-mt-28">
          {!verLista && selecionado ? "Sua escolha" : "Escolha como quer a sua música"}
        </h2>
        {!verLista && selecionado && (
          <button type="button" onClick={() => setVerLista(true)}
                  className="shrink-0 text-sm font-semibold text-white/60 underline underline-offset-2">
            Trocar
          </button>
        )}
      </div>

      <div className="flex flex-col gap-2">
        {visiveis.map((p) => {
          const sel = selecionado?.id === p.id
          const abrir = aberto === p.id
          return (
            <div
              key={p.id}
              className={`rounded-2xl border transition-colors ${sel ? "border-pink-500 bg-pink-500/[0.08]" : "border-white/10 bg-white/[0.03]"}`}
            >
              <button
                type="button"
                onClick={() => { props.onSelecionar(p); setAberto(p.id) }}
                className="w-full flex items-center gap-3 px-4 py-3 text-left"
                aria-pressed={sel}
              >
                <span
                  aria-hidden="true"
                  className="w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0"
                  style={{ borderColor: sel ? "#f0196b" : "rgba(255,255,255,0.3)", background: sel ? "#f0196b" : "transparent" }}
                >
                  {sel && (
                    <svg className="w-3 h-3 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={4}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                    </svg>
                  )}
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block text-[16px] font-semibold text-white leading-tight">{p.name}</span>
                  <span className="block text-[13px] text-white/55 mt-0.5">{destaque(p)}</span>
                </span>
                <span className="text-[16px] font-semibold whitespace-nowrap" style={{ color: "#f472b6" }}>
                  R$ {fmt(p.price)}
                </span>
              </button>

              {abrir ? (
                <div className="px-4 pb-3 -mt-1">
                  <ul className="space-y-1 mb-2">
                    {itens(p).map((it) => (
                      <li key={it.texto} className="flex items-start gap-2 text-sm leading-snug"
                          style={{ color: it.ok ? "rgba(255,255,255,0.85)" : "rgba(255,255,255,0.55)" }}>
                        <span aria-hidden="true" className="shrink-0 w-4 text-center font-bold"
                              style={{ color: it.ok ? "#4ade80" : "rgba(255,255,255,0.55)" }}>
                          {it.ok ? "✓" : "✕"}
                        </span>
                        <span className={it.ok ? "" : "font-semibold"}>
                          <span className="sr-only">{it.ok ? "Inclui: " : "Não inclui: "}</span>{it.texto}
                        </span>
                      </li>
                    ))}
                  </ul>
                  {(p.photo_limit ?? 0) > 0 && (
                    <p className="text-[13px] text-white/55 mb-2">As fotos você envia depois do pagamento.</p>
                  )}
                  {(p.photo_limit ?? 0) === 0 && !ehPacote(p) && props.precoFotosDepois != null && (
                    <p className="text-[13px] text-white/55 mb-2">
                      Quer fotos depois? Dá pra adicionar à parte, a partir de R$ {fmt(props.precoFotosDepois)}
                      {comFotos && Math.abs(comFotos.price - props.precoFotosDepois) < 0.01
                        ? ` — o mesmo valor da ${comFotos.name}, que já vem com elas.`
                        : "."}
                    </p>
                  )}
                  {/* Pacote dentro do plano que o crédito paga (Essencial):
                      é ali que "várias músicas" faz a conta fechar. */}
                  {pacote && porMusica != null && planoDoCredito?.id === p.id && (
                    <div className="rounded-xl border border-pink-500/35 bg-pink-500/[0.07] px-3.5 py-3 mb-3">
                      <p className="text-sm font-semibold text-white leading-snug">
                        Vai fazer mais de uma? {pacote.credits_granted} músicas por R$ {fmt(pacote.price)}
                      </p>
                      <p className="text-[13px] text-white/60 mt-0.5">
                        Sai R$ {fmt(porMusica)} cada. Esta é a primeira; as outras você cria quando quiser.
                      </p>
                      <button type="button"
                              onClick={() => { props.onSelecionar(pacote); setAberto(pacote.id) }}
                              className="mt-2.5 text-sm font-semibold text-pink-300 underline underline-offset-2">
                        Escolher o pacote
                      </button>
                    </div>
                  )}
                  <button type="button" onClick={() => { setPrevia(ehPacote(p) ? (planoDoCredito ?? p) : p); setPreviaPara(p) }}
                          className="text-sm font-medium text-pink-300 underline underline-offset-2">
                    ▶ Ver como fica
                  </button>
                </div>
              ) : (
                <button type="button" onClick={() => setAberto(p.id)}
                        className="px-4 pb-3 -mt-1 text-[13px] text-white/60 underline underline-offset-2">
                  Ver o que vem
                </button>
              )}
            </div>
          )
        })}
      </div>

      {/* ── Contato: pra onde vai a música ── */}
      <h2 className="text-lg font-bold tracking-tight mt-7 mb-3">Pra onde mandamos a sua música?</h2>
      <div className="flex flex-col gap-2.5">
        <input
          id="campo-nome"
          value={props.nome}
          onChange={(e) => props.setNome(e.target.value)}
          placeholder="Seu nome"
          autoComplete="name"
          className="w-full rounded-xl px-4 py-3 border border-white/15 bg-black/30 text-base text-white placeholder:text-white/35 outline-none focus:border-pink-500 scroll-mt-6 lg:scroll-mt-28"
        />
        {props.emailDaConta ? (
          <p className="text-sm text-white/60">📧 {props.emailDaConta}</p>
        ) : (
          <input
            id="campo-email"
            type="email"
            inputMode="email"
            value={props.email}
            onChange={(e) => props.setEmail(e.target.value)}
            placeholder="seu@email.com"
            autoComplete="email"
            autoCapitalize="none"
            className="w-full rounded-xl px-4 py-3 border border-white/15 bg-black/30 text-base text-white placeholder:text-white/35 outline-none focus:border-pink-500 scroll-mt-6 lg:scroll-mt-28"
          />
        )}
        {/* Dizia só "O link da música chega no seu e-mail" — soava como
            "agora é esperar o e-mail", e a pessoa nem procurava o botão
            "Acessar minha área" da tela seguinte (Audrei, 02/12/2026). O
            caminho principal é a área, logo depois do pagamento; o e-mail é
            a garantia. */}
        <p className="text-[13px] text-white/55 leading-relaxed">
          Depois do pagamento, você <strong className="text-white/80">entra na sua área</strong> e acompanha a música ficando pronta, em minutos.
          Também mandamos o link pra este e-mail, pra você não perder.
        </p>
      </div>

      <label id="aceite-termos" className="flex items-start gap-3 mt-5 cursor-pointer scroll-mt-6 lg:scroll-mt-28">
        <input
          type="checkbox"
          checked={props.termsAccepted}
          onChange={(e) => props.setTermsAccepted(e.target.checked)}
          className="mt-1 w-4 h-4 accent-pink-500 shrink-0"
        />
        <span className="text-[13px] text-white/60 leading-relaxed">
          Li e concordo com os{" "}
          <a href="/legal/termos-de-uso" className="text-pink-400 underline">Termos de Uso</a>, a{" "}
          <a href="/legal/politica-de-privacidade" className="text-pink-400 underline">Política de Privacidade</a>, a{" "}
          <a href="/legal/licenca-de-uso" className="text-pink-400 underline">Licença de Uso da Música</a>{" "}
          e a{" "}
          <a href="/legal/reembolso-e-cancelamento" className="text-pink-400 underline">Política de Reembolso</a>, e{" "}
          <a href="/legal/consentimento" className="text-pink-400 underline">autorizo o tratamento dos meus dados</a>{" "}
          para a criação da música.
          {props.temHomenageado ? (
            <> Declaro possuir{" "}
              <a href="/legal/autorizacao-dados-terceiros" className="text-pink-400 underline">autorização para fornecer os dados do homenageado</a>.
            </>
          ) : null}
        </span>
      </label>

      {previa && (
        <VerComoFica
          plano={previa}
          selecionado={selecionado?.id === (previaPara ?? previa).id}
          onEscolher={() => { const alvo = previaPara ?? previa; props.onSelecionar(alvo); setAberto(alvo.id) }}
          onFechar={() => setPrevia(null)}
        />
      )}
    </div>
  )
}
