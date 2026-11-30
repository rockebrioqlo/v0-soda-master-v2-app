'use client'

/**
 * Panel de método de pago compartido (sesión 28, W6): lo usan la pantalla de Pagos y el diálogo
 * "Enviar y Cobrar" del POS. Muestra los botones de método, el campo de referencia (transferencia,
 * tarjeta manual y Pagado con Wibo) y el efectivo recibido con su vuelto.
 *
 * Es CONTROLADO: el estado vive en quien lo usa (Pagos lo necesita para la boleta y el total; el diálogo
 * del POS lo crea al abrirse, así que cada cobro parte con el efectivo y sin referencia: F74 no aplica ahí).
 * No decide nada de dinero: el servidor recalcula montos, vuelto y permisos.
 */
import { ArrowLeftRight, CreditCard, DollarSign, Smartphone } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { formatCurrency } from '@/lib/helpers'
import { etiquetaMetodo, type MetodoPago } from '@/lib/metodos-pago'
import { digitosANumero } from '@/lib/cobro-cliente'

interface PanelMetodoPagoProps {
  /** Métodos que se ofrecen, en este orden. */
  metodos: readonly MetodoPago[]
  metodo: MetodoPago
  onMetodo: (m: MetodoPago) => void
  referencia: string
  onReferencia: (valor: string) => void
  /** Solo dígitos (lo que se escribe a la chilena se limpia aquí). */
  efectivoRecibido: string
  onEfectivoRecibido: (digitos: string) => void
  /** Lo que entrega el cliente (total + propina). */
  totalAPagar: number
  /**
   * Estado de la caja: `false` desactiva el efectivo con «Abre la caja» (hasta W6b el servidor lo rechaza con 409);
   * `undefined` o `null` = no se controla o no se sabe (comportamiento de Pagos).
   */
  cajaAbierta?: boolean | null
  /** Prefijo de los `id` de los campos (por defecto `pagos`, el de siempre en Pagos). */
  idBase?: string
}

const ICONOS: Record<string, typeof DollarSign> = {
  efectivo: DollarSign,
  transferencia: ArrowLeftRight,
  wibo: Smartphone,
}

export function PanelMetodoPago({
  metodos,
  metodo,
  onMetodo,
  referencia,
  onReferencia,
  efectivoRecibido,
  onEfectivoRecibido,
  totalAPagar,
  cajaAbierta,
  idBase = 'pagos',
}: PanelMetodoPagoProps) {
  const efectivoNum = digitosANumero(efectivoRecibido)
  const vuelto = efectivoNum - totalAPagar
  const cajaCerrada = cajaAbierta === false

  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        {metodos.map((m) => {
          const Icono = ICONOS[m] ?? CreditCard
          const sinCaja = m === 'efectivo' && cajaCerrada
          return (
            <Button
              key={m}
              type="button"
              variant={metodo === m ? 'default' : 'outline'}
              aria-pressed={metodo === m}
              disabled={sinCaja}
              onClick={() => onMetodo(m)}
              className={cn('flex h-20 flex-col', sinCaja ? 'gap-0.5' : 'gap-2', metodo === m && 'bg-amber-500 text-zinc-900')}
            >
              <Icono className="h-6 w-6" />
              {etiquetaMetodo(m)}
              {sinCaja && <span className="text-xs font-normal">Abre la caja</span>}
            </Button>
          )
        })}
      </div>

      {(metodo === 'transferencia' || metodo === 'tarjeta_manual' || metodo === 'wibo') && (
        <div className="mt-4 space-y-2">
          <label htmlFor={`${idBase}-referencia`} className="mb-1 block text-sm text-muted-foreground">
            {metodo === 'wibo'
              ? 'Referencia o número de retiro de Wibo (obligatorio)'
              : metodo === 'transferencia'
                ? 'N.º de operación (opcional)'
                : 'N.º de voucher (opcional)'}
          </label>
          <Input
            id={`${idBase}-referencia`}
            type="text"
            maxLength={40}
            autoComplete="off"
            value={referencia}
            onChange={(e) => onReferencia(e.target.value.replace(/\s/g, ''))}
            placeholder={metodo === 'wibo' ? 'Ej.: W-1234' : 'Ej.: 458712'}
            className="bg-muted"
          />
          {metodo === 'wibo' && (
            <p className="text-xs text-muted-foreground" role="note">
              SodaMaster no recibe este dinero: no entra a la caja ni lleva propina, y queda en el registro de
              auditoría.
            </p>
          )}
        </div>
      )}

      {metodo === 'efectivo' && (
        <div className="mt-4 space-y-3">
          <div>
            <label htmlFor={`${idBase}-efectivo-recibido`} className="mb-2 block text-sm text-muted-foreground">
              Efectivo recibido
            </label>
            <Input
              id={`${idBase}-efectivo-recibido`}
              // No usamos type="number": en Chile la gente escribe "20.000" con punto de miles y
              // type="number" lo interpreta como 20. Aceptamos texto y nos quedamos solo con los dígitos.
              type="text"
              inputMode="numeric"
              value={efectivoRecibido ? efectivoNum.toLocaleString('es-CL') : ''}
              onChange={(e) => onEfectivoRecibido(e.target.value.replace(/[^\d]/g, ''))}
              placeholder={formatCurrency(totalAPagar).replace('$', '')}
              className="border-border bg-muted text-right text-lg font-semibold"
            />
            <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-6">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onEfectivoRecibido(String(Math.ceil(totalAPagar)))}
                className="text-xs"
              >
                Exacto
              </Button>
              {[1000, 2000, 5000, 10000, 20000].map((d) => (
                <Button
                  key={d}
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => onEfectivoRecibido(String(efectivoNum + d))}
                  className="text-xs"
                >
                  +{(d / 1000).toLocaleString('es-CL')}k
                </Button>
              ))}
            </div>
            {efectivoNum > 0 && (
              <button
                type="button"
                onClick={() => onEfectivoRecibido('')}
                className="mt-1 text-[11px] text-muted-foreground underline"
              >
                limpiar
              </button>
            )}
          </div>
          {/* Sesión 21a (K2, #3): región siempre montada para que un lector anuncie el vuelto o lo que falta. */}
          <div role="status">
            {efectivoNum >= Math.ceil(totalAPagar) && (
              <div className="rounded-lg bg-green-500/20 p-3 text-center">
                <p className="text-sm text-muted-foreground">Vuelto</p>
                <p className="text-3xl font-bold text-green-500">{formatCurrency(Math.max(vuelto, 0))}</p>
              </div>
            )}
            {efectivoRecibido !== '' && efectivoNum > 0 && efectivoNum < Math.ceil(totalAPagar) && (
              <div className="rounded-lg bg-amber-500/15 p-3 text-center text-sm text-amber-400">
                Falta {formatCurrency(Math.ceil(totalAPagar) - efectivoNum)}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  )
}
