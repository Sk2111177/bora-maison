package com.bora.budget

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import android.widget.LinearLayout
import androidx.core.widget.doAfterTextChanged
import com.google.android.material.chip.Chip
import com.google.android.material.chip.ChipGroup
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.time.LocalDate
import java.time.YearMonth
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.roundToInt

// ======================================================================= CODES PREMIUM

/**
 * Accès Premium par code d'activation lié au téléphone.
 *  - Chaque téléphone a un « code appareil » (ex. 7F3A-91C2).
 *  - Le code d'activation = date de fin (AAMM) + signature : ex. 2706-K3F9QZ (valable jusqu'à juin 2027).
 *    9999-XXXXXX = à vie.
 *  - Seul l'administrateur (qui connaît la clé secrète) peut fabriquer des codes, depuis l'appli.
 */
object Premium {
    private val secret: String get() = BuildConfig.PREMIUM_SECRET
    val configured: Boolean get() = secret.length >= 6
    private const val B32 = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

    private fun sha(s: String) = MessageDigest.getInstance("SHA-256").digest(s.toByteArray())

    fun deviceCode(ctx: Context): String {
        val id = Settings.Secure.getString(ctx.contentResolver, Settings.Secure.ANDROID_ID) ?: "inconnu"
        return sha("hvn-dev:$id").take(4).joinToString("") { "%02X".format(it) }.chunked(4).joinToString("-")
    }

    private fun sign(device: String, yymm: String): String {
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(secret.toByteArray(), "HmacSHA256"))
        val h = mac.doFinal((clean(device) + "|" + yymm).toByteArray())
        return (0 until 6).joinToString("") { B32[(h[it].toInt() and 0xFF) % B32.length].toString() }
    }

    private fun clean(s: String) = s.uppercase().filter { it.isLetterOrDigit() }

    /** Fabrique un code pour un téléphone, valable jusqu'au mois donné (null = à vie). */
    fun makeCode(device: String, until: YearMonth?): String {
        val yymm = until?.let { "%02d%02d".format(it.year % 100, it.monthValue) } ?: "9999"
        return "$yymm-" + sign(device, yymm)
    }

    /** Mois de fin si le code est bon pour ce téléphone (YearMonth MAX = à vie), sinon null. */
    fun validUntil(ctx: Context, code: String): YearMonth? {
        if (!configured) return null
        val c = clean(code)
        if (c.length != 10) return null
        val yymm = c.substring(0, 4)
        if (sign(deviceCode(ctx), yymm) != c.substring(4)) return null
        if (yymm == "9999") return YearMonth.of(9999, 12)
        val yy = yymm.substring(0, 2).toIntOrNull() ?: return null
        val mm = yymm.substring(2).toIntOrNull()?.takeIf { it in 1..12 } ?: return null
        return YearMonth.of(2000 + yy, mm)
    }

    fun isAdmin(): Boolean = configured && Store.sp.getString("admin", "") == clean(sha(secret).take(6).joinToString("") { "%02X".format(it) })

    fun enableAdmin(password: String): Boolean {
        if (!configured || password != secret) return false
        Store.sp.edit().putString("admin", clean(sha(secret).take(6).joinToString("") { "%02X".format(it) })).apply()
        return true
    }

    fun disableAdmin() = Store.sp.edit().remove("admin").apply()

    fun activate(ctx: Context, code: String): Boolean {
        val until = validUntil(ctx, code) ?: return false
        if (until.isBefore(YearMonth.now())) return false
        Store.sp.edit().putString("premium", code.trim()).apply()
        return true
    }

    fun expiry(ctx: Context): YearMonth? = Store.sp.getString("premium", null)?.let { validUntil(ctx, it) }

    fun isActive(ctx: Context): Boolean = isAdmin() || (expiry(ctx)?.let { !it.isBefore(YearMonth.now()) } ?: false)
}

// ======================================================================= TAUX DU DOLLAR PAR INTERNET

