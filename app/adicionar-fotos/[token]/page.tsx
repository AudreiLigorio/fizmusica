import type { Metadata } from "next"
import { createServerClient } from "@/lib/supabase"
import { elegivelParaFotos, opcoesDeFotos } from "@/lib/fotosUpgrade"
import { getPlanFeatures } from "@/lib/planFeatures"
import Header from "@/app/components/Header"
import Footer from "@/app/components/Footer"
import CompraFotos from "./CompraFotos"

// Porta única da compra de "Adicionar fotos" (migração 081): o e-mail de
// entrega, a aba Pedidos e a página de enviar fotos apontam pra cá. Aberta
// pelo token da música, sem login — quem tem o link é quem recebeu o e-mail.

export const dynamic = "force-dynamic"
export const metadata: Metadata = { title: "Adicionar fotos | FizMusica", robots: { index: false, follow: false } }

export default async function AdicionarFotosPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const supabase = createServerClient()
  const el = await elegivelParaFotos(supabase, { photoToken: token })

  let conteudo: React.ReactNode
  if (el.ok) {
    const [opcoes, features, { data: gm }] = await Promise.all([
      opcoesDeFotos(supabase),
      getPlanFeatures(supabase, el.order.id),
      supabase.from("generated_music").select("musicName").eq("orderId", el.order.id).maybeSingle(),
    ])
    conteudo = opcoes.length ? (
      <CompraFotos
        token={token}
        nome={el.order.nome.split(" ")[0] ?? ""}
        musica={(gm?.musicName as string | null)?.trim() || null}
        opcoes={opcoes}
        sincronizada={features.letraSincronizada}
        jaTemQrcode={features.qrcode}
        jaTemRevisao={features.revisao}
      />
    ) : (
      <Aviso titulo="Compra indisponível no momento" texto="Tente de novo mais tarde ou fale com a gente." />
    )
  } else if (el.motivo === "ja_tem_fotos") {
    conteudo = (
      <Aviso
        titulo="Esta música já tem fotos 📸"
        texto="As fotos já estão liberadas. É só escolher as suas."
        link={{ href: `/pedido/${token}/fotos`, texto: "Enviar minhas fotos" }}
      />
    )
  } else {
    conteudo = (
      <Aviso
        titulo="Link inválido ou expirado"
        texto="Confira o link no seu e-mail ou entre na sua área."
        link={{ href: "/minha-musica", texto: "Ir para a minha área" }}
      />
    )
  }

  return (
    <div className="relative min-h-screen text-white font-sans overflow-hidden" style={{ background: "#07060d" }} data-zona-escura>
      <div className="pointer-events-none fixed inset-0 z-0">
        <div className="absolute inset-0" style={{ background: "radial-gradient(60% 50% at 15% 8%, rgba(240,25,107,0.30) 0%, transparent 60%)" }} />
        <div className="absolute inset-0" style={{ background: "radial-gradient(60% 55% at 88% 95%, rgba(168,85,247,0.28) 0%, transparent 62%)" }} />
      </div>
      <div className="relative z-10">
        <Header showButton={false} />
        <div className="px-4 pt-24 pb-16 max-w-md mx-auto">{conteudo}</div>
        <Footer />
      </div>
    </div>
  )
}

function Aviso({ titulo, texto, link }: { titulo: string; texto: string; link?: { href: string; texto: string } }) {
  return (
    <div className="text-center py-10">
      <h1 className="text-2xl font-bold mb-2">{titulo}</h1>
      <p className="text-white/60 text-[15px] leading-relaxed mb-6">{texto}</p>
      {link && (
        <a href={link.href} className="inline-block w-full py-3.5 rounded-2xl text-[15px] font-bold text-white"
           style={{ background: "linear-gradient(135deg,#f0196b,#d946ef)" }}>
          {link.texto}
        </a>
      )}
    </div>
  )
}
