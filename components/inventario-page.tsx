'use client'

import { useState, useEffect, useCallback } from 'react'
import { useApp } from '@/lib/app-context'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { cn } from '@/lib/utils'
import {
  formatCurrency,
  formatDecimal,
  formatCostoUnitario,
  factorSugerido,
  UNIDADES_CONSUMO,
  UNIDADES_COMPRA_SUGERIDAS,
} from '@/lib/helpers'
import { errorDeRespuesta } from '@/lib/api-error'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Edit,
  AlertTriangle,
  Package,
  Search,
  RefreshCw,
  Star,
  Plus,
  BookOpen,
  FlaskConical,
  Truck,
  ShoppingBag,
  TrendingUp,
  Trash2,
} from 'lucide-react'
import { RecetaEditorDialog } from '@/components/receta-editor-dialog'
import { ProveedoresTab } from '@/components/proveedores-tab'
import { ComprasTab } from '@/components/compras-tab'
import { MargenesTab } from '@/components/margenes-tab'
import { showToast } from '@/components/toast'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'

interface InventarioRow {
  id: string
  producto_id: string
  producto_nombre: string
  categoria: string
  stock_actual: number
  stock_minimo: number
  unidad_medida: string
  updated_at: string
  precio?: number
  es_ingrediente_especial?: boolean
  costo_adicional?: number
  modo_stock?: string
}

interface InsumoRow {
  id: string
  nombre: string
  categoria: string
  /** Unidad de consumo: en ella se cuenta el stock, se mide la receta y se calcula el costo. */
  unidad_medida: string
  /** Unidad en que se compra (igual a la de consumo si no hay conversión). */
  unidad_compra: string
  /** Unidades de consumo por unidad de compra, por defecto. */
  factor_compra: number
  /** 100 = sin merma; 75 = de lo crudo solo rinde el 75 % procesado. */
  rendimiento_pct: number
  stock_actual: number
  stock_minimo: number
  costo_unitario: number
  tipo?: 'comida' | 'negocio' | 'otro'
}

const CATEGORIAS = [
  { value: 'burgers',         label: 'Burgers' },
  { value: 'entradas',        label: 'Entradas' },
  { value: 'acompañamientos', label: 'Acompañamientos' },
  { value: 'postres',         label: 'Postres' },
  { value: 'cervezas',        label: 'Cervezas' },
  { value: 'jugos_bebidas',   label: 'Jugos y Bebidas' },
  { value: 'tragos',          label: 'Tragos' },
]

const MODO_STOCK_LABEL: Record<string, string> = {
  producto: 'Producto',
  receta: 'Receta',
  producto_y_receta: 'Producto + receta',
}

// Tipos de merma soportados; alineados con /api/mermas. Los marcados
// como ADMIN solo aparecen en el selector si el usuario tiene rol admin.
const MERMA_TIPOS: Array<{ value: string; label: string; adminOnly?: boolean }> = [
  { value: 'accidente', label: 'Accidente / rotura' },
  { value: 'vencido', label: 'Vencido / mal estado' },
  { value: 'consumo_interno', label: 'Consumo interno' },
  { value: 'error_preparacion', label: 'Error de preparación' },
  { value: 'perdida_sin_explicacion', label: 'Pérdida sin explicación', adminOnly: true },
  { value: 'robo', label: 'Robo', adminOnly: true },
]

type EliminarTarget = {
  kind: 'producto' | 'insumo'
  id: string
  nombre: string
  stock_actual: number
  unidad: string
}