object RateFetcher {
    /** Taux officiel USD -> CDF (service gratuit open.er-api.com). Rappel sur le fil principal. */
    fun fetch(cb: (Double?) -> Unit) {
        Thread {
            val r = runCatching {
                val c = URL("https://open.er-api.com/v6/latest/USD").openConnection() as HttpURLConnection
                c.connectTimeout = 8000; c.readTimeout = 8000
                val txt = c.inputStream.bufferedReader().use { it.readText() }
                JSONObject(txt).getJSONObject("rates").getDouble("CDF")
            }.getOrNull()
            Handler(Looper.getMainLooper()).post { cb(r) }
        }.start()
    }
}

// ======================================================================= PAGE TRADING

private val TRADING_TABS = listOf("📒 Journal", "📊 Statistiques", "📈 Graphiques", "🧮 Calculateur", "✅ Règles")

fun MainActivity.tradingPage(): View {
    if (!Premium.isActive(this)) return premiumLockedPage()
    val root = vbox()
    root.addView(chipRow(TRADING_TABS.mapIndexed { i, s -> T(s) to (i == tradingTab) }) { i -> tradingTab = i; refresh() }
        .apply { setPadding(dp(12), dp(8), dp(12), 0) })
    if (tradingTab == 2) {
        root.addView(chartsTab(), lp(MATCH, 0, 1f))
        return root
    }
    val body = when (tradingTab) {
        1 -> statsTab()
        3 -> calculatorTab()
        4 -> rulesTab()
        else -> journalTab()
    }
    root.addView(body)
    root.addView(bottomSpace())
    return scroll(root)
}

private fun MainActivity.premiumLockedPage(): View {
    val root = vbox()
    val box = vbox()
    box.addView(label("🔒 " + T("Trading Premium"), 22f, C.ACCENT, true))
    box.addView(label(T("Journal de trading, statistiques, graphiques forex en direct, analyse technique et calculateur de lot."), 14f)
        .apply { setPadding(0, dp(8), 0, dp(8)) })
    box.addView(label(T("Accès réservé aux membres. Envoyez ce code à l'administrateur pour recevoir votre code d'activation :"), 13f, C.MUTED))
    val dev = Premium.deviceCode(this)
    box.addView(label(dev, 28f, C.TEXT, true).apply { gravity = Gravity.CENTER; setPadding(0, dp(12), 0, dp(12)) })
    val row = hbox()
    row.addView(outlinedButton(T("📋 Copier")) {
        val cm = getSystemService(Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
        cm.setPrimaryClip(android.content.ClipData.newPlainText("HVN", dev))
        toast(T("Code copié"))
    }, lp(0, WRAP, 1f).apply { rightMargin = dp(6) })
    row.addView(outlinedButton(T("📤 Envoyer")) {
        startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain")
            .putExtra(Intent.EXTRA_TEXT, TF("Bonjour, voici mon code appareil HVN GESTION pour le Premium Trading : {0}", dev)), null))
    }, lp(0, WRAP, 1f))
    box.addView(row)
    root.addView(card(box))

    val act = vbox()
    act.addView(sectionTitle(T("🔑 J'ai un code d'activation")))
    val code = EditText(this).apply {
        hint = T("Ex. : 2706-K3F9QZ"); setSingleLine()
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS
    }
    act.addView(code)
    act.addView(outlinedButton(T("Activer")) {
        if (Premium.activate(this, code.text.toString())) { snack(T("🎉 Premium activé !")); refresh() }
        else code.error = if (Premium.configured) T("Code invalide ou expiré pour ce téléphone") else T("Le Premium n'est pas encore configuré dans cette version")
    })
    root.addView(card(act))
    Premium.expiry(this)?.let {
        root.addView(card(label(TF("⏰ Votre accès a expiré ({0}). Demandez un nouveau code.", Fmt.month(it)), 13f, C.GOLD, true)))
    }
    root.addView(textButton(T("Administrateur")) { Dialogs.admin(this) }.apply { setTextColor(C.MUTED); textSize = 11f },
        lp(WRAP, WRAP).apply { gravity = Gravity.CENTER_HORIZONTAL })
    root.addView(bottomSpace())
    return scroll(root)
}

// ----------------------------------------------------------------------- Journal

private val EMOTIONS = listOf("😌 Calme", "🎯 Confiant", "😰 Peur", "🤑 Avidité", "😤 Revanche", "🥱 Ennui")

