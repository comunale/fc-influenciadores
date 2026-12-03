'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import toast from 'react-hot-toast'

/**
 * "O contrato foi assinado por fora. Eu autorizo."
 *
 * Mora dentro da seção Contrato, ao lado do status, e não no bloco de Ações:
 * quem vê "Aguardando aceite" e decide dispensar está olhando para cá, e uma
 * ação que obriga a procurar noutro lugar da tela é uma ação que não é achada.
 *
 * Só admin. A tela inteira já esconde isto de quem não é -- ver `podeEditar`.
 */
export function DispensarContrato({
  parceriaId,
  dispensado,
  temContratoAceito,
}: {
  parceriaId: string
  dispensado: boolean
  temContratoAceito: boolean
}) {
  const router = useRouter()
  const [loading, setLoading] = useState(false)
  const [confirmando, setConfirmando] = useState(false)

  // Contrato já aceito no sistema: não há nada para dispensar, e oferecer o
  // botão só criaria a dúvida de se ele apaga o aceite (não apaga).
  if (temContratoAceito) return null

  async function alternar(dispensar: boolean) {
    setLoading(true)
    const res = await fetch('/api/admin/parceria-contrato', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ partnership_id: parceriaId, dispensar }),
    })
    const json = await res.json().catch(() => ({}))
    setLoading(false)
    setConfirmando(false)
    if (!res.ok) return toast.error(json.error || 'Não foi possível.')
    toast.success(dispensar ? 'Contrato dispensado. O link está no ar.' : 'Contrato voltou a ser exigido.')
    router.refresh()
  }

  if (dispensado) {
    return (
      <button
        onClick={() => alternar(false)}
        disabled={loading}
        className="text-gray-500 hover:text-gray-300 text-xs mt-3 underline disabled:opacity-50"
      >
        Voltar a exigir contrato
      </button>
    )
  }

  if (!confirmando) {
    return (
      <button
        onClick={() => setConfirmando(true)}
        disabled={loading}
        className="text-[#00ff87] hover:underline text-sm mt-3 block disabled:opacity-50"
      >
        Dispensar contrato
      </button>
    )
  }

  return (
    <div className="mt-3 bg-yellow-950/30 border border-yellow-900/50 rounded-xl p-3">
      <p className="text-yellow-500 text-xs leading-relaxed">
        <span className="font-semibold">O link liga agora, sem aceite no portal.</span>{' '}
        Use quando o contrato foi assinado por fora — papel, e-mail, acordo
        anterior. O contrato pendente sai da tela de Contratos, e dá para voltar
        atrás depois.
      </p>
      <div className="flex gap-2 mt-3">
        <button
          onClick={() => alternar(true)}
          disabled={loading}
          className="text-xs bg-[#00ff87] text-black font-semibold rounded-lg px-3 py-1.5 disabled:opacity-50"
        >
          {loading ? 'Dispensando…' : 'Dispensar e ligar o link'}
        </button>
        <button
          onClick={() => setConfirmando(false)}
          disabled={loading}
          className="text-xs text-gray-400 hover:text-white px-3 py-1.5 disabled:opacity-50"
        >
          Cancelar
        </button>
      </div>
    </div>
  )
}
