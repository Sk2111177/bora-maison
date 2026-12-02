package com.bora.budget

import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import java.time.LocalDate
import java.time.YearMonth
import kotlin.math.roundToInt

/** Montant en $ suivi de son équivalent en monnaie locale : « 22 $ (≈ 52 800 FC) ». */
fun usdWithLocal(v: Double) = Fmt.usd(v) + "  (≈ " + Fmt.money(v * Store.rate) + ")"

fun saleSummary(s: Sale): String = s.items.joinToString(", ") { i ->
    "${i.qty} × " + (Store.product(i.productId)?.name?.let { T(it) } ?: "?")
}

fun paymentEmoji(p: String) = Store.accounts.firstOrNull { it.type == p }?.emoji ?: if (p == CASH) "💵" else "📱"

private val BIZ_TABS = listOf("🏠 Résumé", "🧾 Ventes", "📦 Stock", "📈 Évolution")

fun MainActivity.businessPage(): View {
    val root = vbox()
    root.addView(chipRow(BIZ_TABS.mapIndexed { i, s -> T(s) to (i == bizTab) }) { i -> bizTab = i; refresh() }
        .apply { setPadding(dp(12), dp(8), dp(12), 0) })
    root.addView(when (bizTab) {
        1 -> salesTab()
        2 -> stockTab()
        3 -> evolutionTab()
        else -> summaryTab()
    })
    root.addView(bottomSpace())
    return scroll(root)
}

// ----------------------------------------------------------------------- Résumé

