package com.bora.budget

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.DashPathEffect
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Shader
import android.view.MotionEvent
import android.view.View
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.YearMonth
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min

/** Base commune : marges, échelle verticale, grille et libellés à droite (comme sur un graphique de trading). */
abstract class ChartView(ctx: Context) : View(ctx) {
    protected val grid = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = C.GRID; strokeWidth = ctx.dpf(1f) }
    protected val axisText = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = C.MUTED; textSize = ctx.dpf(10f) }
    protected val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    protected val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeCap = Paint.Cap.ROUND }
    protected val zero = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = C.MUTED; strokeWidth = ctx.dpf(1f); style = Paint.Style.STROKE
        pathEffect = DashPathEffect(floatArrayOf(ctx.dpf(4f), ctx.dpf(4f)), 0f)
    }

    protected var l = 0f; protected var r = 0f; protected var t = 0f; protected var b = 0f
    protected var vMin = 0.0; protected var vMax = 1.0

    protected fun frame(minV: Double, maxV: Double, includeZero: Boolean = true) {
        l = context.dpf(6f); r = width - context.dpf(48f); t = context.dpf(14f); b = height - context.dpf(22f)
        var lo = minV; var hi = maxV
        if (includeZero) { lo = min(lo, 0.0); hi = max(hi, 0.0) }
        if (hi - lo < 1e-9) { hi += 1.0; lo -= 1.0 }
        val pad = (hi - lo) * 0.08
        vMin = lo - pad; vMax = hi + pad
    }

    protected fun y(v: Double): Float = (b - (v - vMin) / (vMax - vMin) * (b - t)).toFloat()

    protected fun drawGrid(c: Canvas) {
        for (i in 0..4) {
            val v = vMin + (vMax - vMin) * i / 4
            val yy = y(v)
            c.drawLine(l, yy, r, yy, grid)
            c.drawText(Fmt.compact(v), r + context.dpf(4f), yy + context.dpf(3f), axisText)
        }
        if (vMin < 0 && vMax > 0) c.drawLine(l, y(0.0), r, y(0.0), zero)
    }

    protected fun drawXLabels(c: Canvas, labels: List<String>) {
        if (labels.isEmpty()) return
        val slot = (r - l) / labels.size
        val maxLabels = max(1, ((r - l) / context.dpf(42f)).toInt())
        val step = ceil(labels.size / maxLabels.toDouble()).toInt().coerceAtLeast(1)
        axisText.textAlign = Paint.Align.CENTER
        labels.forEachIndexed { i, s ->
            if ((labels.size - 1 - i) % step == 0) c.drawText(s, l + slot * (i + 0.5f), height - context.dpf(6f), axisText)
        }
        axisText.textAlign = Paint.Align.LEFT
    }

    protected fun drawEmpty(c: Canvas) {
        axisText.textAlign = Paint.Align.CENTER
        c.drawText(T("Pas encore de données"), width / 2f, height / 2f, axisText)
        axisText.textAlign = Paint.Align.LEFT
    }

    /** Étiquette de prix à droite (comme le « dernier cours » en Forex). */
    protected fun priceTag(c: Canvas, v: Double, color: Int) {
        val yy = y(v)
        val txt = Fmt.compact(v)
        val p = Paint(Paint.ANTI_ALIAS_FLAG).apply { this.color = C.BG; textSize = context.dpf(10f); isFakeBoldText = true }
        val w = p.measureText(txt) + context.dpf(8f)
        val h = context.dpf(14f)
        fill.color = color
        c.drawRoundRect(RectF(r + context.dpf(1f), yy - h / 2, r + context.dpf(1f) + w, yy + h / 2), context.dpf(3f), context.dpf(3f), fill)
        c.drawText(txt, r + context.dpf(5f), yy + context.dpf(3.5f), p)
        zero.color = color
        c.drawLine(l, yy, r, yy, zero)
        zero.color = C.MUTED
    }
}

data class Candle(val label: String, val open: Double, val close: Double, val high: Double, val low: Double)

/** Graphique en chandeliers : une bougie par mois (ouverture, plus haut, plus bas, clôture du solde). */
class CandleChartView(ctx: Context) : ChartView(ctx) {
    var candles: List<Candle> = emptyList()
        set(v) { field = v; invalidate() }

