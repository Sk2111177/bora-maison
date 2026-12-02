package com.bora.budget

import android.graphics.Paint
import android.view.Gravity
import android.view.View
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import com.google.android.material.checkbox.MaterialCheckBox
import com.google.android.material.chip.Chip
import com.google.android.material.chip.ChipGroup
import com.google.android.material.progressindicator.LinearProgressIndicator
import java.time.LocalDate
import java.time.YearMonth
import kotlin.math.max
import kotlin.math.roundToInt

// ======================================================================= Outils communs

fun emojiFor(t: Transaction): String = when (t.category) {
    "Loyer" -> "🏠"; "Nourriture" -> "🍲"; "Carburant" -> "⛽"; "Études" -> "🎓"
    "Forfait internet" -> "📶"; "Transport" -> "🚕"; "Électricité / eau" -> "💡"; "Santé" -> "💊"
    "Vêtements" -> "👕"; "Loisirs" -> "🎉"; "Salaire" -> "💼"; "Aides" -> "🤝"; "Bourse" -> "🎓"
    "Vente / commerce" -> "🛒"; "Cadeau reçu" -> "🎁"; "Mon entreprise" -> "🔥"; "Épargne" -> "🐷"; "Tontine" -> "👥"; "Projet" -> "🎯"
    "Don" -> "❤️"; "Famille" -> "👪"; "Lieu de culte" -> "🙏"; "Association" -> "🤲"; "Aide à un proche" -> "🫶"
    else -> when (t.kind) { Kind.REVENU -> "💰"; Kind.DEPENSE -> "🧾"; Kind.EPARGNE -> "🐷"; Kind.DON -> "❤️" }
}

/** Une ligne d'opération : emoji, catégorie, pour qui, montant coloré. */
fun MainActivity.transactionRow(t: Transaction, showDate: Boolean = false, withYear: Boolean = false): View {
    val row = hbox()
    row.setPadding(0, dp(8), 0, dp(8))
    row.addView(label(emojiFor(t), 22f), lp(dp(40), WRAP))
    val mid = vbox()
    mid.addView(label(T(t.category), 15f, C.TEXT, true))
    val sub = buildList {
        if (showDate) add(if (withYear) Fmt.dateYear(t.date) else Fmt.shortDay(t.date))
        if (t.usd > 0) add("💵 " + Fmt.usd(t.usd))
        if (t.account != CASH) Store.account(t.account).let { add(it.emoji + " " + it.displayName) }
        if (t.person != ME) add(TF("pour {0}", t.person))
        if (t.note.isNotEmpty()) add(t.note)
    }.joinToString(" · ")
    if (sub.isNotEmpty()) mid.addView(label(sub, 12f, C.MUTED).apply { maxLines = 2 })
    row.addView(mid, lp(0, WRAP, 1f))
    row.addView(label(Fmt.signed(t.signed), 15f, t.kind.color, true))
    row.setOnClickListener { Dialogs.transaction(this, t) }
    row.setOnLongClickListener { Dialogs.duplicate(this, t); true }
    return row
}

fun MainActivity.chipRow(items: List<Pair<String, Boolean>>, onPick: (Int) -> Unit): View {
    val group = ChipGroup(this).apply { isSingleLine = true; isSingleSelection = true }
    items.forEachIndexed { i, (txt, checked) ->
        group.addView(Chip(this).apply {
            text = txt
            isCheckable = true
            isChecked = checked
            setOnClickListener { onPick(i) }
        })
    }
    return HorizontalScrollView(this).apply {
        isHorizontalScrollBarEnabled = false
        setPadding(dp(12), 0, dp(12), 0)
        clipToPadding = false
        addView(group)
    }
}

// ======================================================================= 1. ACCUEIL

