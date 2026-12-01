'use client'

/**
 * Aviso de cobros en efectivo «sin caja» (sesión 29, W6b): mientras la caja está cerrada y existan cobros en efectivo
 * que esperan a la próxima caja, quienes tienen acceso a Caja ven este aviso en todas las pantallas. El dinero está en
 * el cajón sin pertenecer a ninguna caja: el aviso lleva a Caja para abrirla y asignarlo. Consulta `GET /api/caja`
 * cada 60 s como sondeo (no cuenta como actividad del usuario: F42).
 */
import { useEffect, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { useApp } from '@/lib/app-context'
import { formatCurrency } from '@/lib/helpers'
import { enPausaPorLimite } from '@/lib/pausa-limite'
import { CABECERA_SONDEO } from '@/lib/sesion-reglas'
import type { ResumenSinCaja } from '@/lib/cobro-sin-caja'

export function AvisoSinCaja() {
  const { hasPermission, currentPage, navigateTo } = useApp()
  const puedeVerCaja = hasPermission('caja')
  const [pendientes, setPendientes] = useState<ResumenSinCaja | null>(null)

  useEffect(() => {
    if (!puedeVerCaja) return
    let vivo = true
    const leer = async () => {
      if (document.visibilityState !== 'visible' || enPausaPorLimite()) return
      try {
        const res = await fetch('/api/caja', { cache: 'no-store', headers: { [CABECERA_SONDEO]: '1' } })
        if (!res.ok) return
        const data = await res.json().catch(() => null)
        if (vivo) setPendientes(data && data.abierta === false ? ((data.sin_caja as ResumenSinCaja) ?? null) : null)
      } catch {
        /* el siguiente sondeo lo resuelve */
      }
    }
    void leer()
    const id = window.setInterval(leer, 60000)
    return () => {
      vivo = false
      window.clearInterval(id)
    }
  }, [puedeVerCaja, currentPage])

  const hay = puedeVerCaja && pendientes !== null && pendientes.cantidad > 0 && currentPage !== 'caja'
  return (
    <div role="status">
      {hay && pendientes && (
        <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 bg-amber-500/20 px-4 py-2 text-center text-xs text-amber-400 md:text-sm">
          <span>
            <AlertTriangle className="mr-2 inline h-4 w-4" aria-hidden="true" />
            Hay {pendientes.cantidad} cobro{pendientes.cantidad === 1 ? '' : 's'} en efectivo sin caja por{' '}
            {formatCurrency(pendientes.monto_neto)}: abre la caja para asignarlos.
          </span>
          <button type="button" className="font-semibold underline" onClick={() => navigateTo('caja')}>
            Ir a Caja
          </button>
        </div>
      )}
    </div>
  )
}