private fun MainActivity.summaryTab(): View {
    val root = vbox()
    val today = LocalDate.now()
    val cash = Store.bizCash()
    val stockV = Store.stockValue()

    val head = vbox()
    head.addView(label(T("💰 Argent en caisse"), 13f, C.MUTED))
    head.addView(label(Fmt.usd(cash), 30f, if (cash >= 0) C.ACCENT else C.RED, true))
    head.addView(label("≈ " + Fmt.money(cash * Store.rate), 13f, C.MUTED))
    head.addView(legendRow(C.BLUE, T("📦 Valeur du stock (prix d'achat)"), Fmt.usd(stockV)))
    head.addView(legendRow(C.GREEN, T("Total : caisse + stock"), Fmt.usd(cash + stockV)))
    root.addView(card(head))

    val actions = vbox()
    fun pair(a: View, b: View) {
        val r = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        r.addView(a, lp(0, WRAP, 1f).apply { rightMargin = dp(6) }); r.addView(b, lp(0, WRAP, 1f))
        actions.addView(r)
    }
    pair(outlinedButton(T("🧾 + Vente")) { Dialogs.sale(this, null) }, outlinedButton(T("📦 Approvisionner")) { Dialogs.restock(this, null, null) })
    pair(outlinedButton(T("💸 Dépense")) { Dialogs.bizExpense(this, null) }, outlinedButton(T("👤 Retrait pour moi")) { Dialogs.withdrawal(this, null) })
    root.addView(card(actions, 10))

    // Aujourd'hui
    val todaySales = Store.sales.filter { it.date == today }
    val t = vbox()
    t.addView(sectionTitle(T("📅 Aujourd'hui")))
    if (todaySales.isEmpty()) t.addView(label(T("Aucune vente pour l'instant aujourd'hui."), 14f, C.MUTED))
    else {
        Store.products.forEach { p ->
            val q = todaySales.sumOf { s -> s.items.filter { it.productId == p.id }.sumOf { it.qty } }
            if (q > 0) t.addView(legendRow(C.ACCENT, T(p.name), TF("{0} vendue(s)", q)))
        }
        t.addView(legendRow(C.GREEN, T("Chiffre d'affaires"), Fmt.usd(todaySales.sumOf { it.total })))
        t.addView(legendRow(C.GOLD, T("Bénéfice"), Fmt.usd(todaySales.sumOf { it.profit })))
    }
    root.addView(card(t))

    // Ce mois
    val ym = YearMonth.now()
    val mSales = Store.sales.filter { YearMonth.from(it.date) == ym }
    val mMoves = Store.bizMoves.filter { YearMonth.from(it.date) == ym }
    val revenue = mSales.sumOf { it.total }
    val gross = mSales.sumOf { it.profit }
    val expenses = mMoves.filter { !it.withdrawal }.sumOf { it.amount }
    val m = vbox()
    m.addView(sectionTitle("🗓️ " + Fmt.month(ym)))
    m.addView(legendRow(C.GREEN, T("Chiffre d'affaires"), Fmt.usd(revenue)))
    m.addView(legendRow(C.ACCENT, T("Bouteilles vendues"), mSales.sumOf { it.qty }.toString()))
    m.addView(legendRow(C.GOLD, T("Bénéfice sur les ventes"), Fmt.usd(gross)))
    m.addView(legendRow(C.RED, T("Dépenses de l'entreprise"), Fmt.usd(expenses)))
    m.addView(legendRow(if (gross - expenses >= 0) C.GREEN else C.RED, T("Bénéfice net"), usdWithLocal(gross - expenses)))
    m.addView(legendRow(C.PURPLE, T("Retraits pour moi"), Fmt.usd(mMoves.filter { it.withdrawal }.sumOf { it.amount })))
    root.addView(card(m))

    // Stock
    val st = vbox()
    st.addView(sectionTitle(T("📦 Stock")))
    Store.products.forEach { p ->
        val q = Store.stock(p)
        st.addView(legendRow(if (q <= p.alertAt) C.RED else C.GREEN, T(p.name),
            if (q <= p.alertAt) TF("⚠️ {0} (stock bas)", q) else q.toString()))
    }
    st.setOnClickListener { bizTab = 2; refresh() }
    root.addView(card(st))

    if (Store.products.any { it.buyPrice <= 0 }) {
        root.addView(card(label(T("⚠️ Indiquez le prix d'achat de chaque produit (onglet Stock) pour que le bénéfice soit juste."), 13f, C.GOLD, true))
            .apply { setOnClickListener { bizTab = 2; refresh() } })
    }

    // Derniers mouvements
    data class Mv(val date: LocalDate, val id: Long, val title: String, val amount: Double, val open: () -> Unit)
    val mv = mutableListOf<Mv>()
    Store.sales.forEach { s -> mv.add(Mv(s.date, s.id, "🧾 " + saleSummary(s), s.total) { Dialogs.sale(this, s) }) }
    Store.restocks.forEach { r -> mv.add(Mv(r.date, r.id, "📦 " + TF("{0} × {1}", r.qty, T(Store.product(r.productId)?.name ?: "?")), -r.total) { Dialogs.restock(this, r, null) }) }
    Store.bizMoves.forEach { x -> mv.add(Mv(x.date, x.id, (if (x.withdrawal) "👤 " else "💸 ") + T(x.label), -x.amount) {
        if (x.withdrawal) Dialogs.withdrawal(this, x) else Dialogs.bizExpense(this, x) }) }
    if (mv.isNotEmpty()) {
        val box = vbox()
        box.addView(sectionTitle(T("🕑 Derniers mouvements")))
        mv.sortedWith(compareByDescending<Mv> { it.date }.thenByDescending { it.id }).take(10).forEach { x ->
            val row = hbox(); row.setPadding(0, dp(6), 0, dp(6))
            val mid = vbox()
            mid.addView(label(x.title, 14f, C.TEXT, true).apply { maxLines = 2 })
            mid.addView(label(Fmt.shortDay(x.date), 12f, C.MUTED))
            row.addView(mid, lp(0, WRAP, 1f))
            row.addView(label(signedUsd(x.amount), 14f, if (x.amount >= 0) C.GREEN else C.RED, true))
            row.setOnClickListener { x.open() }
            box.addView(row)
        }
        root.addView(card(box))
    }

    root.addView(textButton(T("⚙ Nom de l'entreprise et fonds de caisse")) { Dialogs.bizSettings(this) }.apply { setTextColor(C.MUTED) },
        lp(WRAP, WRAP).apply { gravity = Gravity.CENTER_HORIZONTAL })
    return root
}

// ----------------------------------------------------------------------- Ventes