fun emotionLabel(e: String) = if (e.isEmpty()) "" else T(e)

private fun MainActivity.journalTab(): View {
    val root = vbox()
    val closed = Store.trades.filter { it.closed }
    val total = closed.sumOf { it.pnl ?: 0.0 }
    val equity = Store.tradingCapital + total
    val ym = YearMonth.now()
    val month = closed.filter { YearMonth.from(it.date) == ym }.sumOf { it.pnl ?: 0.0 }
    val wins = closed.count { (it.pnl ?: 0.0) > 0 }

    val head = vbox()
    head.addView(label(T("Capital de trading"), 12f, C.MUTED))
    head.addView(label(Fmt.usd(equity), 28f, if (equity >= Store.tradingCapital) C.GREEN else C.RED, true))
    head.addView(label(TF("Départ {0} · Résultat {1} · Ce mois {2}", Fmt.usd(Store.tradingCapital), signedUsd(total), signedUsd(month)), 12f, C.MUTED))
    if (closed.isNotEmpty()) head.addView(label(TF("Taux de réussite : {0} % ({1}/{2})", (wins * 100.0 / closed.size).roundToInt(), wins, closed.size), 13f, C.TEXT))
    if (Store.tradingCapital == 0.0) head.addView(textButton(T("Définir mon capital de départ")) { Dialogs.tradingCapital(this) }
        .apply { setTextColor(C.ACCENT) })
    root.addView(card(head))

    val filters = listOf("Tous", "En cours", "Gagnants", "Perdants")
    root.addView(chipRow(filters.mapIndexed { i, f -> T(f) to (i == tradeFilter) }) { i -> tradeFilter = i; refresh() })

    val list = Store.trades.filter {
        when (tradeFilter) {
            1 -> !it.closed
            2 -> (it.pnl ?: 0.0) > 0
            3 -> (it.pnl ?: 0.0) < 0
            else -> true
        }
    }.sortedWith(compareByDescending<Trade> { it.date }.thenByDescending { it.id })

    if (Store.trades.isEmpty()) {
        root.addView(card(label(T("Notez chaque trade : paire, achat/vente, lot, entrée, stop loss, objectif, résultat, émotion et capture du graphique. Les statistiques vous montreront ce qui marche vraiment."), 14f, C.MUTED)))
    }
    list.groupBy { it.date }.forEach { (d, items) ->
        val box = vbox()
        val h = hbox()
        h.addView(label(Fmt.day(d), 13f, C.MUTED, true), lp(0, WRAP, 1f))
        h.addView(label(signedUsd(items.sumOf { it.pnl ?: 0.0 }), 12f, C.MUTED))
        box.addView(h)
        items.forEach { box.addView(tradeRow(it)) }
        root.addView(card(box, 12))
    }
    return root
}

fun signedUsd(v: Double) = (if (v > 0) "+" else if (v < 0) "−" else "") + Fmt.usd(abs(v))

private fun MainActivity.tradeRow(t: Trade): View {
    val row = hbox()
    row.setPadding(0, dp(8), 0, dp(8))
    val side = label(if (t.buy) T("ACHAT") else T("VENTE"), 11f, C.BG, true).apply {
        gravity = Gravity.CENTER
        setPadding(dp(6), dp(3), dp(6), dp(3))
        background = android.graphics.drawable.GradientDrawable().apply {
            cornerRadius = dpf(6f); setColor(if (t.buy) C.GREEN else C.RED)
        }
    }
    row.addView(side, lp(dp(62), WRAP).apply { rightMargin = dp(10) })
    val mid = vbox()
    mid.addView(label(t.pair + "  ·  " + TF("{0} lot", Fmt.number(t.lot)), 15f, C.TEXT, true))
    val sub = listOfNotNull(
        t.strategy.ifEmpty { null },
        emotionLabel(t.emotion).ifEmpty { null },
        t.plannedRR?.let { "R:R " + Fmt.number((it * 10).roundToInt() / 10.0) },
        if (!t.rulesOk) "⚠️ " + T("règles") else null,
        if (t.image.isNotEmpty()) "📷" else null
    ).joinToString(" · ")
    if (sub.isNotEmpty()) mid.addView(label(sub, 12f, C.MUTED))
    row.addView(mid, lp(0, WRAP, 1f))
    val p = t.pnl
    row.addView(label(if (p == null) T("En cours") else signedUsd(p), 15f,
        when { p == null -> C.GOLD; p >= 0 -> C.GREEN; else -> C.RED }, true))
    row.setOnClickListener { Dialogs.trade(this, t) }
    return row
}