    override fun onDraw(c: Canvas) {
        if (candles.isEmpty() || candles.all { it.high == 0.0 && it.low == 0.0 }) { drawEmpty(c); return }
        frame(candles.minOf { it.low }, candles.maxOf { it.high })
        drawGrid(c)
        val slot = (r - l) / candles.size
        val bodyW = min(slot * 0.6f, context.dpf(26f))
        stroke.strokeWidth = context.dpf(1.5f)
        candles.forEachIndexed { i, k ->
            val cx = l + slot * (i + 0.5f)
            val col = if (k.close >= k.open) C.GREEN else C.RED
            stroke.color = col; fill.color = col
            c.drawLine(cx, y(k.high), cx, y(k.low), stroke)
            var top = y(max(k.open, k.close)); var bot = y(min(k.open, k.close))
            if (bot - top < context.dpf(2f)) { top -= context.dpf(1f); bot += context.dpf(1f) }
            c.drawRect(cx - bodyW / 2, top, cx + bodyW / 2, bot, fill)
        }
        val last = candles.last()
        priceTag(c, last.close, if (last.close >= last.open) C.GREEN else C.RED)
        drawXLabels(c, candles.map { it.label })
    }
}

/** Courbe avec zone dégradée en dessous. */
class LineChartView(ctx: Context) : ChartView(ctx) {
    var labels: List<String> = emptyList()
    var values: List<Double> = emptyList()
        set(v) { field = v; invalidate() }
    var color: Int = C.GOLD

    override fun onDraw(c: Canvas) {
        if (values.isEmpty() || values.all { it == 0.0 }) { drawEmpty(c); return }
        frame(values.min(), values.max())
        drawGrid(c)
        val slot = (r - l) / values.size
        val pts = values.mapIndexed { i, v -> Pair(l + slot * (i + 0.5f), y(v)) }
        val line = Path(); val area = Path()
        pts.forEachIndexed { i, (x, yy) ->
            if (i == 0) { line.moveTo(x, yy); area.moveTo(x, b); area.lineTo(x, yy) } else { line.lineTo(x, yy); area.lineTo(x, yy) }
        }
        area.lineTo(pts.last().first, b); area.close()
        fill.shader = LinearGradient(0f, t, 0f, b, (color and 0x00FFFFFF) or 0x66000000, color and 0x00FFFFFF, Shader.TileMode.CLAMP)
        c.drawPath(area, fill)
        fill.shader = null
        stroke.color = color; stroke.strokeWidth = context.dpf(2.2f)
        c.drawPath(line, stroke)
        fill.color = color
        c.drawCircle(pts.last().first, pts.last().second, context.dpf(4f), fill)
        priceTag(c, values.last(), color)
        if (labels.size == values.size) drawXLabels(c, labels)
    }
}

/** Barres groupées (ex. revenus en vert / dépenses en rouge par mois). */
class BarChartView(ctx: Context) : ChartView(ctx) {
    var labels: List<String> = emptyList()
    var colors: List<Int> = listOf(C.GREEN, C.RED)
    var series: List<List<Double>> = emptyList()   // series[groupe][index de la série]
        set(v) { field = v; invalidate() }

    override fun onDraw(c: Canvas) {
        val all = series.flatten()
        if (all.isEmpty() || all.all { it == 0.0 }) { drawEmpty(c); return }
        frame(all.min(), all.max())
        drawGrid(c)
        val slot = (r - l) / series.size
        val n = series.first().size
        val groupW = slot * 0.7f
        val barW = groupW / n
        series.forEachIndexed { i, g ->
            val x0 = l + slot * i + (slot - groupW) / 2
            g.forEachIndexed { j, v ->
                fill.color = colors[j % colors.size]
                val y0 = y(0.0); val y1 = y(v)
                c.drawRect(x0 + barW * j + context.dpf(1f), min(y0, y1), x0 + barW * (j + 1) - context.dpf(1f), max(y0, y1), fill)
            }
        }
        drawXLabels(c, labels)
    }
}

/** Anneau (répartition par catégorie). */
class DonutChartView(ctx: Context) : View(ctx) {
    var slices: List<Pair<Double, Int>> = emptyList()
        set(v) { field = v; invalidate() }
    var centerText = ""
    var centerSub = ""
    private val p = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
    private val txt = Paint(Paint.ANTI_ALIAS_FLAG).apply { textAlign = Paint.Align.CENTER }