export function InventarioPage() {
  const { state } = useApp()
  const usuarioActual = state.usuarioActual
  const esAdmin =
    usuarioActual?.rol === 'admin' || usuarioActual?.rol === 'administrador'

  const [mainTab, setMainTab] = useState<
    'productos' | 'insumos' | 'proveedores' | 'compras' | 'margenes'
  >('productos')
  const [items, setItems]               = useState<InventarioRow[]>([])
  const [insumos, setInsumos]           = useState<InsumoRow[]>([])
  const [loading, setLoading]           = useState(true)
  const [loadingInsumos, setLoadingInsumos] = useState(false)
  const [seedingRecetas, setSeedingRecetas] = useState(false)
  const [recetaProducto, setRecetaProducto] = useState<{ id: string; nombre: string } | null>(null)
  // Resumen { producto_id -> {base, opcionales, extras, total} } para
  // pintar el conteo de ingredientes directo en la tabla y que el
  // dueño sepa cuáles productos ya tienen receta configurada.
  const [resumenRecetas, setResumenRecetas] = useState<
    Record<string, { base: number; opcionales: number; extras: number; total: number }>
  >({})
  const [showInsumoDialog, setShowInsumoDialog] = useState(false)
  const [editingInsumo, setEditingInsumo] = useState<InsumoRow | null>(null)
  const [eliminarTarget, setEliminarTarget] = useState<EliminarTarget | null>(null)
  const [eliminarMotivo, setEliminarMotivo] = useState<'merma' | 'correccion_admin'>('merma')
  const [eliminarTipoMerma, setEliminarTipoMerma] = useState<string>('accidente')
  const [eliminarDescripcion, setEliminarDescripcion] = useState('')
  const [eliminando, setEliminando] = useState(false)
  const [insumoForm, setInsumoForm] = useState({
    nombre: '',
    categoria: 'insumos',
    unidad_medida: 'unidad',
    unidad_compra: 'unidad',
    factor_compra: '1',
    rendimiento_pct: '100',
    stock_actual: '0',
    stock_minimo: '0',
    costo_unitario: '0',
    tipo: 'comida' as 'comida' | 'negocio' | 'otro',
  })
  // Ajuste manual de stock de un insumo (conteo físico): deja un movimiento `ajuste`.
  const [ajusteTarget, setAjusteTarget] = useState<InsumoRow | null>(null)
  const [ajusteStock, setAjusteStock] = useState('')
  const [ajusteMotivo, setAjusteMotivo] = useState('')
  const [ajustando, setAjustando] = useState(false)
  const [filtroTipoInsumo, setFiltroTipoInsumo] = useState<'all' | 'comida' | 'negocio' | 'otro'>(
    'all',
  )
  const [searchTerm, setSearchTerm]     = useState('')
  const [catFilter, setCatFilter]       = useState('all')
  const [showDialog, setShowDialog]     = useState(false)
  const [editing, setEditing]           = useState<InventarioRow | null>(null)
  const [saving, setSaving]             = useState(false)
  const [formData, setFormData]         = useState({
    stock_actual: '',
    stock_minimo: '',
    unidad_medida: 'unidad',
    es_ingrediente_especial: false,
    costo_adicional: '0',
  })

  const loadInventario = useCallback(async () => {
    setLoading(true)
    try {
      // Cargamos en paralelo el inventario y el resumen de recetas. El
      // resumen es opcional: si falla seguimos mostrando la tabla
      // normal sin el indicador de ingredientes.
      const [resInv, resResumen] = await Promise.all([
        fetch('/api/inventario'),
        fetch('/api/recetas?resumen=true').catch(() => null),
      ])
      if (resInv.ok) {
        const data = await resInv.json()
        setItems(Array.isArray(data) ? data : [])
      } else {
        showToast('Error al cargar inventario', 'error')
      }
      if (resResumen && resResumen.ok) {
        try {
          const r = await resResumen.json()
          if (r && typeof r === 'object') setResumenRecetas(r)
        } catch {
          /* ignore */
        }
      }
    } catch {
      showToast('Error de conexión', 'error')
    } finally {
      setLoading(false)
    }
  }, [])

  const loadInsumos = useCallback(async () => {
    setLoadingInsumos(true)
    try {
      const res = await fetch('/api/ingredientes')
      if (res.ok) {
        const data = await res.json()
        setInsumos(Array.isArray(data) ? data : [])
      }
    } catch {
      showToast('Error al cargar insumos', 'error')
    } finally {
      setLoadingInsumos(false)
    }
  }, [])

  useEffect(() => { loadInventario() }, [loadInventario])
  useEffect(() => {
    if (mainTab === 'insumos') loadInsumos()
  }, [mainTab, loadInsumos])

  const handleSeedRecetas = async () => {
    setSeedingRecetas(true)
    try {
      const res = await fetch('/api/seed-recetas', { method: 'POST' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Error en seed')
      showToast(`Recetas: ${data.recetas}, insumos: ${data.insumos}`, 'success')
      await loadInventario()
      await loadInsumos()
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Error', 'error')
    } finally {
      setSeedingRecetas(false)
    }
  }

  const handleSaveInsumo = async () => {
    const factor = Number(insumoForm.factor_compra)
    const rendimiento = Number(insumoForm.rendimiento_pct)
    const base = {
      nombre: insumoForm.nombre.trim(),
      categoria: insumoForm.categoria,
      unidad_medida: insumoForm.unidad_medida,
      unidad_compra: insumoForm.unidad_compra.trim() || null,
      factor_compra: factor,
      rendimiento_pct: rendimiento,
      stock_minimo: Number(insumoForm.stock_minimo) || 0,
      costo_unitario: Number(insumoForm.costo_unitario) || 0,
      tipo: insumoForm.tipo,
    }
    // El stock solo se fija al crear (stock inicial); después se ajusta con "Ajustar stock".
    const payload = editingInsumo ? base : { ...base, stock_actual: Number(insumoForm.stock_actual) || 0 }
    if (!base.nombre) {
      showToast('Nombre requerido', 'error')
      return
    }
    if (!(factor > 0)) {
      showToast('El factor debe ser mayor que 0', 'error')
      return
    }
    if (!(rendimiento >= 1 && rendimiento <= 300)) {
      showToast('El rendimiento debe estar entre 1 y 300 %', 'error')
      return
    }
    try {
      const res = editingInsumo
        ? await fetch(`/api/ingredientes/${editingInsumo.id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          })
        : await fetch('/api/ingredientes', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          })
      if (!res.ok) throw await errorDeRespuesta(res, 'Error al guardar el insumo')
      showToast(editingInsumo ? 'Insumo actualizado' : 'Insumo creado', 'success')
      setShowInsumoDialog(false)
      setEditingInsumo(null)
      await loadInsumos()
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Error al guardar insumo', 'error')
    }
  }

  const handleAjustarStock = async () => {
    if (!ajusteTarget) return
    const nuevo = Number(ajusteStock)
    if (ajusteStock.trim() === '' || !Number.isFinite(nuevo) || nuevo < 0) {
      showToast('Indica el stock contado (0 o más)', 'error')
      return
    }
    if (ajusteMotivo.trim().length < 3) {
      showToast('Indica el motivo del ajuste (mínimo 3 caracteres)', 'error')
      return
    }
    setAjustando(true)
    try {
      const res = await fetch(`/api/ingredientes/${ajusteTarget.id}/ajuste`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stock_nuevo: nuevo, motivo: ajusteMotivo.trim() }),
      })
      if (!res.ok) throw await errorDeRespuesta(res, 'No se pudo ajustar el stock')
      showToast('Stock ajustado y registrado en movimientos', 'success')
      setAjusteTarget(null)
      setShowInsumoDialog(false)
      setEditingInsumo(null)
      await loadInsumos()
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'No se pudo ajustar el stock', 'error')
    } finally {
      setAjustando(false)
    }
  }

  const filtered = items.filter(item => {
    const matchSearch = item.producto_nombre.toLowerCase().includes(searchTerm.toLowerCase())
    const matchCat    = catFilter === 'all' || item.categoria === catFilter
    return matchSearch && matchCat
  })

  const stockBajoCount = items.filter(i => i.stock_actual <= i.stock_minimo && i.stock_actual >= 0).length

  const handleEdit = (item: InventarioRow) => {
    setEditing(item)
    setFormData({
      stock_actual:  item.stock_actual.toString(),
      stock_minimo:  item.stock_minimo.toString(),
      unidad_medida: item.unidad_medida || 'unidad',
      es_ingrediente_especial: !!item.es_ingrediente_especial,
      costo_adicional: ((item.costo_adicional ?? 0) || 0).toString(),
    })
    setShowDialog(true)
  }

  const handleSave = async () => {
    if (!editing) return
    const stock_actual = parseInt(formData.stock_actual)
    const stock_minimo = parseInt(formData.stock_minimo)
    if (isNaN(stock_actual) || stock_actual < 0) {
      showToast('Stock actual debe ser un número mayor o igual a 0', 'error')
      return
    }
    if (isNaN(stock_minimo) || stock_minimo < 0) {
      showToast('Stock mínimo debe ser un número mayor o igual a 0', 'error')
      return
    }
    const costoAdicional = formData.es_ingrediente_especial
      ? Number(formData.costo_adicional)
      : 0
    if (formData.es_ingrediente_especial && (!Number.isFinite(costoAdicional) || costoAdicional < 0)) {
      showToast('Costo adicional debe ser un número mayor o igual a 0', 'error')
      return
    }
    const unidadMedida = formData.unidad_medida.trim()
    if (!unidadMedida) {
      showToast('Unidad de medida requerida', 'error')
      return
    }
    setSaving(true)
    try {
      const [inventarioRes, productoRes] = await Promise.all([
        fetch('/api/inventario', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            producto_id:  editing.producto_id,
            stock_actual,
            stock_minimo,
            unidad_medida: unidadMedida,
          }),
        }),
        fetch(`/api/productos/${editing.producto_id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            es_ingrediente_especial: formData.es_ingrediente_especial,
            costo_adicional: costoAdicional,
          }),
        }),
      ])
      if (inventarioRes.ok && productoRes.ok) {
        showToast(`${editing.producto_nombre} actualizado`, 'success')
        setShowDialog(false)
        await loadInventario()
      } else {
        showToast('Error al guardar', 'error')
      }
    } catch {
      showToast('Error de conexión', 'error')
    } finally {
      setSaving(false)
    }
  }

  const stockColor = (item: InventarioRow) => {
    if (item.stock_actual === 0)                      return 'text-red-500 font-bold'
    if (item.stock_actual <= item.stock_minimo)       return 'text-orange-500 font-semibold'
    return 'text-foreground'
  }

  // ── Eliminar producto / insumo con motivo ──────────────────────────
  const abrirEliminar = (target: EliminarTarget) => {
    setEliminarTarget(target)
    setEliminarMotivo('merma')
    setEliminarTipoMerma('accidente')
    setEliminarDescripcion('')
  }

  const cerrarEliminar = () => {
    if (eliminando) return
    setEliminarTarget(null)
  }

  const handleConfirmarEliminar = async () => {
    if (!eliminarTarget) return
    if (!usuarioActual?.id) {
      showToast('Sesión inválida: inicia sesión nuevamente', 'error')
      return
    }
    if (eliminarMotivo === 'correccion_admin' && !esAdmin) {
      showToast('Solo el administrador puede hacer correcciones administrativas', 'error')
      return
    }
    if (eliminarMotivo === 'merma' && eliminarDescripcion.trim().length < 3) {
      showToast('Describe brevemente el motivo de la merma', 'error')
      return
    }
    const url =
      eliminarTarget.kind === 'producto'
        ? `/api/productos/${eliminarTarget.id}`
        : `/api/ingredientes/${eliminarTarget.id}`
    const payload: Record<string, unknown> = {
      motivo: eliminarMotivo,
    }
    if (eliminarMotivo === 'merma') {
      payload.motivo_merma = eliminarTipoMerma
      payload.descripcion = eliminarDescripcion.trim()
      payload.cantidad = eliminarTarget.stock_actual
    } else if (eliminarDescripcion.trim()) {
      payload.descripcion = eliminarDescripcion.trim()
    }
    setEliminando(true)
    try {
      const res = await fetch(url, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(data?.error || 'No se pudo eliminar')
      }
      showToast(
        eliminarTarget.kind === 'producto' ? 'Producto eliminado' : 'Insumo eliminado',
        'success',
      )
      setEliminarTarget(null)
      if (eliminarTarget.kind === 'producto') {
        await loadInventario()
      } else {
        await loadInsumos()
      }
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Error al eliminar', 'error')
    } finally {
      setEliminando(false)
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Inventario</h1>
          {stockBajoCount > 0 && (
            <p className="mt-1 flex items-center gap-2 text-sm text-orange-500">
              <AlertTriangle className="h-4 w-4" />
              {stockBajoCount} {stockBajoCount === 1 ? 'producto' : 'productos'} con stock bajo
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {esAdmin && (
          <Button
            variant="outline"
            onClick={handleSeedRecetas}
            disabled={seedingRecetas}
            className="border-border"
          >
            <BookOpen className={cn('mr-2 h-4 w-4', seedingRecetas && 'animate-spin')} />
            {seedingRecetas ? 'Generando...' : 'Generar recetas base'}
          </Button>
          )}
          <Button
            variant="outline"
            onClick={() => {
              loadInventario()
              if (mainTab === 'insumos') loadInsumos()
            }}
            disabled={loading || loadingInsumos}
            className="border-border"
          >
            <RefreshCw className={cn('mr-2 h-4 w-4', (loading || loadingInsumos) && 'animate-spin')} />
            Refrescar
          </Button>
        </div>
      </div>

      <Tabs
        value={mainTab}
        onValueChange={(v) =>
          setMainTab(v as 'productos' | 'insumos' | 'proveedores' | 'compras' | 'margenes')
        }
      >
        <TabsList className="flex flex-wrap">
          <TabsTrigger value="productos" className="gap-2">
            <Package className="h-4 w-4" /> Productos
          </TabsTrigger>
          <TabsTrigger value="insumos" className="gap-2">
            <FlaskConical className="h-4 w-4" /> Insumos
          </TabsTrigger>
          {/* Sesión 29: Inventario es un tick, pero proveedores (datos personales), compras y márgenes (costos)
              siguen solo para el admin (el servidor responde 403 a los demás). */}
          {esAdmin && (
            <>
              <TabsTrigger value="proveedores" className="gap-2">
                <Truck className="h-4 w-4" /> Proveedores
              </TabsTrigger>
              <TabsTrigger value="compras" className="gap-2">
                <ShoppingBag className="h-4 w-4" /> Compras
              </TabsTrigger>
              <TabsTrigger value="margenes" className="gap-2">
                <TrendingUp className="h-4 w-4" /> Márgenes
              </TabsTrigger>
            </>
          )}
        </TabsList>

        <TabsContent value="productos" className="mt-4 space-y-6">
      {/* Filters */}
      <div className="flex flex-col gap-4 sm:flex-row">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input aria-label="Buscar productos"
            value={searchTerm}
            onChange={e => setSearchTerm(e.target.value)}
            placeholder="Buscar productos..."
            className="border-border bg-muted pl-10"
          />
        </div>
        <Select value={catFilter} onValueChange={setCatFilter}>
          <SelectTrigger aria-label="Filtrar por categoría" className="w-full border-border bg-muted sm:w-52">
            <SelectValue placeholder="Todas las categorías" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todas las categorías</SelectItem>
            {CATEGORIAS.map(c => (
              <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Card className="border-border bg-card">
          <CardContent className="p-4 text-center">
            <p className="text-2xl font-bold text-foreground">{items.length}</p>
            <p className="text-xs text-muted-foreground">Total productos</p>
          </CardContent>
        </Card>
        <Card className="border-border bg-card">
          <CardContent className="p-4 text-center">
            <p className="text-2xl font-bold text-green-500">
              {items.filter(i => i.stock_actual > i.stock_minimo).length}
            </p>
            <p className="text-xs text-muted-foreground">Stock OK</p>
          </CardContent>
        </Card>
        <Card className="border-border bg-card">
          <CardContent className="p-4 text-center">
            <p className="text-2xl font-bold text-orange-500">{stockBajoCount}</p>
            <p className="text-xs text-muted-foreground">Stock bajo</p>
          </CardContent>
        </Card>
        <Card className="border-border bg-card">
          <CardContent className="p-4 text-center">
            <p className="text-2xl font-bold text-red-500">
              {items.filter(i => i.stock_actual === 0).length}
            </p>
            <p className="text-xs text-muted-foreground">Sin stock</p>
          </CardContent>
        </Card>
      </div>

      {/* Table */}
      <Card className="border-border bg-card">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-foreground">
            <Package className="h-5 w-5 text-amber-500" />
            Productos y Stock ({filtered.length})
          </CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex items-center justify-center py-12 text-muted-foreground">
              <RefreshCw className="mr-2 h-5 w-5 animate-spin" />
              Cargando inventario desde base de datos...
            </div>
          ) : filtered.length === 0 ? (
            <div className="py-12 text-center text-muted-foreground">
              {items.length === 0
                ? 'No hay productos en la base de datos. Ejecuta el seed primero.'
                : 'No hay resultados para este filtro.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="border-border">
                    <TableHead className="text-muted-foreground">Producto</TableHead>
                    <TableHead className="text-muted-foreground">Categoría</TableHead>
                    <TableHead className="text-muted-foreground">Ingredientes</TableHead>
                    <TableHead className="text-muted-foreground">Modo stock</TableHead>
                    <TableHead className="text-right text-muted-foreground">Stock</TableHead>
                    <TableHead className="text-center text-muted-foreground">Estado</TableHead>
                    <TableHead className="text-right text-muted-foreground">Acciones</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map(item => (
                    <TableRow
                      key={item.id}
                      className={cn(
                        'border-border',
                        item.stock_actual === 0 && 'bg-red-500/10',
                        item.stock_actual > 0 && item.stock_actual <= item.stock_minimo && 'bg-orange-500/10',
                      )}
                    >
                      <TableCell className="font-medium text-foreground">
                        <div className="flex items-center gap-2">
                          <span>{item.producto_nombre}</span>
                          {item.es_ingrediente_especial && (
                            <Badge
                              variant="outline"
                              className="border-amber-500/40 bg-amber-500/10 text-amber-500"
                              title={`Ingrediente especial${item.costo_adicional ? ` +${formatCurrency(item.costo_adicional)}` : ''}`}
                            >
                              <Star className="mr-1 h-3 w-3" />
                              Especial
                              {item.costo_adicional ? ` +${formatCurrency(item.costo_adicional)}` : ''}
                            </Badge>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="border-border text-xs capitalize">
                          {item.categoria?.replace('_', ' ')}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        {(() => {
                          const r = resumenRecetas[item.producto_id]
                          if (!r || r.total === 0) {
                            return (
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-7 gap-1 border-amber-500/40 text-xs text-amber-400 hover:bg-amber-500/10"
                                onClick={() =>
                                  setRecetaProducto({
                                    id: item.producto_id,
                                    nombre: item.producto_nombre,
                                  })
                                }
                              >
                                <Plus className="h-3 w-3" />
                                Definir ingredientes
                              </Button>
                            )
                          }
                          return (
                            <button
                              type="button"
                              onClick={() =>
                                setRecetaProducto({
                                  id: item.producto_id,
                                  nombre: item.producto_nombre,
                                })
                              }
                              className="flex items-center gap-1 text-xs hover:underline"
                              title="Editar ingredientes"
                            >
                              <Badge className="bg-emerald-500/15 text-emerald-400">
                                {r.base} base
                              </Badge>
                              {r.opcionales > 0 && (
                                <Badge className="bg-sky-500/15 text-sky-400">
                                  {r.opcionales} opc.
                                </Badge>
                              )}
                              {r.extras > 0 && (
                                <Badge className="bg-amber-500/15 text-amber-400">
                                  {r.extras} extras
                                </Badge>
                              )}
                            </button>
                          )
                        })()}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {MODO_STOCK_LABEL[item.modo_stock || 'producto'] || item.modo_stock}
                      </TableCell>
                      <TableCell className={cn('text-right', stockColor(item))}>
                        {item.stock_actual}
                        <span className="ml-1 text-xs text-muted-foreground">
                          /{item.stock_minimo} mín
                        </span>
                      </TableCell>
                      <TableCell className="text-center">
                        {item.stock_actual === 0 ? (
                          <Badge className="bg-red-700 text-white">Sin stock</Badge>
                        ) : item.stock_actual <= item.stock_minimo ? (
                          <Badge className="bg-orange-500 text-zinc-950">Stock bajo</Badge>
                        ) : (
                          <Badge className="bg-green-700 text-white">OK</Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1">
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-8 gap-1 text-xs"
                            title="Configurar ingredientes y crear variantes"
                            onClick={() =>
                              setRecetaProducto({
                                id: item.producto_id,
                                nombre: item.producto_nombre,
                              })
                            }
                          >
                            <BookOpen className="h-3.5 w-3.5" />
                            <span className="hidden md:inline">Receta</span>
                          </Button>
                          <Button variant="ghost" size="icon" onClick={() => handleEdit(item)} title="Editar stock">
                            <Edit className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            title="Eliminar producto"
                            className="text-red-500 hover:bg-red-500/10 hover:text-red-500"
                            onClick={() =>
                              abrirEliminar({
                                kind: 'producto',
                                id: item.producto_id,
                                nombre: item.producto_nombre,
                                stock_actual: Number(item.stock_actual) || 0,
                                unidad: item.unidad_medida || 'unidad',
                              })
                            }
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
        </TabsContent>

        <TabsContent value="insumos" className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Select
              value={filtroTipoInsumo}
              onValueChange={(v) =>
                setFiltroTipoInsumo(v as 'all' | 'comida' | 'negocio' | 'otro')
              }
            >
              <SelectTrigger aria-label="Filtrar por tipo de insumo" className="w-52">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos los insumos</SelectItem>
                <SelectItem value="comida">Para comida</SelectItem>
                <SelectItem value="negocio">Para el negocio</SelectItem>
                <SelectItem value="otro">Otros</SelectItem>
              </SelectContent>
            </Select>
            <Button
              onClick={() => {
                setEditingInsumo(null)
                setInsumoForm({
                  nombre: '',
                  categoria: 'insumos',
                  unidad_medida: 'unidad',
                  unidad_compra: 'unidad',
                  factor_compra: '1',
                  rendimiento_pct: '100',
                  stock_actual: '0',
                  stock_minimo: '0',
                  costo_unitario: '0',
                  tipo: 'comida',
                })
                setShowInsumoDialog(true)
              }}
            >
              <Plus className="mr-2 h-4 w-4" /> Nuevo insumo
            </Button>
          </div>
          <Card className="border-border bg-card">
            <CardContent className="p-0">
              {loadingInsumos ? (
                <p className="p-8 text-center text-muted-foreground">Cargando insumos...</p>
              ) : insumos.length === 0 ? (
                <p className="p-8 text-center text-muted-foreground">
                  No hay insumos. Usa &quot;Generar recetas base&quot; o crea uno manualmente.
                </p>
              ) : (
                (() => {
                  const filtrados = insumos.filter((ing) =>
                    filtroTipoInsumo === 'all' ? true : (ing.tipo || 'comida') === filtroTipoInsumo,
                  )
                  return (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Insumo</TableHead>
                          <TableHead>Tipo</TableHead>
                          <TableHead>Categoría</TableHead>
                          <TableHead>Consumo</TableHead>
                          <TableHead>Compra</TableHead>
                          <TableHead className="text-right">Rend.</TableHead>
                          <TableHead className="text-right">Stock</TableHead>
                          <TableHead className="text-right">Mín.</TableHead>
                          <TableHead className="text-right">Costo / unidad</TableHead>
                          <TableHead className="text-right">Acciones</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {filtrados.map((ing) => (
                          <TableRow key={ing.id}>
                            <TableCell className="font-medium">{ing.nombre}</TableCell>
                            <TableCell>
                              <Badge variant="outline" className="text-xs capitalize">
                                {ing.tipo || 'comida'}
                              </Badge>
                            </TableCell>
                            <TableCell>{ing.categoria}</TableCell>
                            <TableCell>{ing.unidad_medida}</TableCell>
                            <TableCell className="text-muted-foreground">
                              {ing.unidad_compra !== ing.unidad_medida || ing.factor_compra !== 1
                                ? `${ing.unidad_compra} × ${formatDecimal(ing.factor_compra, 4)}`
                                : '—'}
                            </TableCell>
                            <TableCell className="text-right text-muted-foreground">
                              {ing.rendimiento_pct !== 100 ? `${formatDecimal(ing.rendimiento_pct, 2)} %` : '—'}
                            </TableCell>
                            <TableCell className="text-right">{formatDecimal(ing.stock_actual, 3)}</TableCell>
                            <TableCell className="text-right text-muted-foreground">
                              {formatDecimal(ing.stock_minimo, 3)}
                            </TableCell>
                            <TableCell className="text-right text-muted-foreground">
                              {formatCostoUnitario(ing.costo_unitario)}
                              <span className="text-xs"> / {ing.unidad_medida}</span>
                            </TableCell>
                            <TableCell className="text-right">
                              <div className="flex justify-end gap-1">
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  title="Editar insumo"
                                  onClick={() => {
                                    setEditingInsumo(ing)
                                    setInsumoForm({
                                      nombre: ing.nombre,
                                      categoria: ing.categoria,
                                      unidad_medida: ing.unidad_medida,
                                      unidad_compra: ing.unidad_compra,
                                      factor_compra: String(ing.factor_compra),
                                      rendimiento_pct: String(ing.rendimiento_pct),
                                      stock_actual: String(ing.stock_actual),
                                      stock_minimo: String(ing.stock_minimo),
                                      costo_unitario: String(ing.costo_unitario),
                                      tipo: ing.tipo || 'comida',
                                    })
                                    setShowInsumoDialog(true)
                                  }}
                                >
                                  <Edit className="h-4 w-4" />
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  title="Eliminar insumo"
                                  className="text-red-500 hover:bg-red-500/10 hover:text-red-500"
                                  onClick={() =>
                                    abrirEliminar({
                                      kind: 'insumo',
                                      id: ing.id,
                                      nombre: ing.nombre,
                                      stock_actual: Number(ing.stock_actual) || 0,
                                      unidad: ing.unidad_medida || 'unidad',
                                    })
                                  }
                                >
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              </div>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  )
                })()
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {esAdmin && (
          <>
            <TabsContent value="proveedores" className="mt-4">
              <ProveedoresTab />
            </TabsContent>

            <TabsContent value="compras" className="mt-4">
              <ComprasTab />
            </TabsContent>

            <TabsContent value="margenes" className="mt-4">
              <MargenesTab />
            </TabsContent>
          </>
        )}
      </Tabs>

      {recetaProducto && (
        <RecetaEditorDialog
          open={!!recetaProducto}
          onOpenChange={(o) => !o && setRecetaProducto(null)}
          productoId={recetaProducto.id}
          productoNombre={recetaProducto.nombre}
          onSaved={loadInventario}
          onClonado={loadInventario}
        />
      )}

      <Dialog open={showInsumoDialog} onOpenChange={setShowInsumoDialog}>
        <DialogContent className="border-border bg-card">
          <DialogHeader>
            <DialogTitle>{editingInsumo ? 'Editar insumo' : 'Nuevo insumo'}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-3 py-2">
            <Input aria-label="Nombre"
              placeholder="Nombre"
              value={insumoForm.nombre}
              onChange={(e) => setInsumoForm({ ...insumoForm, nombre: e.target.value })}
            />
            <div className="grid grid-cols-2 gap-2">
              <Select
                value={insumoForm.tipo}
                onValueChange={(v) =>
                  setInsumoForm({ ...insumoForm, tipo: v as 'comida' | 'negocio' | 'otro' })
                }
              >
                <SelectTrigger aria-label="Tipo de insumo">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="comida">Comida (entra en receta)</SelectItem>
                  <SelectItem value="negocio">
                    Negocio (limpieza, empaque, papelería)
                  </SelectItem>
                  <SelectItem value="otro">Otro</SelectItem>
                </SelectContent>
              </Select>
              <Input aria-label="Categoría"
                placeholder="Categoría"
                value={insumoForm.categoria}
                onChange={(e) => setInsumoForm({ ...insumoForm, categoria: e.target.value })}
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="inventario-unidad-de-consumo-stock" className="text-xs text-muted-foreground">
                  Unidad de consumo (stock y recetas)
                </label>
                <Select
                  value={insumoForm.unidad_medida}
                  onValueChange={(v) => {
                    const sug = factorSugerido(insumoForm.unidad_compra, v)
                    setInsumoForm({
                      ...insumoForm,
                      unidad_medida: v,
                      ...(sug !== null ? { factor_compra: String(sug) } : {}),
                    })
                  }}
                >
                  <SelectTrigger id="inventario-unidad-de-consumo-stock">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Array.from(new Set<string>([...UNIDADES_CONSUMO, insumoForm.unidad_medida])).map((u) => (
                      <SelectItem key={u} value={u}>
                        {u}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label htmlFor="inventario-se-compra-en" className="text-xs text-muted-foreground">Se compra en</label>
                <Input id="inventario-se-compra-en"
                  list="unidades-compra"
                  placeholder="paquete, caja, kg…"
                  value={insumoForm.unidad_compra}
                  onChange={(e) => {
                    const sug = factorSugerido(e.target.value, insumoForm.unidad_medida)
                    setInsumoForm({
                      ...insumoForm,
                      unidad_compra: e.target.value,
                      ...(sug !== null ? { factor_compra: String(sug) } : {}),
                    })
                  }}
                />
                <datalist id="unidades-compra">
                  {UNIDADES_COMPRA_SUGERIDAS.map((u) => (
                    <option key={u} value={u} />
                  ))}
                </datalist>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="inventario-por-factor" className="text-xs text-muted-foreground">
                  {insumoForm.unidad_medida} por {insumoForm.unidad_compra || 'unidad de compra'} (factor)
                </label>
                <Input id="inventario-por-factor"
                  type="number"
                  min="0"
                  step="0.0001"
                  value={insumoForm.factor_compra}
                  onChange={(e) => setInsumoForm({ ...insumoForm, factor_compra: e.target.value })}
                />
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  Se propone en cada compra y se puede corregir con lo que realmente trajo.
                </p>
              </div>
              <div>
                <label htmlFor="inventario-rendimiento" className="text-xs text-muted-foreground">Rendimiento (%)</label>
                <Input id="inventario-rendimiento"
                  type="number"
                  min="1"
                  max="300"
                  step="0.01"
                  value={insumoForm.rendimiento_pct}
                  onChange={(e) => setInsumoForm({ ...insumoForm, rendimiento_pct: e.target.value })}
                />
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  100 = sin merma. Con 75, una receta de 150 descuenta 200 del stock.
                </p>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {editingInsumo ? (
                <div className="flex flex-col justify-end">
                  <span className="text-xs text-muted-foreground">Stock actual</span>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-medium">
                      {formatDecimal(editingInsumo.stock_actual, 3)} {editingInsumo.unidad_medida}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setAjusteTarget(editingInsumo)
                        setAjusteStock(String(editingInsumo.stock_actual))
                        setAjusteMotivo('')
                      }}
                    >
                      Ajustar
                    </Button>
                  </div>
                </div>
              ) : (
                <div>
                  <label htmlFor="inventario-stock-inicial" className="text-xs text-muted-foreground">Stock inicial</label>
                  <Input id="inventario-stock-inicial"
                    type="number"
                    min="0"
                    step="0.001"
                    value={insumoForm.stock_actual}
                    onChange={(e) => setInsumoForm({ ...insumoForm, stock_actual: e.target.value })}
                  />
                </div>
              )}
              <div>
                <label htmlFor="inventario-minimo" className="text-xs text-muted-foreground">Mínimo</label>
                <Input id="inventario-minimo"
                  type="number"
                  min="0"
                  step="0.001"
                  value={insumoForm.stock_minimo}
                  onChange={(e) => setInsumoForm({ ...insumoForm, stock_minimo: e.target.value })}
                />
              </div>
              <div>
                <label htmlFor="inventario-costo-por" className="text-xs text-muted-foreground">
                  Costo por {insumoForm.unidad_medida}
                </label>
                <Input id="inventario-costo-por"
                  type="number"
                  min="0"
                  step="0.0001"
                  value={insumoForm.costo_unitario}
                  onChange={(e) => setInsumoForm({ ...insumoForm, costo_unitario: e.target.value })}
                />
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowInsumoDialog(false)}>
              Cancelar
            </Button>
            <Button onClick={handleSaveInsumo}>Guardar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Ajuste manual de stock de un insumo (deja un movimiento `ajuste`) */}
      <Dialog open={!!ajusteTarget} onOpenChange={(o) => !o && setAjusteTarget(null)}>
        <DialogContent className="border-border bg-card">
          <DialogHeader>
            <DialogTitle>Ajustar stock: {ajusteTarget?.nombre}</DialogTitle>
            <DialogDescription>
              Stock contado en {ajusteTarget?.unidad_medida}. Queda registrado en movimientos con tu
              nombre y el motivo.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 py-2">
            <div>
              <label htmlFor="inventario-stock-actual" className="text-xs text-muted-foreground">
                Stock actual: {formatDecimal(ajusteTarget?.stock_actual ?? 0, 3)} {ajusteTarget?.unidad_medida}
              </label>
              <Input id="inventario-stock-actual"
                type="number"
                min="0"
                step="0.001"
                placeholder="Stock contado"
                value={ajusteStock}
                onChange={(e) => setAjusteStock(e.target.value)}
              />
            </div>
            <Input aria-label="Motivo del ajuste de stock"
              placeholder="Motivo (conteo físico, corrección…)"
              value={ajusteMotivo}
              onChange={(e) => setAjusteMotivo(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAjusteTarget(null)} disabled={ajustando}>
              Cancelar
            </Button>
            <Button onClick={handleAjustarStock} disabled={ajustando}>
              {ajustando ? 'Guardando...' : 'Ajustar stock'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit stock dialog */}
      <Dialog open={showDialog} onOpenChange={setShowDialog}>
        <DialogContent className="border-border bg-card">
          <DialogHeader>
            <DialogTitle className="text-foreground">
              Actualizar stock — {editing?.producto_nombre}
            </DialogTitle>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <label htmlFor="inventario-stock-actual-2" className="text-sm text-muted-foreground">Stock actual</label>
                <Input id="inventario-stock-actual-2"
                  type="number"
                  min="0"
                  value={formData.stock_actual}
                  onChange={e => setFormData({ ...formData, stock_actual: e.target.value })}
                  className="border-border bg-muted"
                />
              </div>
              <div className="space-y-2">
                <label htmlFor="inventario-stock-minimo" className="text-sm text-muted-foreground">Stock mínimo</label>
                <Input id="inventario-stock-minimo"
                  type="number"
                  min="0"
                  value={formData.stock_minimo}
                  onChange={e => setFormData({ ...formData, stock_minimo: e.target.value })}
                  className="border-border bg-muted"
                />
              </div>
            </div>
            <div className="space-y-2">
              <label htmlFor="inventario-unidad-de-medida" className="text-sm text-muted-foreground">Unidad de medida</label>
              <Input id="inventario-unidad-de-medida"
                value={formData.unidad_medida}
                onChange={e => setFormData({ ...formData, unidad_medida: e.target.value })}
                placeholder="unidad, kg, litros..."
                className="border-border bg-muted"
              />
            </div>

            <div className="space-y-3 rounded-lg border border-border bg-muted/40 p-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Star className="h-4 w-4 text-amber-500" />
                  <label htmlFor="es-ingrediente-especial" className="text-sm font-medium text-foreground">
                    Disponible como ingrediente especial
                  </label>
                </div>
                <Switch
                  id="es-ingrediente-especial"
                  checked={formData.es_ingrediente_especial}
                  onCheckedChange={(checked) =>
                    setFormData({ ...formData, es_ingrediente_especial: !!checked })
                  }
                />
              </div>
              {formData.es_ingrediente_especial && (
                <div className="space-y-1.5">
                  <label htmlFor="inventario-costo-adicional-aplicado-al" className="text-xs text-muted-foreground">
                    Costo adicional ($) — aplicado al usarlo como extra en el POS
                  </label>
                  <Input id="inventario-costo-adicional-aplicado-al"
                    type="number"
                    min="0"
                    step="100"
                    value={formData.costo_adicional}
                    onChange={(e) => setFormData({ ...formData, costo_adicional: e.target.value })}
                    placeholder="0"
                    className="border-border bg-card"
                  />
                  <p className="text-xs text-muted-foreground">
                    Vista previa:{' '}
                    <span className="font-medium text-amber-500">
                      +{formatCurrency(Number(formData.costo_adicional) || 0)}
                    </span>
                  </p>
                </div>
              )}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowDialog(false)} disabled={saving}>
              Cancelar
            </Button>
            <Button
              onClick={handleSave}
              disabled={saving}
              className="bg-amber-500 text-zinc-900 hover:bg-amber-400"
            >
              {saving ? 'Guardando...' : 'Guardar'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Eliminar producto / insumo con motivo */}
      <Dialog
        open={!!eliminarTarget}
        onOpenChange={(o) => {
          if (!o) cerrarEliminar()
        }}
      >
        <DialogContent className="border-border bg-card">
          <DialogHeader>
            <DialogTitle className="text-foreground">
              Eliminar {eliminarTarget?.kind === 'producto' ? 'producto' : 'insumo'}
            </DialogTitle>
            <DialogDescription>
              {eliminarTarget ? (
                <>
                  Vas a dar de baja{' '}
                  <span className="font-semibold text-foreground">{eliminarTarget.nombre}</span>
                  . Stock actual: {eliminarTarget.stock_actual} {eliminarTarget.unidad}. El ítem queda
                  inactivo (no se ve en POS) pero se preserva en el historial.
                </>
              ) : null}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div>
              <p className="mb-2 text-sm font-medium text-foreground">¿Por qué se elimina?</p>
              <div className="space-y-2">
                <label className="flex cursor-pointer items-start gap-3 rounded-md border border-border bg-muted/40 p-3 hover:bg-muted/70">
                  <input
                    type="radio"
                    name="motivo-eliminar"
                    className="mt-1"
                    checked={eliminarMotivo === 'merma'}
                    onChange={() => setEliminarMotivo('merma')}
                  />
                  <div className="flex-1">
                    <p className="text-sm font-medium text-foreground">Merma</p>
                    <p className="text-xs text-muted-foreground">
                      Se perdió, se rompió, venció, etc. Queda registrado el motivo y el stock
                      actual se descuenta como pérdida.
                    </p>
                  </div>
                </label>
                <label
                  className={cn(
                    'flex cursor-pointer items-start gap-3 rounded-md border border-border bg-muted/40 p-3 hover:bg-muted/70',
                    !esAdmin && 'cursor-not-allowed opacity-50 hover:bg-muted/40',
                  )}
                >
                  <input
                    type="radio"
                    name="motivo-eliminar"
                    className="mt-1"
                    checked={eliminarMotivo === 'correccion_admin'}
                    onChange={() => esAdmin && setEliminarMotivo('correccion_admin')}
                    disabled={!esAdmin}
                  />
                  <div className="flex-1">
                    <p className="text-sm font-medium text-foreground">
                      Corrección administrativa
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Estaba mal creado, ya no se vende, etc. No requiere motivo pero queda en
                      el log de auditoría. {!esAdmin && '(Solo administrador)'}
                    </p>
                  </div>
                </label>
              </div>
            </div>

            {eliminarMotivo === 'merma' && (
              <div className="space-y-3 rounded-md border border-border bg-muted/30 p-3">
                <div className="space-y-1">
                  <label htmlFor="inventario-tipo-de-merma" className="text-sm font-medium text-foreground">Tipo de merma</label>
                  <Select value={eliminarTipoMerma} onValueChange={setEliminarTipoMerma}>
                    <SelectTrigger id="inventario-tipo-de-merma">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {MERMA_TIPOS.filter((t) => !t.adminOnly || esAdmin).map((t) => (
                        <SelectItem key={t.value} value={t.value}>
                          {t.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <label htmlFor="inventario-describe-el-motivo" className="text-sm font-medium text-foreground">
                    Describe el motivo
                  </label>
                  <Textarea id="inventario-describe-el-motivo"
                    rows={3}
                    placeholder="Ej: caja se cayó al traerla del proveedor"
                    value={eliminarDescripcion}
                    onChange={(e) => setEliminarDescripcion(e.target.value)}
                  />
                  <p className="text-xs text-muted-foreground">
                    Mínimo 3 caracteres. Queda en el reporte de mermas con tu nombre.
                  </p>
                </div>
              </div>
            )}

            {eliminarMotivo === 'correccion_admin' && (
              <div className="space-y-1 rounded-md border border-border bg-muted/30 p-3">
                <label htmlFor="inventario-comentario-opcional" className="text-sm font-medium text-foreground">
                  Comentario (opcional)
                </label>
                <Textarea id="inventario-comentario-opcional"
                  rows={2}
                  placeholder="Ej: se duplicó al cargar el catálogo"
                  value={eliminarDescripcion}
                  onChange={(e) => setEliminarDescripcion(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  Queda en el log de auditoría con tu usuario y la fecha.
                </p>
              </div>
            )}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={cerrarEliminar} disabled={eliminando}>
              Cancelar
            </Button>
            <Button
              variant="destructive"
              onClick={handleConfirmarEliminar}
              disabled={eliminando}
            >
              {eliminando ? 'Eliminando...' : 'Confirmar eliminación'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