fun MainActivity.homeScreen(): View {
    val ym = Store.month
    val list = Store.inMonth(ym)
    val tot = Store.totals(list)
    val net = list.sumOf { it.signed }
    val root = vbox()

    root.addView(navigator(Fmt.month(ym),
        { Store.month = ym.minusMonths(1); refresh() },
        { Store.month = ym.plusMonths(1); refresh() },
        { Store.month = YearMonth.now(); refresh() }))

    // --- Grande carte : reste du mois + courbe du solde jour par jour
    val big = vbox()
    big.addView(label(T("Reste du mois (revenus − sorties)"), 13f, C.MUTED))
    big.addView(label(Fmt.signed(net), 30f, if (net >= 0) C.GREEN else C.RED, true))
    big.addView(label("≈ " + (if (net < 0) "−" else "") + Fmt.toUsd(kotlin.math.abs(net)), 14f, C.MUTED))
    val endOfMonth = ym.atEndOfMonth()
    val available = Store.balanceAt(endOfMonth)
    big.addView(label(T("💵 Argent disponible au total : ") + Fmt.money(available) + "  (≈ " + Fmt.toUsd(available) + ")", 13f, C.TEXT))
    big.addView(label(T("🐷 Épargne accumulée : ") + Fmt.money(Store.savingsAt(endOfMonth)), 13f, C.BLUE))

    val lastDay = if (ym == YearMonth.now()) LocalDate.now().dayOfMonth else ym.lengthOfMonth()
    var running = Store.balanceAt(ym.atDay(1).minusDays(1))
    val byDay = list.groupBy { it.date.dayOfMonth }
    val daily = (1..lastDay).map { d -> running += byDay[d]?.sumOf { it.signed } ?: 0.0; running }
    if (list.isNotEmpty()) {
        big.addView(LineChartView(this).apply {
            color = if (net >= 0) C.GREEN else C.RED
            labels = (1..lastDay).map { it.toString() }
            this.values = daily
        }, lp(MATCH, dp(130)).apply { topMargin = dp(8) })
    }
    if (ym == YearMonth.now()) {
        val today = LocalDate.now()
        val daysLeft = ym.lengthOfMonth() - today.dayOfMonth
        val pending = Store.recurring.filter { it.last.isBefore(ym) && it.day > today.dayOfMonth }
            .sumOf { it.kind.sign * it.amount }
        val variable = list.filter { (it.kind == Kind.DEPENSE || it.kind == Kind.DON) && !it.note.endsWith("🔁") }
            .sumOf { it.amount }
        val perDay = variable / today.dayOfMonth
        val forecast = net + pending - perDay * daysLeft
        if (list.isNotEmpty()) {
            big.addView(label(TF("🔮 Prévision fin du mois : {0}", Fmt.signed(forecast)), 13f,
                if (forecast >= 0) C.GREEN else C.RED, true).apply { setPadding(0, dp(6), 0, 0) })
            big.addView(label(TF("Vous dépensez en moyenne {0} par jour", Fmt.money(perDay)) +
                (if (pending != 0.0) TF(" · automatiques à venir {0}", Fmt.signed(pending)) else ""), 11f, C.MUTED))
        }
    }
    big.addView(textButton(TF("💱 1 $ = {0} {1} · convertir", Fmt.number(Store.rate), Store.currency)) {
        openPage(MainActivity.M_CONVERT)
    }.apply { setTextColor(C.ACCENT); textSize = 12f })
    root.addView(card(big))

    // --- 4 tuiles : revenus, dépenses, épargne, dons
    Kind.values().toList().chunked(2).forEach { pair ->
        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; setPadding(dp(6), 0, dp(6), 0) }
        pair.forEach { k ->
            val tile = vbox()
            tile.addView(label(k.plural, 12f, C.MUTED))
            tile.addView(label(Fmt.money(tot[k] ?: 0.0), 17f, k.color, true))
            tile.addView(label("≈ " + Fmt.toUsd(tot[k] ?: 0.0), 11f, C.MUTED))
            tile.addView(label(T("+ ajouter"), 12f, C.MUTED).apply { setPadding(0, dp(4), 0, 0) })
            val c = card(tile, 12)
            c.layoutParams = lp(0, WRAP, 1f).apply { setMargins(dp(6), dp(6), dp(6), dp(6)) }
            c.setOnClickListener { Dialogs.transaction(this, null, k) }
            row.addView(c)
        }
        root.addView(row)
    }

    // --- Mon entreprise (vente de gaz)
    root.addView(businessHomeCard())

    // --- Mes comptes (espèces, M-Pesa, Orange Money, Airtel Money…)
    run {
        val box = vbox()
        val h = hbox()
        h.addView(sectionTitle(T("📱 Mes comptes")), lp(0, WRAP, 1f))
        h.addView(textButton(T("📩 SMS")) { Dialogs.smsImport(this, null) }.apply { textSize = 12f })
        h.addView(textButton("⇄") { Dialogs.transfer(this, null) })
        box.addView(h)
        Store.accounts.forEach { a ->
            val bal = Store.accountBalance(a.id, endOfMonth)
            box.addView(legendRow(a.color, a.emoji + " " + a.displayName, Fmt.money(bal)))
        }
        box.setOnClickListener { openPage(MainActivity.M_ACCOUNTS) }
        root.addView(card(box))
    }

    // --- Rappel de sauvegarde
    val lastB = Store.lastBackup
    if (Store.transactions.size >= 10 && (lastB == null || lastB.isBefore(LocalDate.now().minusDays(30)))) {
        val box = vbox()
        box.addView(label("💾 " + (if (lastB == null) T("Vous n'avez encore jamais sauvegardé vos données.")
            else TF("Dernière sauvegarde il y a plus d'un mois ({0}).", Fmt.dateYear(lastB))), 14f, C.GOLD, true))
        box.addView(textButton(T("Sauvegarder maintenant")) { launchExportJson() }.apply { setTextColor(C.ACCENT) })
        root.addView(card(box))
    }

    // --- Budgets
    if (Store.budgets.isNotEmpty()) {
        val box = vbox()
        val bh = hbox()
        bh.addView(sectionTitle(T("🎯 Mes budgets")), lp(0, WRAP, 1f))
        bh.addView(textButton(T("Gérer")) { openPage(MainActivity.M_BUDGETS) })
        box.addView(bh)
        Store.budgets.keys.sortedBy { if (it == TOTAL_BUDGET) "" else it }.forEach { box.addView(budgetRow(it, ym)) }
        root.addView(card(box))
    }

    // --- Objectifs d'épargne
    Store.goals.filter { Store.goalSaved(it) < it.target }.take(2).forEach { root.addView(card(goalView(it, compact = true))) }

    // --- Dettes
    val openDebts = Store.debts.filter { !it.settled }
    if (openDebts.isNotEmpty()) {
        val box = vbox()
        box.addView(sectionTitle(T("🤝 Dettes et prêts")))
        box.addView(legendRow(C.GREEN, T("On me doit"), Fmt.money(openDebts.filter { it.theyOweMe }.sumOf { it.amount })))
        box.addView(legendRow(C.RED, T("Je dois"), Fmt.money(openDebts.filter { !it.theyOweMe }.sumOf { it.amount })))
        val late = openDebts.count { it.due != null && it.due.isBefore(LocalDate.now()) }
        if (late > 0) box.addView(label(TF("⚠️ {0} remboursement(s) en retard", late), 13f, C.GOLD))
        box.setOnClickListener { openPage(MainActivity.M_DEBTS) }
        root.addView(card(box))
    }

    // --- Raccourcis vers les nouveautés si rien n'est configuré
    if (Store.budgets.isEmpty() || Store.goals.isEmpty() || Store.recurring.isEmpty()) {
        val box = vbox()
        box.addView(sectionTitle(T("✨ Pour aller plus loin")))
        if (Store.recurring.isEmpty()) box.addView(textButton(T("🔁 Ajouter le loyer / le salaire automatiquement")) { openPage(MainActivity.M_RECUR) })
        if (Store.budgets.isEmpty()) box.addView(textButton(T("🎯 Fixer un budget par mois")) { openPage(MainActivity.M_BUDGETS) })
        if (Store.goals.isEmpty()) box.addView(textButton(T("🐷 Créer un objectif d'épargne")) { openPage(MainActivity.M_GOALS) })
        root.addView(card(box))
    }

    // --- Dépenses par personne
    val out = list.filter { it.kind == Kind.DEPENSE || it.kind == Kind.DON }
    if (out.isNotEmpty() && Store.people.isNotEmpty()) {
        val box = vbox()
        box.addView(sectionTitle(T("👥 Dépenses par personne")))
        val byPerson = out.groupBy { it.person }.mapValues { e -> e.value.sumOf { it.amount } }
            .toList().sortedByDescending { it.second }
        val maxV = byPerson.maxOf { it.second }
        byPerson.forEach { (p, v) ->
            val line = hbox()
            line.addView(label(T(p), 14f), lp(0, WRAP, 1f))
            line.addView(label(Fmt.money(v), 14f, C.MUTED))
            box.addView(line)
            box.addView(ShareBarView(this).apply { ratio = (v / maxV).toFloat(); color = C.GOLD },
                lp(MATCH, dp(6)).apply { bottomMargin = dp(8); topMargin = dp(2) })
        }
        root.addView(card(box))
    }

    // --- Top des dépenses du mois
    val dep = list.filter { it.kind == Kind.DEPENSE }
    if (dep.isNotEmpty()) {
        val box = vbox()
        box.addView(sectionTitle(T("🔥 Où part mon argent ce mois-ci")))
        val byCat = dep.groupBy { it.category }.mapValues { e -> e.value.sumOf { it.amount } }
            .toList().sortedByDescending { it.second }.take(5)
        val total = dep.sumOf { it.amount }
        byCat.forEach { (cat, v) ->
            val line = hbox()
            line.addView(label(emojiFor(dep.first { it.category == cat }) + "  " + T(cat), 14f), lp(0, WRAP, 1f))
            line.addView(label("${Fmt.money(v)}  (${(v / total * 100).roundToInt()} %)", 13f, C.MUTED))
            box.addView(line)
            box.addView(ShareBarView(this).apply { ratio = (v / total).toFloat(); color = C.RED },
                lp(MATCH, dp(6)).apply { bottomMargin = dp(8); topMargin = dp(2) })
        }
        root.addView(card(box))
    }

    // --- Aujourd'hui : tâches et visites
    val today = LocalDate.now()
    val todo = Store.tasksOn(today)
    val nextVisits = Store.upcomingVisits(today, 3)
    if (todo.isNotEmpty() || nextVisits.isNotEmpty()) {
        val box = vbox()
        box.addView(sectionTitle(T("📅 Aujourd'hui et bientôt")))
        if (todo.isNotEmpty()) {
            box.addView(label(TF("✅ {0}/{1} tâches faites aujourd'hui", todo.count { it.done }, todo.size), 14f).apply {
                setOnClickListener { planningDay = today; goTo(MainActivity.TAB_PLAN) }
            })
        }
        nextVisits.forEach { v ->
            box.addView(label("🏡 ${Fmt.shortDay(v.date)} ${v.time} — ${v.friend}", 14f).apply {
                setPadding(0, dp(4), 0, 0)
                setOnClickListener { selectedVisitDay = v.date; goTo(MainActivity.TAB_VISITS) }
            })
        }
        root.addView(card(box))
    }

    // --- Dernières opérations
    val box = vbox()
    box.addView(sectionTitle(T("🕑 Dernières opérations")))
    if (list.isEmpty()) {
        box.addView(label(T("Aucune opération ce mois-ci.\nAppuyez sur « Ajouter » pour commencer."), 14f, C.MUTED))
    } else {
        list.take(6).forEach { box.addView(transactionRow(it, true)) }
        if (list.size > 6) box.addView(textButton(TF("Tout voir ({0})", list.size)) { goTo(MainActivity.TAB_OPS) })
    }
    root.addView(card(box))

    root.addView(bottomSpace())
    return scroll(root)
}

