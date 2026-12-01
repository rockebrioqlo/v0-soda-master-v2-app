'use client'

/**
 * Diálogo "Enviar y Cobrar" del POS (sesión 28, W6 del ROADMAP).
 *
 * Flujo (decidido con el usuario el 30-11-2026):
 *  1. «¿Ya fue pagado con Wibo?». Al responder, la comanda se ENVÍA (`onEnviar`, la misma transacción de siempre:
 *     orden + ítems + stock) y desde ahí la orden ya está guardada: descuento, parcial y recuperación parten de la
 *     misma condición (comanda con id real).
 *  2. Sí → se marcan los ítems pagados con Wibo (todos o solo algunos: venta híbrida) y la referencia o número de
 *     retiro; se registra como `wibo` (sin caja ni propina). Lo que no se marcó se cobra en SodaMaster (paso 3).
 *  3. No (o lo que queda) → efectivo, transferencia o tarjeta manual, con descuento, cobro parcial y propina.
 *
 * El cobro es una SEGUNDA transacción (`POST /api/pagos`). Si falla después del envío, la comanda ya está enviada y
 * pendiente en Pagos (estado seguro): el diálogo lo dice y deja reintentar SOLO el cobro, sin reenviar la comanda.
 *
 * Nunca se confía en el navegador para el dinero: aquí solo se dice QUÉ se cobra; el servidor calcula montos,
 * descuento, IVA y vuelto, y comprueba el rol (`requireSesion`) con los roles de la sesión. El estado nace al
 * montar el diálogo (el padre lo monta al abrir), así que el método elegido no se queda pegado a la mesa
 * siguiente (F74 no aplica aquí).
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Check, Percent, Send } from 'lucide-react'
import { useApp } from '@/lib/app-context'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { showToast } from '@/components/toast'
import { cn } from '@/lib/utils'
import { formatCurrency } from '@/lib/helpers'
import { calcularCobro, propinaPermitida, type ConfigCobro, type PropinaCobro } from '@/lib/cobro'
import { etiquetaMetodo, type MetodoPago } from '@/lib/metodos-pago'
import {
  CODIGOS_COBRO_RECARGAR,
  CODIGOS_COBRO_REVISAR_CAJA,
  CODIGOS_COBRO_YA_PAGADO,
  armarPayloadCobro,
  digitosANumero,
  motivoCobroNoConfirmable,
} from '@/lib/cobro-cliente'
import { PanelMetodoPago } from '@/components/cobro/panel-metodo-pago'
import { useEstadoCaja } from '@/components/cobro/use-estado-caja'
import type { Comanda, ItemComanda } from '@/lib/types'

/** Lo que ofrece el cobro en SodaMaster: Wibo no se ofrece porque ya se preguntó en el paso 1. */
export const METODOS_COBRO_POS = ['efectivo', 'transferencia', 'tarjeta_manual'] as const satisfies readonly MetodoPago[]

export type ResultadoEnviarCobrar = {
  /** `cancelado`: no se envió nada. `pendiente`: se envió y falta cobrar (todo o parte). `cobrado`: no queda nada por cobrar. */
  resultado: 'cancelado' | 'pendiente' | 'cobrado'
  ordenCerrada: boolean
}

interface Props {
  /** La comanda actual del POS (aún sin enviar o ya guardada). */
  comanda: Comanda
  /**
   * Envía la comanda (la misma acción del botón «Enviar»). Devuelve la comanda ya guardada, o `null` si falló
   * (el padre ya mostró el motivo).
   */
  onEnviar: () => Promise<Comanda | null>
  /** Abre el diálogo de descuento del POS (la orden ya está guardada cuando se llama). */
  onAplicarDescuento: () => void
  onCerrar: (r: ResultadoEnviarCobrar) => void
  /** Oculta el diálogo sin perder su estado (mientras el padre muestra el diálogo de descuento, para no apilar dos modales). */
  pausado?: boolean
}