private fun MainActivity.salesTab(): View {
    val root = vbox()
    val periods = listOf("Aujourd'hui", "7 jours", "Ce mois", "Tout")
    root.addView(chipRow(periods.mapIndexed { i, p -> T(p) to (i == bizPeriod) }) { i -> bizPeriod = i; refresh() })
    val today = LocalDate.now()
    val list = Store.sales.filter {
        when (bizPeriod) {
            0 -> it.date == today
            1 -> !it.date.isBefore(today.minusDays(6))
            2 -> YearMonth.from(it.date) == YearMonth.now()
            else -> true
        }
    }.sortedWith(compareByDescending<Sale> { it.date }.thenByDescending { it.id })

    val sum = vbox()
    sum.addView(label(TF("{0} vente(s) · {1} bouteille(s)", list.size, list.sumOf { it.qty }), 14f, C.TEXT, true))
    sum.addView(legendRow(C.GREEN, T("Chiffre d'affaires"), usdWithLocal(list.sumOf { it.total })))
    sum.addView(legendRow(C.GOLD, T("Bénéfice"), Fmt.usd(list.sumOf { it.profit })))
    root.addView(card(sum))

    if (list.isEmpty()) root.addView(card(label(T("Aucune vente sur cette période. Appuyez sur « Vente » pour en ajouter une."), 14f, C.MUTED)))
    list.groupBy { it.date }.forEach { (d, items) ->
        val box = vbox()
        val h = hbox()
        h.addView(label(Fmt.day(d), 13f, C.MUTED, true), lp(0, WRAP, 1f))
        h.addView(label(TF("{0} · bénéfice {1}", Fmt.usd(items.sumOf { it.total }), Fmt.usd(items.sumOf { it.profit })), 12f, C.MUTED))
        box.addView(h)
        items.forEach { s ->
            val row = hbox(); row.setPadding(0, dp(8), 0, dp(8))
            row.addView(label(paymentEmoji(s.payment), 20f), lp(dp(36), WRAP))
            val mid = vbox()
            mid.addView(label(saleSummary(s), 15f, C.TEXT, true))
            val sub = listOfNotNull(s.client.ifEmpty { null }, s.note.ifEmpty { null }).joinToString(" · ")
            if (sub.isNotEmpty()) mid.addView(label(sub, 12f, C.MUTED))
            row.addView(mid, lp(0, WRAP, 1f))
            row.addView(label(Fmt.usd(s.total), 15f, C.GREEN, true))
            row.setOnClickListener { Dialogs.sale(this, s) }
            row.setOnLongClickListener {
                val copy = s.copy(id = Store.newId(), date = LocalDate.now())
                Store.upsert(copy); refresh()
                snack(T("📋 Vente copiée à aujourd'hui"), T("ANNULER")) { Store.delete(copy); refresh() }
                true
            }
            box.addView(row)
        }
        root.addView(card(box, 12))
    }
    return root
}

// ----------------------------------------------------------------------- Stock

private fun MainActivity.stockTab(): View {
    val root = vbox()
    Store.products.forEach { p ->
        val q = Store.stock(p)
        val box = vbox()
        val h = hbox()
        h.addView(label("🛢️ " + T(p.name), 16f, C.TEXT, true), lp(0, WRAP, 1f))
        h.addView(label(q.toString(), 26f, if (q <= p.alertAt) C.RED else C.ACCENT, true))
        box.addView(h)
        if (q <= p.alertAt) box.addView(label(TF("⚠️ Stock bas (alerte à {0})", p.alertAt), 12f, C.RED, true))
        box.addView(legendRow(C.GREEN, T("Prix de vente"), Fmt.usd(p.sellPrice)))
        box.addView(legendRow(C.BLUE, T("Prix d'achat"), if (p.buyPrice > 0) Fmt.usd(p.buyPrice) else T("à indiquer")))
        if (p.buyPrice > 0) {
            val margin = p.sellPrice - p.buyPrice
            box.addView(legendRow(C.GOLD, T("Bénéfice par unité"),
                "${Fmt.usd(margin)} · ${(margin / p.sellPrice * 100).roundToInt()} %"))
            box.addView(legendRow(C.MUTED, T("Valeur du stock"), Fmt.usd(maxOf(0, q) * p.buyPrice)))
        }
        val r = hbox()
        r.addView(outlinedButton(T("📦 Approvisionner")) { Dialogs.restock(this, null, p) }, lp(0, WRAP, 1f).apply { rightMargin = dp(6) })
        r.addView(outlinedButton(T("✏️ Modifier")) { Dialogs.product(this, p) }, lp(0, WRAP, 1f))
        box.addView(r, lp().apply { topMargin = dp(6) })
        root.addView(card(box))
    }
    val hist = Store.restocks.sortedByDescending { it.date }.take(15)
    if (hist.isNotEmpty()) {
        val box = vbox()
        box.addView(sectionTitle(T("📦 Derniers approvisionnements")))
        hist.forEach { r ->
            val row = hbox(); row.setPadding(0, dp(6), 0, dp(6))
            val mid = vbox()
            mid.addView(label(TF("{0} × {1}", r.qty, T(Store.product(r.productId)?.name ?: "?")), 14f, C.TEXT, true))
            mid.addView(label(Fmt.shortDay(r.date) + " · " + TF("{0} l'unité", Fmt.usd(r.unitCost)) +
                (if (r.note.isNotEmpty()) " · " + r.note else ""), 12f, C.MUTED))
            row.addView(mid, lp(0, WRAP, 1f))
            row.addView(label("−" + Fmt.usd(r.total), 14f, C.RED, true))
            row.setOnClickListener { Dialogs.restock(this, r, null) }
            box.addView(row)
        }
        root.addView(card(box))
    }
    return root
}