// ======================================================================= 2. OPÉRATIONS

fun MainActivity.opsScreen(): View {
    val ym = Store.month
    val root = vbox()
    root.addView(navigator(Fmt.month(ym),
        { Store.month = ym.minusMonths(1); refresh() },
        { Store.month = ym.plusMonths(1); refresh() },
        { Store.month = YearMonth.now(); refresh() }))

    val kinds = listOf<Kind?>(null) + Kind.values()
    root.addView(chipRow(kinds.map { (it?.plural ?: T("Tout")) to (it == opsFilter) }) { i ->
        opsFilter = kinds[i]; refresh()
    })
    if (Store.people.isNotEmpty()) {
        val ppl = listOf<String?>(null) + Store.allPeople
        root.addView(chipRow(ppl.map { (if (it == null) T("Tout le monde") else T(it)) to (it == opsPerson) }) { i ->
            opsPerson = ppl[i]; refresh()
        })
    } else opsPerson = null
    val accs = listOf<String?>(null) + Store.accounts.map { it.id }
    root.addView(chipRow(accs.map { id ->
        (if (id == null) T("Tous les comptes") else Store.account(id).let { it.emoji + " " + it.displayName }) to (id == opsAccount)
    }) { i -> opsAccount = accs[i]; refresh() })

    val list = Store.inMonth(ym).filter {
        (opsFilter == null || it.kind == opsFilter) && (opsPerson == null || it.person == opsPerson) &&
            (opsAccount == null || it.account == opsAccount)
    }
    val sum = list.sumOf { it.signed }
    root.addView(label(TF("{0} opération(s) · total {1}", list.size, Fmt.signed(sum)), 13f, C.MUTED).apply {
        setPadding(dp(16), dp(6), dp(16), dp(2))
    })

    if (list.isEmpty()) {
        root.addView(card(label(T("Rien à afficher.\nAppuyez sur « Ajouter » pour saisir un revenu, une dépense (loyer, nourriture, carburant, études, internet…), de l'épargne ou un don."), 14f, C.MUTED)))
    }
    list.groupBy { it.date }.forEach { (d, items) ->
        val box = vbox()
        val head = hbox()
        head.addView(label(Fmt.day(d), 13f, C.MUTED, true), lp(0, WRAP, 1f))
        head.addView(label(Fmt.signed(items.sumOf { it.signed }), 12f, C.MUTED))
        box.addView(head)
        items.forEach { box.addView(transactionRow(it)) }
        root.addView(card(box, 12))
    }
    root.addView(bottomSpace())
    return scroll(root)
}