// ----------------------------------------------------------------------- Statistiques

private fun MainActivity.statsTab(): View {
    val root = vbox()
    val closed = Store.trades.filter { it.closed }.sortedWith(compareBy<Trade> { it.date }.thenBy { it.id })
    if (closed.isEmpty()) {
        root.addView(card(label(T("Les statistiques apparaîtront après vos premiers trades clôturés."), 14f, C.MUTED)))
        return root
    }
    val pnls = closed.map { it.pnl ?: 0.0 }
    val winsL = pnls.filter { it > 0 }
    val lossL = pnls.filter { it < 0 }
    val grossWin = winsL.sum()
    val grossLoss = -lossL.sum()
    var eq = Store.tradingCapital
    var peak = eq
    var maxDd = 0.0
    val curve = mutableListOf(eq)
    pnls.forEach { eq += it; curve.add(eq); peak = max(peak, eq); maxDd = max(maxDd, peak - eq) }

    val box = vbox()
    box.addView(sectionTitle(T("📊 Mes chiffres")))
    fun stat(name: String, value: String, color: Int = C.TEXT) = box.addView(legendRow(color, T(name), value))
    stat("Résultat total", signedUsd(pnls.sum()), if (pnls.sum() >= 0) C.GREEN else C.RED)
    stat("Trades clôturés", closed.size.toString())
    stat("Taux de réussite", "${(winsL.size * 100.0 / closed.size).roundToInt()} %", C.ACCENT)
    stat("Gain moyen", if (winsL.isEmpty()) "—" else Fmt.usd(grossWin / winsL.size), C.GREEN)
    stat("Perte moyenne", if (lossL.isEmpty()) "—" else Fmt.usd(grossLoss / lossL.size), C.RED)
    stat("Facteur de profit", if (grossLoss == 0.0) "∞" else Fmt.number((grossWin / grossLoss * 100).roundToInt() / 100.0), C.BLUE)
    stat("Meilleur trade", signedUsd(pnls.max()), C.GREEN)
    stat("Pire trade", signedUsd(pnls.min()), C.RED)
    stat("Baisse maximale du capital", Fmt.usd(maxDd), C.GOLD)
    box.addView(label(T("Facteur de profit = gains ÷ pertes. Au-dessus de 1, vous gagnez plus que vous ne perdez."), 11f, C.MUTED)
        .apply { setPadding(0, dp(6), 0, 0) })
    root.addView(card(box))

    val c1 = vbox()
    c1.addView(sectionTitle(T("📈 Courbe du capital")))
    c1.addView(LineChartView(this).apply {
        color = if (eq >= Store.tradingCapital) C.GREEN else C.RED
        labels = curve.indices.map { it.toString() }
        values = curve
    }, lp(MATCH, dp(200)))
    root.addView(card(c1))

    val since = LocalDate.now().minusDays(29)
    val days = (0 until 30).map { since.plusDays(it.toLong()) }
    val byDay = closed.groupBy { it.date }
    val c2 = vbox()
    c2.addView(sectionTitle(T("📅 Gains et pertes (30 derniers jours)")))
    c2.addView(BarChartView(this).apply {
        labels = days.map { it.dayOfMonth.toString() }
        colors = listOf(C.GREEN, C.RED)
        series = days.map { d ->
            val v = byDay[d]?.sumOf { it.pnl ?: 0.0 } ?: 0.0
            listOf(max(v, 0.0), kotlin.math.min(v, 0.0))
        }
    }, lp(MATCH, dp(170)))
    root.addView(card(c2))

    fun groupCard(title: String, key: (Trade) -> String) {
        val groups = closed.groupBy(key).filterKeys { it.isNotEmpty() }
        if (groups.isEmpty()) return
        val b = vbox()
        b.addView(sectionTitle(title))
        groups.map { (k, l) -> Triple(k, l.sumOf { it.pnl ?: 0.0 }, l) }.sortedByDescending { it.second }.forEach { (k, v, l) ->
            val w = l.count { (it.pnl ?: 0.0) > 0 }
            b.addView(legendRow(if (v >= 0) C.GREEN else C.RED, k,
                TF("{0} · {1} trades · {2} % réussis", signedUsd(v), l.size, (w * 100.0 / l.size).roundToInt())))
        }
        root.addView(card(b))
    }
    groupCard(T("💱 Par paire"), { it.pair })
    groupCard(T("🧠 Par stratégie"), { it.strategy })
    groupCard(T("😌 Par émotion"), { emotionLabel(it.emotion) })
    groupCard(T("✅ Règles respectées ?"), { if (it.rulesOk) T("Toutes les règles respectées") else T("Règles non respectées") })
    groupCard(T("🗓️ Par jour de la semaine"), { it.date.dayOfWeek.getDisplayName(java.time.format.TextStyle.FULL, L.locale) })

    root.addView(card(label(T("⚠️ Le trading comporte un risque élevé de perte. Ces statistiques décrivent le passé et ne garantissent pas les résultats futurs."), 11f, C.MUTED)))
    return root
}

