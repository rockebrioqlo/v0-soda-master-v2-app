'use client'

/**
 * Estado de la caja para el cobro (sesión 29, W6b): lo usan Pagos y el diálogo «Enviar y Cobrar» del POS.
 *
 * Con la caja cerrada el efectivo se puede cobrar «sin caja» (emergencia): hace falta que el cajero lo confirme
 * y diga el motivo. El hook guarda esa confirmación y se reinicia solo cuando cambia el estado de la caja o
 * después de un cobro (`reiniciarConfirmacion`). No decide nada: el servidor comprueba rol y estado de la caja.
 */
import { useCallback, useEffect, useState } from 'react'
import type { MotivoSinCaja, ResumenSinCaja } from '@/lib/cobro-sin-caja'

export function useEstadoCaja(activo: boolean) {
  /** `null` = todavía no se sabe (o la consulta falló): no se ofrece el cobro sin caja. */
  const [cajaAbierta, setCajaAbierta] = useState<boolean | null>(null)
  const [pendientes, setPendientes] = useState<ResumenSinCaja | null>(null)
  const [confirmado, setConfirmado] = useState(false)
  const [motivo, setMotivo] = useState<MotivoSinCaja>('cambio_cajero')

  const revisar = useCallback(async () => {
    try {
      const res = await fetch('/api/caja', { cache: 'no-store' })
      if (!res.ok) {
        setCajaAbierta(null)
        return
      }
      const data = await res.json().catch(() => null)
      const abierta = typeof data?.abierta === 'boolean' ? data.abierta : null
      setCajaAbierta(abierta)
      setPendientes(abierta === false ? ((data?.sin_caja as ResumenSinCaja | undefined) ?? null) : null)
      if (abierta !== false) setConfirmado(false)
    } catch {
      setCajaAbierta(null)
    }
  }, [])

  useEffect(() => {
    if (activo) void revisar()
  }, [activo, revisar])

  const reiniciarConfirmacion = useCallback(() => setConfirmado(false), [])

  return {
    cajaAbierta,
    pendientes,
    revisar,
    confirmado,
    setConfirmado,
    motivo,
    setMotivo,
    reiniciarConfirmacion,
  }
}