// ======================================================================= 3. GRAPHIQUES

fun MainActivity.chartsScreen(): View {
    val root = vbox()
    val now = YearMonth.now()
    val spanAll = max(1, (now.year - Store.firstMonth().year) * 12 + now.monthValue - Store.firstMonth().monthValue + 1)
    val options = listOf(3, 6, 12, 0)
    root.addView(chipRow(options.map { (if (it == 0) T("Tout") else TF("{0} mois", it)) to (it == chartMonths) }) { i ->
        chartMonths = options[i]; refresh()
    }.apply { setPadding(dp(12), dp(8), dp(12), 0) })

    val n = if (chartMonths == 0) spanAll else chartMonths
    val months = (n - 1 downTo 0).map { now.minusMonths(it.toLong()) }
    val monthLabels = months.map { Fmt.shortMonth(it) }

    // --- Bougies (style Forex) du solde
    val candles = months.map { m ->
        val open = Store.balanceAt(m.atDay(1).minusDays(1))
        var run = open; var hi = open; var lo = open
        Store.transactions.filter { YearMonth.from(it.date) == m }.groupBy { it.date }.toSortedMap().forEach { (_, items) ->
            run += items.sumOf { it.signed }
            hi = max(hi, run); lo = kotlin.math.min(lo, run)
        }
        Candle(Fmt.shortMonth(m), open, run, hi, lo)
    }
    val c1 = vbox()
    c1.addView(sectionTitle(T("📈 Mon argent disponible (bougies)")))
    val last = candles.last()
    val change = last.close - last.open
    c1.addView(label(TF("Maintenant : {0}   {1} ce mois", Fmt.money(last.close), Fmt.signed(change)), 13f, if (change >= 0) C.GREEN else C.RED))
    c1.addView(CandleChartView(this).apply { this.candles = candles }, lp(MATCH, dp(220)).apply { topMargin = dp(8) })
    c1.addView(label(T("Une bougie = un mois. Verte : le mois finit plus haut qu'il n'a commencé. Rouge : j'ai plus dépensé que gagné. Les traits montrent le plus haut et le plus bas du mois."), 11f, C.MUTED))
    root.addView(card(c1))

    // --- Revenus / dépenses / épargne par mois
    val c2 = vbox()
    c2.addView(sectionTitle(T("📊 Entrées et sorties par mois")))
    val per = months.map { m -> Store.totals(Store.inMonth(m)) }
    c2.addView(BarChartView(this).apply {
        this.labels = monthLabels
        colors = listOf(C.GREEN, C.RED, C.BLUE, C.PURPLE)
        series = per.map { t -> listOf(t[Kind.REVENU] ?: 0.0, t[Kind.DEPENSE] ?: 0.0, t[Kind.EPARGNE] ?: 0.0, t[Kind.DON] ?: 0.0) }
    }, lp(MATCH, dp(200)))
    Kind.values().forEach { k -> c2.addView(legendRow(k.color, k.plural, T("total ") + Fmt.money(per.sumOf { it[k] ?: 0.0 }))) }
    root.addView(card(c2))

    // --- Épargne cumulée
    val c3 = vbox()
    c3.addView(sectionTitle(T("🐷 Mon épargne qui grandit")))
    c3.addView(LineChartView(this).apply {
        color = C.BLUE
        this.labels = monthLabels
        values = months.map { Store.savingsAt(it.atEndOfMonth()) }
    }, lp(MATCH, dp(180)))
    root.addView(card(c3))

    // --- Taux d'épargne
    val c4 = vbox()
    c4.addView(sectionTitle(T("🎯 Part du revenu mise de côté")))
    c4.addView(LineChartView(this).apply {
        color = C.GOLD
        this.labels = monthLabels
        values = per.map { t ->
            val rev = t[Kind.REVENU] ?: 0.0
            if (rev <= 0) 0.0 else ((t[Kind.EPARGNE] ?: 0.0) / rev * 100)
        }
    }, lp(MATCH, dp(150)))
    c4.addView(label(T("En % du revenu de chaque mois (objectif conseillé : 10 % ou plus)."), 11f, C.MUTED))
    root.addView(card(c4))

    // --- Répartition des dépenses (anneau)
    val periodTx = Store.transactions.filter { YearMonth.from(it.date) in months }
    val dep = periodTx.filter { it.kind == Kind.DEPENSE }
    val c5 = vbox()
    c5.addView(sectionTitle(T("🍩 Répartition de mes dépenses")))
    val byCat = dep.groupBy { it.category }.mapValues { e -> e.value.sumOf { it.amount } }.toList().sortedByDescending { it.second }
    val total = dep.sumOf { it.amount }
    c5.addView(DonutChartView(this).apply {
        slices = byCat.mapIndexed { i, (_, v) -> v to C.PALETTE[i % C.PALETTE.size] }
        centerText = Fmt.compact(total)
        centerSub = Store.currency
    }, lp(MATCH, dp(200)))
    byCat.forEachIndexed { i, (cat, v) ->
        c5.addView(legendRow(C.PALETTE[i % C.PALETTE.size], T(cat), "${Fmt.money(v)} · ${(v / total * 100).roundToInt()} %"))
    }
    root.addView(card(c5))

    // --- Où est mon argent (par compte)
    val byAcc = Store.accounts.map { it to Store.accountBalance(it.id) }.filter { it.second > 0 }
    if (byAcc.isNotEmpty()) {
        val tot = byAcc.sumOf { it.second }
        val c7 = vbox()
        c7.addView(sectionTitle(T("📱 Où est mon argent")))
        c7.addView(DonutChartView(this).apply {
            slices = byAcc.map { it.second to it.first.color }
            centerText = Fmt.compact(tot); centerSub = Store.currency
        }, lp(MATCH, dp(180)))
        byAcc.forEach { (a, v) ->
            c7.addView(legendRow(a.color, a.emoji + " " + a.displayName, "${Fmt.money(v)} · ${(v / tot * 100).roundToInt()} %"))
        }
        root.addView(card(c7))
    }

    // --- Par personne
    if (Store.people.isNotEmpty()) {
        val out = periodTx.filter { it.kind == Kind.DEPENSE || it.kind == Kind.DON }
        val byP = out.groupBy { it.person }.mapValues { e -> e.value.sumOf { it.amount } }.toList().sortedByDescending { it.second }
        val tp = out.sumOf { it.amount }
        val c6 = vbox()
        c6.addView(sectionTitle(T("👥 Pour qui je dépense")))
        c6.addView(DonutChartView(this).apply {
            slices = byP.mapIndexed { i, (_, v) -> v to C.PALETTE[(i + 4) % C.PALETTE.size] }
            centerText = Fmt.compact(tp); centerSub = Store.currency
        }, lp(MATCH, dp(180)))
        byP.forEachIndexed { i, (p, v) ->
            c6.addView(legendRow(C.PALETTE[(i + 4) % C.PALETTE.size], T(p), "${Fmt.money(v)} · ${(v / tp * 100).roundToInt()} %"))
        }
        root.addView(card(c6))
    }

    root.addView(View(this), lp(MATCH, dp(24)))
    return scroll(root)
}