// ----------------------------------------------------------------------- Graphiques en direct (TradingView)

private val SYMBOLS = listOf(
    "FX:EURUSD" to "EUR/USD", "FX:GBPUSD" to "GBP/USD", "FX:USDJPY" to "USD/JPY", "OANDA:XAUUSD" to "OR XAU/USD",
    "FX:AUDUSD" to "AUD/USD", "FX:USDCHF" to "USD/CHF", "FX:USDCAD" to "USD/CAD", "FX:EURJPY" to "EUR/JPY",
    "FX:GBPJPY" to "GBP/JPY", "TVC:DXY" to "DXY", "BITSTAMP:BTCUSD" to "BTC/USD"
)

@SuppressLint("SetJavaScriptEnabled")
private fun MainActivity.chartsTab(): View {
    val root = vbox()
    root.addView(chipRow(SYMBOLS.map { (s, n) -> n to (s == chartSymbol) }) { i -> chartSymbol = SYMBOLS[i].first; refresh() })
    val modes = listOf("📈 Graphique", "🧭 Analyse technique")
    root.addView(chipRow(modes.mapIndexed { i, m -> T(m) to (i == chartMode) }) { i -> chartMode = i; refresh() })
    val web = WebView(this).apply {
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        setBackgroundColor(C.BG)
        webViewClient = object : WebViewClient() {
            @Deprecated("Deprecated in Java")
            override fun onReceivedError(view: WebView?, errorCode: Int, description: String?, failingUrl: String?) {
                view?.loadData("<html><body style='background:#111;color:#ccc;font-family:sans-serif;padding:24px'>" +
                    T("Pas de connexion internet. Les graphiques en direct ont besoin d'internet.") + "</body></html>", "text/html; charset=utf-8", "UTF-8")
            }
        }
    }
    val bg = String.format("#%06X", C.BG and 0xFFFFFF)
    val loc = if (L.isEn) "en" else "fr"
    val html = if (chartMode == 0) {
        "<html><head><meta name='viewport' content='width=device-width,initial-scale=1'>" +
            "<style>html,body{margin:0;height:100%;background:" + bg + "}</style></head><body>" +
            "<div id='tv' style='height:100%'></div>" +
            "<script src='https://s3.tradingview.com/tv.js'></script><script>" +
            "new TradingView.widget({container_id:'tv',autosize:true,symbol:'" + chartSymbol + "',interval:'60'," +
            "timezone:'Africa/Kinshasa',theme:'dark',style:'1',locale:'" + loc + "',toolbar_bg:'" + bg + "'," +
            "enable_publishing:false,allow_symbol_change:true,withdateranges:true," +
            "studies:['RSI@tv-basicstudies','MASimple@tv-basicstudies']});</script></body></html>"
    } else {
        "<html><head><meta name='viewport' content='width=device-width,initial-scale=1'>" +
            "<style>html,body{margin:0;height:100%;background:" + bg + "}</style></head><body>" +
            "<div class='tradingview-widget-container' style='height:100%'><div class='tradingview-widget-container__widget'></div>" +
            "<script type='text/javascript' src='https://s3.tradingview.com/external-embedding/embed-widget-technical-analysis.js' async>" +
            "{\"interval\":\"1h\",\"width\":\"100%\",\"isTransparent\":true,\"height\":\"100%\",\"symbol\":\"" + chartSymbol + "\"," +
            "\"showIntervalTabs\":true,\"displayMode\":\"single\",\"locale\":\"" + loc + "\",\"colorTheme\":\"dark\"}" +
            "</script></div></body></html>"
    }
    web.loadDataWithBaseURL("https://www.tradingview.com/", html, "text/html", "UTF-8", null)
    root.addView(web, lp(MATCH, 0, 1f))
    root.addView(label(T("Données et analyse fournies par TradingView. L'analyse technique résume des indicateurs : ce n'est pas un conseil d'investissement."), 10f, C.MUTED)
        .apply { setPadding(dp(12), dp(4), dp(12), dp(8)) })
    return root
}