    override fun onDraw(c: Canvas) {
        val total = slices.sumOf { it.first }
        val size = min(width, height).toFloat()
        val thick = size * 0.16f
        val rect = RectF((width - size) / 2 + thick / 2, (height - size) / 2 + thick / 2,
            (width + size) / 2 - thick / 2, (height + size) / 2 - thick / 2)
        p.strokeWidth = thick
        if (total <= 0) {
            p.color = C.GRID; c.drawArc(rect, 0f, 360f, false, p)
        } else {
            var start = -90f
            slices.forEach { (v, col) ->
                val sweep = (v / total * 360).toFloat()
                p.color = col
                c.drawArc(rect, start, max(sweep - 1f, 0.5f), false, p)
                start += sweep
            }
        }
        txt.color = C.TEXT; txt.textSize = size * 0.10f; txt.isFakeBoldText = true
        c.drawText(centerText, width / 2f, height / 2f + txt.textSize * 0.2f, txt)
        txt.color = C.MUTED; txt.textSize = size * 0.06f; txt.isFakeBoldText = false
        c.drawText(centerSub, width / 2f, height / 2f + size * 0.12f, txt)
    }
}

/** Calendrier du mois avec un point sous les jours où une visite est prévue. */
class MonthCalendarView(ctx: Context) : View(ctx) {
    var month: YearMonth = YearMonth.now()
        set(v) { field = v; invalidate() }
    var selected: LocalDate = LocalDate.now()
        set(v) { field = v; invalidate() }
    var marks: Map<LocalDate, Int> = emptyMap()   // jour -> nombre de visites
        set(v) { field = v; invalidate() }
    var onSelect: ((LocalDate) -> Unit)? = null

    private val txt = Paint(Paint.ANTI_ALIAS_FLAG).apply { textAlign = Paint.Align.CENTER }
    private val fill = Paint(Paint.ANTI_ALIAS_FLAG)
    private val headerH get() = context.dpf(26f)

    private fun firstCell(): LocalDate {
        val first = month.atDay(1)
        return first.minusDays((first.dayOfWeek.value - DayOfWeek.MONDAY.value).toLong())
    }

    override fun onDraw(c: Canvas) {
        val cw = width / 7f
        val ch = (height - headerH) / 6f
        txt.textSize = context.dpf(12f); txt.color = C.MUTED; txt.isFakeBoldText = true
        (if (L.isEn) listOf("M", "T", "W", "T", "F", "S", "S") else listOf("L", "M", "M", "J", "V", "S", "D")).forEachIndexed { i, s ->
            c.drawText(s, cw * (i + 0.5f), headerH * 0.7f, txt)
        }
        val today = LocalDate.now()
        var d = firstCell()
        for (row in 0 until 6) for (col in 0 until 7) {
            val cx = cw * (col + 0.5f)
            val cy = headerH + ch * (row + 0.5f)
            val inMonth = YearMonth.from(d) == month
            val rad = min(cw, ch) * 0.42f
            if (d == selected) { fill.color = C.ACCENT; c.drawCircle(cx, cy, rad, fill) }
            else if (d == today) { fill.color = C.CARD2; c.drawCircle(cx, cy, rad, fill) }
            txt.textSize = context.dpf(14f)
            txt.isFakeBoldText = d == today || d == selected
            txt.color = when {
                d == selected -> C.BG
                !inMonth -> C.GRID
                else -> C.TEXT
            }
            c.drawText(d.dayOfMonth.toString(), cx, cy + context.dpf(4f), txt)
            val n = marks[d] ?: 0
            if (n > 0) {
                fill.color = if (d == selected) C.BG else C.GOLD
                val dots = min(n, 3)
                for (k in 0 until dots) {
                    val dx = (k - (dots - 1) / 2f) * context.dpf(6f)
                    c.drawCircle(cx + dx, cy + rad * 0.62f, context.dpf(2.3f), fill)
                }
            }
            d = d.plusDays(1)
        }
    }

    @SuppressLint("ClickableViewAccessibility")
    override fun onTouchEvent(e: MotionEvent): Boolean {
        if (e.action == MotionEvent.ACTION_UP && e.y > headerH) {
            val col = (e.x / (width / 7f)).toInt().coerceIn(0, 6)
            val row = ((e.y - headerH) / ((height - headerH) / 6f)).toInt().coerceIn(0, 5)
            val d = firstCell().plusDays((row * 7 + col).toLong())
            selected = d
            onSelect?.invoke(d)
        }
        return true
    }
}

/** Petite barre de progression horizontale (part d'une personne, etc.). */
class ShareBarView(ctx: Context) : View(ctx) {
    var ratio = 0f; var color = C.RED
    private val p = Paint(Paint.ANTI_ALIAS_FLAG)
    override fun onDraw(c: Canvas) {
        val h = height.toFloat(); val rad = h / 2
        p.color = C.GRID; c.drawRoundRect(0f, 0f, width.toFloat(), h, rad, rad, p)
        p.color = color; c.drawRoundRect(0f, 0f, max(h, width * abs(ratio).coerceAtMost(1f)), h, rad, rad, p)
    }
}