// ======================================================================= 4. PLANNING (to-do)

fun MainActivity.planningScreen(): View {
    val day = planningDay
    val today = LocalDate.now()
    val root = vbox()
    root.addView(navigator(Fmt.day(day),
        { planningDay = day.minusDays(1); refresh() },
        { planningDay = day.plusDays(1); refresh() },
        { planningDay = today; refresh() }))
    if (day != today) {
        root.addView(textButton(T("↩ Revenir à aujourd'hui")) { planningDay = today; refresh() }.apply {
            setTextColor(C.ACCENT)
        }, lp(WRAP, WRAP).apply { gravity = Gravity.CENTER_HORIZONTAL })
    }

    val tasks = Store.tasksOn(day)
    val done = tasks.count { it.done }
    val head = vbox()
    head.addView(label(if (tasks.isEmpty()) T("Aucune tâche prévue") else TF("{0} / {1} tâches faites", done, tasks.size), 15f, C.TEXT, true))
    head.addView(LinearProgressIndicator(this).apply {
        max = kotlin.math.max(1, tasks.size); progress = done
        setIndicatorColor(C.ACCENT); trackColor = C.GRID
        trackCornerRadius = dp(4); trackThickness = dp(8)
    }, lp().apply { topMargin = dp(8) })
    if (tasks.isNotEmpty() && done == tasks.size) head.addView(label(T("🎉 Bravo, journée terminée !"), 14f, C.GOLD).apply { setPadding(0, dp(8), 0, 0) })
    root.addView(card(head))

    val box = vbox()
    if (tasks.isEmpty()) {
        box.addView(label(T("Planifiez votre journée : appuyez sur « Tâche » pour ajouter ce que vous devez faire (cours, courses, rendez-vous…)."), 14f, C.MUTED))
    }
    tasks.forEach { t ->
        val row = hbox()
        val cb = MaterialCheckBox(this).apply {
            text = (if (t.time.isNotEmpty()) "${t.time}  ·  " else "") + t.title
            textSize = 15f
            isChecked = t.done
            setTextColor(if (t.done) C.MUTED else C.TEXT)
            paintFlags = if (t.done) paintFlags or Paint.STRIKE_THRU_TEXT_FLAG else paintFlags and Paint.STRIKE_THRU_TEXT_FLAG.inv()
            setOnCheckedChangeListener { _, ch -> t.done = ch; Store.save(); refresh() }
        }
        row.addView(cb, lp(0, WRAP, 1f))
        row.addView(textButton("✏️") { Dialogs.task(this, day, t) })
        box.addView(row)
    }
    root.addView(card(box))

    val late = tasks.filter { !it.done }
    if (late.isNotEmpty() && !day.isAfter(today)) {
        root.addView(outlinedButton(TF("➡ Reporter les {0} tâche(s) non faite(s) à demain", late.size)) {
            late.forEach { Store.upsert(it.copy(date = day.plusDays(1))) }
            refresh()
        }, lp().apply { setMargins(dp(12), dp(6), dp(12), 0) })
    }
    root.addView(bottomSpace())
    return scroll(root)
}