// ----------------------------------------------------------------------- Calculateur de lot

private fun MainActivity.calculatorTab(): View {
    val root = vbox()
    val box = vbox()
    box.addView(sectionTitle(T("🧮 Taille de lot selon le risque")))
    fun num(hint: String, v: String = "") = EditText(this).apply {
        this.hint = hint; setText(v)
        inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
    }
    val cap = num(T("Capital ($)"), if (Store.tradingCapital > 0) Fmt.number(Store.tradingCapital + Store.trades.sumOf { it.pnl ?: 0.0 }).replace(" ", "").replace(',', '.') else "")
    val risk = num(T("Risque par trade (%)"), "1")
    val types = listOf("XXX/USD (EUR/USD, GBP/USD…)", "USD/XXX (USD/CHF, USD/CAD…)", "Paires JPY (USD/JPY, EUR/JPY…)", "Or XAU/USD")
    var type = 0
    val chips = ChipGroup(this).apply { isSingleSelection = true; isSelectionRequired = true }
    val ids = mutableListOf<Int>()
    types.forEachIndexed { i, s ->
        val c = Chip(this).apply { id = View.generateViewId(); text = T(s); isCheckable = true; isChecked = i == 0 }
        ids.add(c.id); chips.addView(c)
    }
    val sl = num(T("Stop loss (en pips)"))
    val price = num(T("Prix actuel de la paire"))
    val result = label("", 18f, C.ACCENT, true).apply { setPadding(0, dp(12), 0, 0) }
    val detail = label("", 12f, C.MUTED)
    box.addView(label(T("Capital"), 12f, C.MUTED)); box.addView(cap)
    box.addView(label(T("Risque"), 12f, C.MUTED)); box.addView(risk)
    box.addView(label(T("Type d'actif"), 12f, C.MUTED)); box.addView(chips)
    box.addView(sl); box.addView(price)
    box.addView(result); box.addView(detail)

    fun p(e: EditText) = e.text.toString().replace(" ", "").replace(',', '.').toDoubleOrNull()
    fun update() {
        price.visibility = if (type == 1 || type == 2) View.VISIBLE else View.GONE
        sl.hint = if (type == 3) T("Stop loss (distance en $, ex. 5 = 5 $ sur le prix de l'or)") else T("Stop loss (en pips)")
        val c = p(cap); val r = p(risk); val s = p(sl); val pr = p(price)
        // Valeur d'un pip (ou de 1 $ pour l'or) pour 1 lot standard
        val pipValue = when (type) {
            0 -> 10.0
            1 -> if (pr != null && pr > 0) 10.0 / pr else null
            2 -> if (pr != null && pr > 0) 1000.0 / pr else null
            else -> 100.0
        }
        if (c == null || r == null || s == null || s <= 0 || pipValue == null) {
            result.text = T("Remplissez les champs"); detail.text = ""; return
        }
        val riskUsd = c * r / 100
        val lot = riskUsd / (s * pipValue)
        result.text = TF("Lot conseillé : {0}", Fmt.number((lot * 100).toInt() / 100.0))
        detail.text = TF("Risque : {0} · valeur du pip pour 1 lot : {1}", Fmt.usd(riskUsd), Fmt.usd((pipValue * 100).roundToInt() / 100.0))
    }
    chips.setOnCheckedStateChangeListener { _, sel -> type = ids.indexOf(sel.firstOrNull() ?: ids[0]).coerceAtLeast(0); update() }
    listOf(cap, risk, sl, price).forEach { it.doAfterTextChanged { update() } }
    update()
    root.addView(card(box))
    root.addView(card(label(T("Règle d'or : ne risquez jamais plus de 1 à 2 % de votre capital sur un seul trade. Le calcul est une estimation pour un compte en dollars ; vérifiez chez votre courtier."), 12f, C.MUTED)))
    return root
}