// ----------------------------------------------------------------------- Évolution

private fun MainActivity.evolutionTab(): View {
    val root = vbox()
    val opts = listOf("7 jours", "30 jours", "6 mois", "12 mois")
    root.addView(chipRow(opts.mapIndexed { i, o -> T(o) to (i == bizEvo) }) { i -> bizEvo = i; refresh() })
    val today = LocalDate.now()
    val daily = bizEvo <= 1

    data class Bucket(val label: String, val from: LocalDate, val to: LocalDate)
    val buckets = if (daily) {
        val n = if (bizEvo == 0) 7 else 30
        (n - 1 downTo 0).map { today.minusDays(it.toLong()) }.map { Bucket(it.dayOfMonth.toString(), it, it) }
    } else {
        val n = if (bizEvo == 2) 6 else 12
        (n - 1 downTo 0).map { YearMonth.now().minusMonths(it.toLong()) }.map { Bucket(Fmt.shortMonth(it), it.atDay(1), it.atEndOfMonth()) }
    }
    val from = buckets.first().from
    val periodSales = Store.sales.filter { !it.date.isBefore(from) }
    fun inB(d: LocalDate, b: Bucket) = !d.isBefore(b.from) && !d.isAfter(b.to)

    val c1 = vbox()
    c1.addView(sectionTitle(T("📊 Chiffre d'affaires et bénéfice")))
    c1.addView(BarChartView(this).apply {
        labels = buckets.map { it.label }
        colors = listOf(C.GREEN, C.GOLD)
        series = buckets.map { b ->
            val s = periodSales.filter { inB(it.date, b) }
            listOf(s.sumOf { it.total }, s.sumOf { it.profit })
        }
    }, lp(MATCH, dp(200)))
    c1.addView(legendRow(C.GREEN, T("Chiffre d'affaires"), Fmt.usd(periodSales.sumOf { it.total })))
    c1.addView(legendRow(C.GOLD, T("Bénéfice sur les ventes"), Fmt.usd(periodSales.sumOf { it.profit })))
    root.addView(card(c1))

    val c2 = vbox()
    c2.addView(sectionTitle(T("💰 Argent en caisse")))
    c2.addView(LineChartView(this).apply {
        color = C.ACCENT
        labels = buckets.map { it.label }
        values = buckets.map { Store.bizCash(it.to) }
    }, lp(MATCH, dp(170)))
    root.addView(card(c2))

    if (periodSales.isNotEmpty()) {
        val byProd = Store.products.map { p ->
            Triple(p, periodSales.sumOf { s -> s.items.filter { it.productId == p.id }.sumOf { it.qty } },
                periodSales.sumOf { s -> s.items.filter { it.productId == p.id }.sumOf { it.total } })
        }.filter { it.second > 0 }
        val tot = byProd.sumOf { it.third }
        val c3 = vbox()
        c3.addView(sectionTitle(T("🍩 Ventes par produit")))
        c3.addView(DonutChartView(this).apply {
            slices = byProd.mapIndexed { i, x -> x.third to C.PALETTE[(i + 3) % C.PALETTE.size] }
            centerText = Fmt.usd(tot); centerSub = TF("{0} vendues", byProd.sumOf { it.second })
        }, lp(MATCH, dp(180)))
        byProd.forEachIndexed { i, (p, q, v) ->
            c3.addView(legendRow(C.PALETTE[(i + 3) % C.PALETTE.size], T(p.name), TF("{0} · {1} vendue(s)", Fmt.usd(v), q)))
        }
        root.addView(card(c3))

        val days = periodSales.groupBy { it.date }
        val best = days.maxByOrNull { e -> e.value.sumOf { it.total } }
        val nDays = if (daily) buckets.size else java.time.temporal.ChronoUnit.DAYS.between(from, today).toInt() + 1
        val c4 = vbox()
        c4.addView(sectionTitle(T("⭐ En résumé")))
        c4.addView(legendRow(C.ACCENT, T("Moyenne par jour"), Fmt.usd(periodSales.sumOf { it.total } / maxOf(1, nDays))))
        c4.addView(legendRow(C.ACCENT, T("Bouteilles par jour"), Fmt.number((periodSales.sumOf { it.qty } * 10.0 / maxOf(1, nDays)).roundToInt() / 10.0)))
        c4.addView(legendRow(C.ACCENT, T("Vente moyenne"), Fmt.usd(periodSales.sumOf { it.total } / periodSales.size)))
        best?.let { (d, l) -> c4.addView(legendRow(C.GREEN, T("Meilleur jour"), Fmt.shortDay(d) + " · " + Fmt.usd(l.sumOf { it.total }))) }
        periodSales.groupBy { it.payment }.forEach { (pay, l) ->
            c4.addView(legendRow(Store.accounts.firstOrNull { it.type == pay }?.color ?: C.MUTED,
                paymentEmoji(pay) + " " + (Store.accounts.firstOrNull { it.type == pay }?.displayName ?: pay), Fmt.usd(l.sumOf { it.total })))
        }
        root.addView(card(c4))
    }

    val exp = Store.bizMoves.filter { !it.withdrawal && !it.date.isBefore(from) }
    if (exp.isNotEmpty()) {
        val c5 = vbox()
        c5.addView(sectionTitle(T("💸 Dépenses de l'entreprise")))
        exp.groupBy { it.label }.map { it.key to it.value.sumOf { x -> x.amount } }.sortedByDescending { it.second }
            .forEach { (l, v) -> c5.addView(legendRow(C.RED, T(l), Fmt.usd(v))) }
        root.addView(card(c5))
    }
    return root
}