// ======================================================================= 5. VISITES (calendrier)

fun MainActivity.visitsScreen(): View {
    val ym = visitMonth
    val root = vbox()
    root.addView(navigator(Fmt.month(ym),
        { visitMonth = ym.minusMonths(1); refresh() },
        { visitMonth = ym.plusMonths(1); refresh() },
        { selectedVisitDay = LocalDate.now(); refresh() }))

    val cal = MonthCalendarView(this).apply {
        month = ym
        selected = selectedVisitDay
        marks = Store.visits.groupingBy { it.date }.eachCount()
        onSelect = { d -> selectedVisitDay = d; refresh() }
    }
    root.addView(card(cal.apply { layoutParams = lp(MATCH, dp(290)) }, 8))

    val day = selectedVisitDay
    val box = vbox()
    box.addView(sectionTitle("🏡 " + Fmt.day(day)))
    val list = Store.visitsOn(day)
    if (list.isEmpty()) box.addView(label(T("Aucune visite ce jour-là. Appuyez sur « Visite » pour en ajouter une."), 14f, C.MUTED))
    list.forEach { box.addView(visitRow(it, false)) }
    root.addView(card(box))

    val next = Store.upcomingVisits(LocalDate.now(), 8)
    if (next.isNotEmpty()) {
        val b2 = vbox()
        b2.addView(sectionTitle(T("⏭ Prochaines visites")))
        next.forEach { b2.addView(visitRow(it, true)) }
        root.addView(card(b2))
    }

    val friends = Store.visits.groupingBy { it.friend }.eachCount().toList().sortedByDescending { it.second }.take(5)
    if (friends.isNotEmpty()) {
        val b3 = vbox()
        b3.addView(sectionTitle(T("⭐ Amis qui viennent le plus")))
        friends.forEach { (f, c) -> b3.addView(legendRow(C.GOLD, f, TF("{0} visite(s)", c))) }
        root.addView(card(b3))
    }
    root.addView(bottomSpace())
    return scroll(root)
}

private fun MainActivity.visitRow(v: Visit, showDate: Boolean): View {
    val row = hbox()
    row.setPadding(0, dp(8), 0, dp(8))
    row.addView(label(if (v.time.isEmpty()) "—" else v.time, 14f, C.GOLD, true), lp(dp(56), WRAP))
    val mid = vbox()
    mid.addView(label(v.friend, 15f, C.TEXT, true))
    val sub = listOfNotNull(if (showDate) Fmt.shortDay(v.date) else null, v.note.ifEmpty { null }).joinToString(" · ")
    if (sub.isNotEmpty()) mid.addView(label(sub, 12f, C.MUTED))
    row.addView(mid, lp(0, WRAP, 1f))
    row.setOnClickListener { Dialogs.visit(this, v.date, v) }
    return row
}