// ----------------------------------------------------------------------- Règles, capital, accès

private fun MainActivity.rulesTab(): View {
    val root = vbox()
    val box = vbox()
    box.addView(sectionTitle(T("✅ Mes règles de trading")))
    box.addView(label(T("Elles s'affichent à cocher à chaque nouveau trade. Une règle par ligne."), 12f, C.MUTED))
    val rules = EditText(this).apply {
        setText(Store.tradingRules.joinToString("\n") { T(it) })
        inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
        minLines = 4
    }
    box.addView(rules)
    box.addView(outlinedButton(T("Enregistrer les règles")) {
        Store.tradingRules.clear()
        Store.tradingRules.addAll(rules.text.toString().lines().map { it.trim() }.filter { it.isNotEmpty() })
        Store.save(); toast(T("Règles enregistrées"))
    })
    root.addView(card(box))

    val capBox = vbox()
    capBox.addView(sectionTitle(T("💰 Capital de départ")))
    capBox.addView(label(Fmt.usd(Store.tradingCapital), 18f, C.ACCENT, true))
    capBox.addView(outlinedButton(T("Modifier")) { Dialogs.tradingCapital(this) })
    root.addView(card(capBox))

    val acc = vbox()
    acc.addView(sectionTitle(T("⭐ Mon accès Premium")))
    val exp = Premium.expiry(this)
    acc.addView(label(when {
        Premium.isAdmin() -> T("Administrateur : accès complet")
        exp == null -> "—"
        exp.year == 9999 -> T("Accès à vie")
        else -> TF("Valable jusqu'à fin {0}", Fmt.month(exp))
    }, 14f, C.TEXT, true))
    acc.addView(label(TF("Code appareil : {0}", Premium.deviceCode(this)), 12f, C.MUTED))
    if (Premium.isAdmin()) {
        acc.addView(outlinedButton(T("🔑 Créer un code pour un membre")) { Dialogs.makeCode(this) })
        acc.addView(textButton(T("Quitter le mode administrateur")) { Premium.disableAdmin(); refresh() })
    } else {
        acc.addView(textButton(T("Administrateur")) { Dialogs.admin(this) }.apply { setTextColor(C.MUTED); textSize = 11f })
    }
    root.addView(card(acc))
    return root
}

/** Liste des noms de stratégies déjà utilisées (suggestions). */
fun strategyNames(): List<String> = Store.trades.map { it.strategy }.filter { it.isNotEmpty() }.distinct().sorted()

fun pairNames(): List<String> =
    (Store.trades.map { it.pair } + listOf("EUR/USD", "GBP/USD", "USD/JPY", "XAU/USD", "AUD/USD", "USD/CHF", "USD/CAD", "EUR/JPY", "GBP/JPY", "BTC/USD"))
        .distinct()

val EMOTION_LIST: List<String> get() = EMOTIONS

/** Utilisé par la fenêtre de saisie d'un trade. */
fun MainActivity.ruleCheckboxes(box: LinearLayout, checked: Boolean): List<com.google.android.material.checkbox.MaterialCheckBox> =
    Store.tradingRules.map { r ->
        com.google.android.material.checkbox.MaterialCheckBox(this).apply {
            text = T(r); isChecked = checked; setTextColor(C.TEXT); textSize = 13f
        }.also { box.addView(it) }
    }