/** Carte « Mon entreprise » sur l'accueil. */
fun MainActivity.businessHomeCard(): View {
    val box = vbox()
    val h = hbox()
    h.addView(sectionTitle("🔥 " + T(Store.bizName)), lp(0, WRAP, 1f))
    h.addView(textButton(T("+ Vente")) { Dialogs.sale(this, null) }.apply { setTextColor(C.ACCENT) })
    box.addView(h)
    if (Store.sales.isEmpty() && Store.restocks.isEmpty()) {
        box.addView(label(T("Suivez vos ventes de gaz, votre stock, votre caisse et vos bénéfices."), 13f, C.MUTED))
    } else {
        val today = Store.sales.filter { it.date == LocalDate.now() }
        box.addView(legendRow(C.ACCENT, T("💰 Argent en caisse"), Fmt.usd(Store.bizCash())))
        box.addView(legendRow(C.GREEN, T("Ventes aujourd'hui"), TF("{0} · {1} bouteille(s)", Fmt.usd(today.sumOf { it.total }), today.sumOf { it.qty })))
        val low = Store.products.filter { Store.stock(it) <= it.alertAt }
        if (low.isNotEmpty()) box.addView(label(TF("⚠️ Stock bas : {0}", low.joinToString(", ") { T(it.name) }), 13f, C.RED, true))
    }
    box.setOnClickListener { openPage(MainActivity.M_BUSINESS) }
    return card(box)
}

/** Confirmation de suppression avec « ANNULER ». */
fun MainActivity.confirmDelete(message: String, onDelete: () -> Unit) {
    MaterialAlertDialogBuilder(this).setMessage(message)
        .setPositiveButton(T("Supprimer")) { _, _ -> onDelete() }
        .setNegativeButton(T("Non"), null).show()
}
