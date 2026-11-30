package com.bora.budget

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Typeface
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import com.google.android.material.button.MaterialButton
import com.google.android.material.card.MaterialCardView
import java.text.DecimalFormat
import java.text.DecimalFormatSymbols
import java.time.LocalDate
import java.time.YearMonth
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.abs
import kotlin.math.roundToInt

/** Couleurs de l'appli (style écran de trading). */
object C {
    const val BG = 0xFF0B1220.toInt()
    const val CARD = 0xFF131C2E.toInt()
    const val CARD2 = 0xFF1A2438.toInt()
    const val GRID = 0xFF24304A.toInt()
    const val TEXT = 0xFFE6EDF7.toInt()
    const val MUTED = 0xFF8A99B3.toInt()
    const val GREEN = 0xFF26A69A.toInt()
    const val RED = 0xFFEF5350.toInt()
    const val BLUE = 0xFF42A5F5.toInt()
    const val GOLD = 0xFFFFCA28.toInt()
    const val PURPLE = 0xFFAB47BC.toInt()

    /** Palette pour les parts du camembert. */
    val PALETTE = intArrayOf(
        0xFFEF5350.toInt(), 0xFFFFA726.toInt(), 0xFFFFCA28.toInt(), 0xFF66BB6A.toInt(),
        0xFF26A69A.toInt(), 0xFF42A5F5.toInt(), 0xFF5C6BC0.toInt(), 0xFFAB47BC.toInt(),
        0xFFEC407A.toInt(), 0xFF8D6E63.toInt(), 0xFF78909C.toInt()
    )
}

object Fmt {
    private val FR = Locale.FRENCH
    private val num = DecimalFormat("#,##0.##", DecimalFormatSymbols(FR).apply { groupingSeparator = ' ' })
    private val monthF = DateTimeFormatter.ofPattern("MMMM yyyy", FR)
    private val shortMonthF = DateTimeFormatter.ofPattern("MMM yy", FR)
    private val dayF = DateTimeFormatter.ofPattern("EEEE d MMMM yyyy", FR)
    private val shortDayF = DateTimeFormatter.ofPattern("EEE d MMM", FR)
    private val dateYearF = DateTimeFormatter.ofPattern("d MMM yyyy", FR)

    fun money(v: Double): String = num.format(v) + " " + Store.currency
    fun signed(v: Double): String = (if (v > 0) "+" else if (v < 0) "−" else "") + money(abs(v))
    fun number(v: Double): String = num.format(v)

    /** 1 250 000 -> "1,3M" ; 25 000 -> "25k" */
    fun compact(v: Double): String {
        val a = abs(v)
        val s = if (v < 0) "-" else ""
        return when {
            a >= 1_000_000 -> s + String.format(FR, "%.1fM", a / 1_000_000)
            a >= 10_000 -> s + String.format(FR, "%.0fk", a / 1_000)
            a >= 1_000 -> s + String.format(FR, "%.1fk", a / 1_000)
            else -> s + String.format(FR, "%.0f", a)
        }
    }

    fun month(ym: YearMonth): String = ym.format(monthF).cap()
    fun shortMonth(ym: YearMonth): String = ym.format(shortMonthF)
    fun day(d: LocalDate): String = d.format(dayF).cap()
    fun shortDay(d: LocalDate): String = d.format(shortDayF).cap()
    fun dateYear(d: LocalDate): String = d.format(dateYearF)

    private fun String.cap() = replaceFirstChar { it.titlecase(FR) }
}

fun Context.dp(v: Int): Int = (v * resources.displayMetrics.density).roundToInt()
fun Context.dpf(v: Float): Float = v * resources.displayMetrics.density

fun lp(w: Int = ViewGroup.LayoutParams.MATCH_PARENT, h: Int = ViewGroup.LayoutParams.WRAP_CONTENT, weight: Float = 0f) =
    LinearLayout.LayoutParams(w, h, weight)

const val MATCH = ViewGroup.LayoutParams.MATCH_PARENT
const val WRAP = ViewGroup.LayoutParams.WRAP_CONTENT

fun Context.label(text: String, size: Float = 14f, color: Int = C.TEXT, bold: Boolean = false) =
    TextView(this).apply {
        this.text = text
        textSize = size
        setTextColor(color)
        if (bold) typeface = Typeface.DEFAULT_BOLD
    }

fun Context.vbox(padding: Int = 0) = LinearLayout(this).apply {
    orientation = LinearLayout.VERTICAL
    val p = dp(padding); setPadding(p, p, p, p)
}

fun Context.hbox(padding: Int = 0) = LinearLayout(this).apply {
    orientation = LinearLayout.HORIZONTAL
    gravity = Gravity.CENTER_VERTICAL
    val p = dp(padding); setPadding(p, p, p, p)
}

fun Context.card(child: View, padding: Int = 14): MaterialCardView = MaterialCardView(this).apply {
    setCardBackgroundColor(C.CARD)
    radius = dpf(14f)
    cardElevation = 0f
    strokeWidth = dp(1)
    strokeColor = C.GRID
    val inner = vbox(padding)
    inner.addView(child)
    addView(inner)
    layoutParams = lp().apply { setMargins(dp(12), dp(6), dp(12), dp(6)) }
}

fun Context.sectionTitle(text: String) = label(text, 16f, C.TEXT, true).apply {
    setPadding(0, 0, 0, dp(8))
}

fun Context.scroll(content: View) = ScrollView(this).apply {
    isFillViewport = true
    addView(content)
}

fun Context.textButton(text: String, onClick: () -> Unit) =
    MaterialButton(this, null, androidx.appcompat.R.attr.borderlessButtonStyle).apply {
        this.text = text
        setTextColor(C.TEXT)
        setOnClickListener { onClick() }
    }

fun Context.outlinedButton(text: String, onClick: () -> Unit) =
    MaterialButton(this, null, com.google.android.material.R.attr.materialButtonOutlinedStyle).apply {
        this.text = text
        setTextColor(C.TEXT)
        strokeColor = ColorStateList.valueOf(C.GRID)
        setOnClickListener { onClick() }
    }

/** Barre « ‹  Novembre 2026  › » */
fun Context.navigator(title: String, onPrev: () -> Unit, onNext: () -> Unit, onTitle: (() -> Unit)? = null): View {
    val row = hbox(4)
    row.addView(textButton("‹") { onPrev() }.apply { textSize = 22f })
    row.addView(label(title, 17f, C.TEXT, true).apply {
        gravity = Gravity.CENTER
        if (onTitle != null) setOnClickListener { onTitle() }
    }, lp(0, WRAP, 1f))
    row.addView(textButton("›") { onNext() }.apply { textSize = 22f })
    return row
}

/** Petit point de couleur + texte (légende). */
fun Context.legendRow(color: Int, name: String, value: String): View {
    val row = hbox()
    row.setPadding(0, dp(3), 0, dp(3))
    val dot = View(this).apply {
        background = android.graphics.drawable.GradientDrawable().apply {
            shape = android.graphics.drawable.GradientDrawable.OVAL
            setColor(color)
        }
    }
    row.addView(dot, lp(dp(10), dp(10)).apply { rightMargin = dp(8) })
    row.addView(label(name, 13f, C.TEXT), lp(0, WRAP, 1f))
    row.addView(label(value, 13f, C.MUTED))
    return row
}