type Paso = 'pregunta' | 'wibo' | 'cobro' | 'listo'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export function DialogoEnviarCobrar({ comanda, onEnviar, onAplicarDescuento, onCerrar, pausado = false }: Props) {
  const { state, dispatch, crearPagoApi, recargarOrdenes, recargarPagos } = useApp()
  const { configuracion } = state

  const [paso, setPaso] = useState<Paso>('pregunta')
  const [enviando, setEnviando] = useState(false)
  const [cobrando, setCobrando] = useState(false)
  // La comanda ya está enviada (id real): desde aquí el cierre del diálogo deja la orden pendiente en Pagos.
  const [enviada, setEnviada] = useState(false)
  const [ordenCerrada, setOrdenCerrada] = useState(false)
  const [errorCobro, setErrorCobro] = useState<string | null>(null)
  const [avisoPaso, setAvisoPaso] = useState<string | null>(null)
  const [mensajeListo, setMensajeListo] = useState('')

  // Wibo (venta híbrida)
  const [seleccionWibo, setSeleccionWibo] = useState<Set<string> | null>(null) // null = todos
  const [referenciaWibo, setReferenciaWibo] = useState('')

  // Cobro en SodaMaster
  const [metodo, setMetodo] = useState<MetodoPago>('efectivo')
  const [referencia, setReferencia] = useState('')
  const [efectivoRecibido, setEfectivoRecibido] = useState('')
  const [modoCobro, setModoCobro] = useState<'completo' | 'parcial'>('completo')
  const [seleccionCobro, setSeleccionCobro] = useState<Set<string>>(new Set())
  const propinasHabilitadas = configuracion.propinas_habilitadas !== false
  const [propinaTipo, setPropinaTipo] = useState<'porcentaje' | 'monto'>('porcentaje')
  const [propinaValor, setPropinaValor] = useState(
    String(propinasHabilitadas ? Number(configuracion.propina_default) || 0 : 0),
  )

  const configCobro: ConfigCobro = useMemo(
    () => ({
      impuestoHabilitado: configuracion.impuesto_habilitado === true,
      tasaImpuesto: Number(configuracion.tasa_impuesto) || 0,
      propinasHabilitadas,
      preciosIncluyenIva: configuracion.precios_incluyen_iva !== false,
    }),
    [
      configuracion.impuesto_habilitado,
      configuracion.tasa_impuesto,
      configuracion.precios_incluyen_iva,
      propinasHabilitadas,
    ],
  )

  const elegibles = useMemo(() => comanda.items.filter((i) => !i.pagado), [comanda.items])
  const subtotalOrden = comanda.items.reduce((s, i) => s + i.precio * i.cantidad, 0)
  const subtotalPendiente = elegibles.reduce((s, i) => s + i.precio * i.cantidad, 0)

  const calcular = useCallback(
    (items: ItemComanda[], propina: PropinaCobro | null) =>
      calcularCobro({
        items,
        subtotalOrden,
        subtotalPendiente,
        descuentoDado: comanda.descuentoDado || 0,
        descuento: { tipo: comanda.tipoDescuento ?? null, valor: comanda.descuento || 0 },
        config: configCobro,
        propina,
      }),
    [subtotalOrden, subtotalPendiente, comanda.descuentoDado, comanda.tipoDescuento, comanda.descuento, configCobro],
  )

  // ── Paso Wibo ──
  const idsWibo = useMemo(
    () => (seleccionWibo ? elegibles.filter((i) => seleccionWibo.has(i.id)) : elegibles),
    [elegibles, seleccionWibo],
  )
  const calculoWibo = calcular(idsWibo, null)
  const wiboEsTodo = idsWibo.length === elegibles.length

  // ── Paso cobro ──
  const itemsAPagar = useMemo(
    () => (modoCobro === 'completo' ? elegibles : elegibles.filter((i) => seleccionCobro.has(i.id))),
    [modoCobro, elegibles, seleccionCobro],
  )
  const propinaInput: PropinaCobro = { tipo: propinaTipo, valor: parseFloat(propinaValor) || 0 }
  const calculoCobro = calcular(itemsAPagar, propinasHabilitadas ? propinaInput : null)
  const propinaOk = propinaPermitida(calculoCobro.base, propinaInput, propinasHabilitadas)
  const efectivoNum = digitosANumero(efectivoRecibido)

  // Estado de la caja (sesión 29, W6b): con la caja cerrada el efectivo se cobra «sin caja», con confirmación del cajero.
  const caja = useEstadoCaja(paso === 'cobro')
  const { cajaAbierta, revisar: revisarCaja } = caja
  const efectivoSinCaja = metodo === 'efectivo' && cajaAbierta === false
  const reglaSinCaja = { requerido: efectivoSinCaja, confirmado: caja.confirmado }

  // ── Acciones ──
  const responderWibo = async (pagadoConWibo: boolean) => {
    if (enviando) return
    setEnviando(true)
    try {
      const guardada = await onEnviar()
      if (!guardada) return // el padre ya mostró por qué
      setEnviada(UUID_RE.test(guardada.id))
      setSeleccionWibo(null)
      setPaso(pagadoConWibo ? 'wibo' : 'cobro')
    } finally {
      setEnviando(false)
    }
  }

  /** Refleja en la pantalla lo que el servidor ya hizo (igual que Pagos). */
  const reflejarPago = (pago: any, ids: Set<string>, cierra: boolean) => {
    dispatch({ type: 'ADD_PAGO', payload: pago })
    dispatch({
      type: 'UPDATE_COMANDA',
      payload: {
        ...comanda,
        items: comanda.items.map((it) => (ids.has(it.id) && !it.pagado ? { ...it, pagado: true } : it)),
        descuentoDado: (comanda.descuentoDado || 0) + (Number(pago?.descuento) || 0),
        estado: cierra ? 'pagado' : comanda.estado,
      },
    })
  }

  const manejarErrorCobro = async (error: any) => {
    const codigo: string | undefined = error?.codigo
    const mensaje = error?.message || 'No se pudo registrar el cobro'
    if (codigo && CODIGOS_COBRO_RECARGAR.includes(codigo)) {
      try {
        await Promise.all([recargarOrdenes(), recargarPagos()])
      } catch {
        /* el siguiente refresco lo resuelve */
      }
    }
    if (codigo && CODIGOS_COBRO_REVISAR_CAJA.includes(codigo)) {
      // La caja se abrió o se cerró mientras tanto: se vuelve a leer y se pide confirmar de nuevo.
      caja.reiniciarConfirmacion()
      await revisarCaja()
    }
    if (codigo === 'ORDEN_YA_PAGADA') {
      // Otra pestaña, o un reintento cuyo primer intento sí llegó: no se cobra dos veces.
      setOrdenCerrada(true)
      setMensajeListo('Esta comanda ya estaba cobrada: no se registró un segundo pago. Revisa el pago en Pagos o Reportes.')
      setPaso('listo')
      return
    }
    setErrorCobro(
      codigo && CODIGOS_COBRO_YA_PAGADO.includes(codigo)
        ? `${mensaje} Se actualizó la comanda: revisa lo que falta por cobrar.`
        : mensaje,
    )
    showToast(mensaje, 'error')
  }

  const confirmarWibo = async () => {
    if (cobrando) return
    const ref = referenciaWibo.trim()
    const motivo = motivoCobroNoConfirmable({ metodo: 'wibo', referencia: ref, efectivoRecibido: 0, totalAPagar: calculoWibo.totalAPagar })
    if (motivo) return showToast(motivo, 'error')
    if (idsWibo.length === 0) return showToast('Marca al menos un ítem pagado con Wibo', 'error')
    setCobrando(true)
    setErrorCobro(null)
    try {
      const ids = new Set(idsWibo.map((i) => i.id))
      const pago = await crearPagoApi(
        armarPayloadCobro({
          ordenId: comanda.id,
          metodo: 'wibo',
          montoEsperado: calculoWibo.total,
          propina: null,
          efectivoRecibido: 0,
          referencia: ref,
          itemOrdenIds: wiboEsTodo ? undefined : Array.from(ids),
        }),
      )
      reflejarPago(pago, ids, wiboEsTodo)
      if (wiboEsTodo) {
        setOrdenCerrada(true)
        setMensajeListo(`Pagado con Wibo (${ref}): ${formatCurrency(calculoWibo.total)}. La comanda quedó pagada y va a cocina marcada como PAGADA.`)
        setPaso('listo')
      } else {
        showToast(`Pagado con Wibo registrado por ${formatCurrency(calculoWibo.total)}`, 'success')
        setAvisoPaso(`Wibo registrado (${ref}). Falta cobrar en SodaMaster lo que no se pagó con Wibo.`)
        setSeleccionCobro(new Set())
        setModoCobro('completo')
        setPaso('cobro')
      }
    } catch (error: any) {
      await manejarErrorCobro(error)
    } finally {
      setCobrando(false)
    }
  }

  const confirmarCobro = async () => {
    if (cobrando) return
    const motivo = motivoCobroNoConfirmable({ metodo, referencia, efectivoRecibido: efectivoNum, totalAPagar: calculoCobro.totalAPagar, sinCaja: reglaSinCaja })
    if (motivo) return showToast(motivo, 'error')
    if (itemsAPagar.length === 0) return showToast('No hay ítems seleccionados para cobrar', 'error')
    if (!propinaOk) return showToast('La propina no es válida', 'error')
    setCobrando(true)
    setErrorCobro(null)
    try {
      const parcial = modoCobro === 'parcial'
      const ids = new Set(itemsAPagar.map((i) => i.id))
      const cierra = itemsAPagar.length === elegibles.length
      const pago = await crearPagoApi(
        armarPayloadCobro({
          ordenId: comanda.id,
          metodo,
          montoEsperado: calculoCobro.total,
          propina: propinasHabilitadas && calculoCobro.propina > 0 ? propinaInput : null,
          efectivoRecibido: efectivoNum,
          referencia,
          itemOrdenIds: parcial && !cierra ? Array.from(ids) : undefined,
          sinCaja: efectivoSinCaja ? { motivo: caja.motivo } : null,
        }),
      )
      reflejarPago(pago, ids, cierra)
      setEfectivoRecibido('')
      setReferencia('')
      if (efectivoSinCaja) {
        // cada cobro sin caja se confirma por separado; se refresca lo que espera a la próxima caja
        caja.reiniciarConfirmacion()
        void revisarCaja()
      }
      if (cierra) {
        setOrdenCerrada(true)
        const vuelto = Number(pago?.vuelto) || 0
        setMensajeListo(
          `Pago confirmado con ${etiquetaMetodo(metodo)}: ${formatCurrency(calculoCobro.totalAPagar)}` +
            (metodo === 'efectivo' && vuelto > 0 ? ` (vuelto ${formatCurrency(vuelto)})` : '') +
            (efectivoSinCaja ? '. El efectivo quedó SIN CAJA: se sumará a la próxima caja que se abra' : '') +
            '. La comanda quedó pagada; la mesa sigue ocupada hasta liberarla.',
        )
        setPaso('listo')
      } else {
        showToast(`Pago parcial registrado por ${formatCurrency(calculoCobro.totalAPagar)}. Queda el resto por cobrar.`, 'success')
        setAvisoPaso(null)
        setModoCobro('completo')
        setSeleccionCobro(new Set())
      }
    } catch (error: any) {
      await manejarErrorCobro(error)
    } finally {
      setCobrando(false)
    }
  }

  const cerrar = () => {
    if (enviando || cobrando) return
    if (paso === 'listo' || ordenCerrada) return onCerrar({ resultado: 'cobrado', ordenCerrada: true })
    if (enviada) return onCerrar({ resultado: 'pendiente', ordenCerrada: false })
    return onCerrar({ resultado: 'cancelado', ordenCerrada: false })
  }

  const alternarWibo = (id: string) => {
    const base = new Set((seleccionWibo ?? new Set(elegibles.map((i) => i.id))))
    if (base.has(id)) base.delete(id)
    else base.add(id)
    setSeleccionWibo(base)
  }

  const alternarCobro = (id: string) => {
    const base = new Set(seleccionCobro)
    if (base.has(id)) base.delete(id)
    else base.add(id)
    setSeleccionCobro(base)
  }

  const bloqueoCobro =
    cobrando ||
    itemsAPagar.length === 0 ||
    !propinaOk ||
    motivoCobroNoConfirmable({ metodo, referencia, efectivoRecibido: efectivoNum, totalAPagar: calculoCobro.totalAPagar, sinCaja: reglaSinCaja }) !== null

  const avisoRecuperacion = errorCobro && (
    <div role="alert" className="rounded-lg border border-amber-500/50 bg-amber-500/10 p-3 text-sm">
      <p className="flex items-center gap-2 font-semibold text-amber-400">
        <AlertTriangle className="h-4 w-4" aria-hidden="true" />
        La comanda ya fue enviada a cocina, pero el cobro no se registró
      </p>
      <p className="mt-1 text-muted-foreground">{errorCobro}</p>
      <p className="mt-1 text-muted-foreground">
        No se envía de nuevo ni se duplica nada: reintenta el cobro o ciérralo y cóbrala después desde Pagos.
      </p>
    </div>
  )

  return (
    <Dialog open={!pausado} onOpenChange={(abierto) => !abierto && cerrar()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Enviar y Cobrar · {comanda.mesaNombre}</DialogTitle>
          <DialogDescription>
            {paso === 'pregunta' && 'La comanda se envía a cocina y se cobra aquí mismo.'}
            {paso === 'wibo' && 'Registra lo pagado con Wibo. SodaMaster no recibe ese dinero.'}
            {paso === 'cobro' && 'Cobra en SodaMaster: efectivo, transferencia o tarjeta manual.'}
            {paso === 'listo' && 'Listo.'}
          </DialogDescription>
        </DialogHeader>

        {paso === 'pregunta' && (
          <div className="space-y-4">
            <p className="text-lg font-semibold text-foreground">¿Ya fue pagado con Wibo?</p>
            <p className="text-sm text-muted-foreground">
              Total de la comanda: {formatCurrency(calcular(elegibles, null).total)}. Al responder, la comanda se envía a
              cocina y bar.
            </p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Button
                type="button"
                className="h-14 bg-amber-500 font-semibold text-zinc-900 hover:bg-amber-400"
                disabled={enviando}
                onClick={() => responderWibo(true)}
              >
                <Send className="mr-2 h-4 w-4" aria-hidden="true" />
                Sí, ya pagado con Wibo
              </Button>
              <Button type="button" variant="outline" className="h-14 border-border" disabled={enviando} onClick={() => responderWibo(false)}>
                No, cobrar aquí
              </Button>
            </div>
            {enviando && (
              <p role="status" className="text-sm text-muted-foreground">
                Enviando la comanda…
              </p>
            )}
          </div>
        )}

        {paso === 'wibo' && (
          <div className="space-y-4">
            {avisoRecuperacion}
            <fieldset>
              <legend className="mb-2 text-sm font-medium text-foreground">Ítems pagados con Wibo</legend>
              <ul className="space-y-2">
                {elegibles.map((it) => {
                  const marcado = seleccionWibo ? seleccionWibo.has(it.id) : true
                  return (
                    <li key={it.id} className="flex items-center gap-3 rounded-md border border-border p-2">
                      <Checkbox
                        id={`wibo-item-${it.id}`}
                        checked={marcado}
                        onCheckedChange={() => alternarWibo(it.id)}
                        aria-label={`Pagado con Wibo: ${it.cantidad} × ${it.productoNombre}`}
                      />
                      <label htmlFor={`wibo-item-${it.id}`} className="flex-1 text-sm text-foreground">
                        {it.cantidad} × {it.productoNombre}
                      </label>
                      <span className="text-sm text-muted-foreground">{formatCurrency(it.precio * it.cantidad)}</span>
                    </li>
                  )
                })}
              </ul>
              {!wiboEsTodo && (
                <p className="mt-2 text-xs text-muted-foreground" role="note">
                  Los ítems sin marcar se cobran después en SodaMaster.
                </p>
              )}
            </fieldset>
            <div>
              <label htmlFor="enviar-cobrar-wibo-ref" className="mb-1 block text-sm text-muted-foreground">
                Referencia o número de retiro de Wibo (obligatorio)
              </label>
              <Input
                id="enviar-cobrar-wibo-ref"
                type="text"
                maxLength={40}
                autoComplete="off"
                value={referenciaWibo}
                onChange={(e) => setReferenciaWibo(e.target.value.replace(/\s/g, ''))}
                placeholder="Ej.: W-1234"
                className="bg-muted"
              />
              <p className="mt-1 text-xs text-muted-foreground" role="note">
                No entra a la caja ni lleva propina, y queda en el registro de auditoría.
              </p>
            </div>
            <Totales calculo={calculoWibo} propinaVisible={false} />
            <Button type="button" variant="outline" className="w-full border-border" onClick={onAplicarDescuento} disabled={cobrando}>
              <Percent className="mr-2 h-4 w-4" aria-hidden="true" />
              {comanda.descuento > 0 ? 'Editar descuento' : 'Aplicar descuento'}
            </Button>
            <Button
              type="button"
              className="w-full bg-green-700 py-6 text-lg font-bold text-white hover:bg-green-800"
              disabled={cobrando || idsWibo.length === 0 || motivoCobroNoConfirmable({ metodo: 'wibo', referencia: referenciaWibo, efectivoRecibido: 0, totalAPagar: 0 }) !== null}
              onClick={confirmarWibo}
            >
              {cobrando ? 'Registrando…' : errorCobro ? 'Reintentar cobro con Wibo' : 'Registrar pagado con Wibo'}
            </Button>
          </div>
        )}

        {paso === 'cobro' && (
          <div className="space-y-4">
            {avisoPaso && (
              <p role="status" className="rounded-lg border border-border bg-muted p-3 text-sm text-foreground">
                {avisoPaso}
              </p>
            )}
            {avisoRecuperacion}

            <fieldset>
              <legend className="mb-2 text-sm font-medium text-foreground">Qué se cobra</legend>
              <div className="mb-2 grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  variant={modoCobro === 'completo' ? 'default' : 'outline'}
                  aria-pressed={modoCobro === 'completo'}
                  className={cn(modoCobro === 'completo' && 'bg-amber-500 text-zinc-900')}
                  onClick={() => setModoCobro('completo')}
                >
                  Cobrar todo
                </Button>
                <Button
                  type="button"
                  variant={modoCobro === 'parcial' ? 'default' : 'outline'}
                  aria-pressed={modoCobro === 'parcial'}
                  className={cn(modoCobro === 'parcial' && 'bg-amber-500 text-zinc-900')}
                  onClick={() => setModoCobro('parcial')}
                >
                  Elegir ítems
                </Button>
              </div>
              <ul className="space-y-2">
                {elegibles.map((it) => (
                  <li key={it.id} className="flex items-center gap-3 rounded-md border border-border p-2">
                    {modoCobro === 'parcial' ? (
                      <Checkbox
                        id={`cobro-item-${it.id}`}
                        checked={seleccionCobro.has(it.id)}
                        onCheckedChange={() => alternarCobro(it.id)}
                        aria-label={`Cobrar ahora: ${it.cantidad} × ${it.productoNombre}`}
                      />
                    ) : (
                      <Check className="h-4 w-4 text-green-500" aria-hidden="true" />
                    )}
                    <label htmlFor={`cobro-item-${it.id}`} className="flex-1 text-sm text-foreground">
                      {it.cantidad} × {it.productoNombre}
                    </label>
                    <span className="text-sm text-muted-foreground">{formatCurrency(it.precio * it.cantidad)}</span>
                  </li>
                ))}
              </ul>
            </fieldset>

            <Button type="button" variant="outline" className="w-full border-border" onClick={onAplicarDescuento} disabled={cobrando}>
              <Percent className="mr-2 h-4 w-4" aria-hidden="true" />
              {comanda.descuento > 0 ? 'Editar descuento' : 'Aplicar descuento'}
            </Button>

            {propinasHabilitadas && (
              <fieldset>
                <legend className="mb-1 text-sm font-medium text-foreground">Propina</legend>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant={propinaTipo === 'porcentaje' ? 'default' : 'outline'}
                    aria-pressed={propinaTipo === 'porcentaje'}
                    className={cn(propinaTipo === 'porcentaje' && 'bg-amber-500 text-zinc-900')}
                    onClick={() => setPropinaTipo('porcentaje')}
                  >
                    %
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={propinaTipo === 'monto' ? 'default' : 'outline'}
                    aria-pressed={propinaTipo === 'monto'}
                    className={cn(propinaTipo === 'monto' && 'bg-amber-500 text-zinc-900')}
                    onClick={() => setPropinaTipo('monto')}
                  >
                    $
                  </Button>
                  <Input
                    type="text"
                    inputMode="numeric"
                    aria-label={propinaTipo === 'porcentaje' ? 'Propina en porcentaje' : 'Propina en pesos'}
                    value={propinaValor}
                    onChange={(e) => setPropinaValor(e.target.value.replace(/[^\d]/g, ''))}
                    className="w-24 bg-muted text-right"
                  />
                </div>
              </fieldset>
            )}

            <PanelMetodoPago
              idBase="enviar-cobrar"
              metodos={METODOS_COBRO_POS}
              metodo={metodo}
              onMetodo={setMetodo}
              referencia={referencia}
              onReferencia={setReferencia}
              efectivoRecibido={efectivoRecibido}
              onEfectivoRecibido={setEfectivoRecibido}
              totalAPagar={calculoCobro.totalAPagar}
              cajaAbierta={cajaAbierta}
              sinCaja={{
                confirmado: caja.confirmado,
                onConfirmado: caja.setConfirmado,
                motivo: caja.motivo,
                onMotivo: caja.setMotivo,
                pendientes: caja.pendientes,
              }}
            />

            <Totales calculo={calculoCobro} propinaVisible={propinasHabilitadas} />
            <Button
              type="button"
              className="w-full bg-green-700 py-6 text-lg font-bold text-white hover:bg-green-800"
              disabled={bloqueoCobro}
              onClick={confirmarCobro}
            >
              {cobrando ? 'Registrando…' : errorCobro ? 'Reintentar cobro' : 'Confirmar pago'}
            </Button>
          </div>
        )}

        {paso === 'listo' && (
          <div role="status" className="space-y-3 rounded-lg bg-green-500/15 p-4">
            <p className="flex items-center gap-2 text-lg font-semibold text-green-500">
              <Check className="h-5 w-5" aria-hidden="true" />
              Cobro registrado
            </p>
            <p className="text-sm text-foreground">{mensajeListo}</p>
          </div>
        )}

        <DialogFooter className="gap-2 sm:justify-between">
          {paso === 'listo' ? (
            <Button type="button" className="w-full" onClick={cerrar}>
              Cerrar
            </Button>
          ) : (
            <Button type="button" variant="outline" disabled={enviando || cobrando} onClick={cerrar}>
              {enviada ? 'Cobrar después en Pagos' : 'Cancelar'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function Totales({
  calculo,
  propinaVisible,
}: {
  calculo: { subtotal: number; descuento: number; propina: number; total: number; totalAPagar: number }
  propinaVisible: boolean
}) {
  return (
    <dl className="space-y-1 rounded-lg bg-muted p-3 text-sm">
      <div className="flex justify-between">
        <dt className="text-muted-foreground">Subtotal</dt>
        <dd>{formatCurrency(calculo.subtotal)}</dd>
      </div>
      {calculo.descuento > 0 && (
        <div className="flex justify-between text-green-500">
          <dt>Descuento</dt>
          <dd>-{formatCurrency(calculo.descuento)}</dd>
        </div>
      )}
      {propinaVisible && calculo.propina > 0 && (
        <div className="flex justify-between">
          <dt className="text-muted-foreground">Propina</dt>
          <dd>{formatCurrency(calculo.propina)}</dd>
        </div>
      )}
      <div className="flex justify-between border-t border-border pt-1 text-base font-bold text-foreground">
        <dt>Total a pagar</dt>
        <dd>{formatCurrency(calculo.totalAPagar)}</dd>
      </div>
    </dl>
  )
}
