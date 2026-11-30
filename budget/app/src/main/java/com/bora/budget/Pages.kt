package com.bora.budget

import android.content.Intent
import android.provider.Settings
import android.view.View
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import androidx.core.app.NotificationManagerCompat
import androidx.core.widget.doAfterTextChanged
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.google.android.material.materialswitch.MaterialSwitch
import java.time.LocalDate
import java.time.YearMonth
import java.time.temporal.ChronoUnit
import kotlin.math.ceil
import kotlin.math.roundToInt

// ======================================================================= Outils

fun budgetColor(ratio: Double): Int = when {
    ratio > 1.0 -> C.RED
    ratio >= 0.8 -> C.GOLD
    else -> C.GREEN
}

/** Ligne de budget : nom, dépensé / plafond, barre colorée. */
fun MainActivity.budgetRow(category: String, ym: YearMonth): View {
    val limit = Store.budgets[category]
    val spent = Store.spent(category, ym)
    val box = vbox()
    box.setPadding(0, dp(6), 0, dp(6))
    val head = hbox()
    val name = if (category == TOTAL_BUDGET) "💰 " + T("Toutes les dépenses") else T(category)
    head.addView(label(name, 14f, C.TEXT, category == TOTAL_BUDGET), lp(0, WRAP, 1f))
    if (limit == null) {
        head.addView(label(if (spent > 0) Fmt.money(spent) + T(" · définir") else T("définir"), 12f, C.MUTED))
        box.addView(head)
    } else {
        val ratio = spent / limit
        head.addView(label("${Fmt.money(spent)} / ${Fmt.money(limit)}", 12f, budgetColor(ratio)))
        box.addView(head)
        box.addView(ShareBarView(this).apply { this.ratio = ratio.toFloat(); color = budgetColor(ratio) },
            lp(MATCH, dp(7)).apply { topMargin = dp(4) })
        val rest = limit - spent
        box.addView(label(if (rest >= 0) TF("Reste {0}", Fmt.money(rest)) else TF("Dépassé de {0}", Fmt.money(-rest)), 11f, C.MUTED))
    }
    box.setOnClickListener { Dialogs.budget(this, category) }
    return box
}

// ======================================================================= RECHERCHE

fun MainActivity.searchPage(): View {
    val root = vbox()
    val input = EditText(this).apply {
        hint = T("🔎 Catégorie, note, personne, montant…")
        setText(searchQuery)
        setSingleLine()
        setSelection(text.length)
    }
    root.addView(input, lp().apply { setMargins(dp(16), dp(8), dp(16), dp(4)) })
    val results = vbox()
    root.addView(results)

    fun render() {
        results.removeAllViews()
        if (searchQuery.isBlank()) {
            results.addView(card(label(T("Tapez un mot : « loyer », « Maman », « carburant », un montant…"), 14f, C.MUTED)))
            return
        }
        val list = Store.search(searchQuery)
        val sum = vbox()
        sum.addView(label(TF("{0} résultat(s)", list.size), 15f, C.TEXT, true))
        val tot = Store.totals(list)
        Kind.values().filter { (tot[it] ?: 0.0) > 0 }.forEach { k ->
            sum.addView(legendRow(k.color, k.plural, Fmt.money(tot[k] ?: 0.0)))
        }
        results.addView(card(sum))
        if (list.isNotEmpty()) {
            val box = vbox()
            list.take(200).forEach { box.addView(transactionRow(it, true, withYear = true)) }
            results.addView(card(box))
        }
    }
    input.doAfterTextChanged { searchQuery = it?.toString() ?: ""; render() }
    render()
    if (searchQuery.isEmpty()) input.post {
        input.requestFocus()
        (getSystemService(android.content.Context.INPUT_METHOD_SERVICE) as InputMethodManager).showSoftInput(input, InputMethodManager.SHOW_IMPLICIT)
    }
    root.addView(bottomSpace())
    return scroll(root)
}

// ======================================================================= BUDGETS

fun MainActivity.budgetsPage(): View {
    val ym = YearMonth.now()
    val root = vbox()
    root.addView(card(label(T("Fixez un plafond par mois pour chaque type de dépense. La barre devient jaune à 80 % et rouge si vous dépassez. Vous êtes prévenu à chaque saisie."), 13f, C.MUTED)))
    val g = vbox()
    g.addView(sectionTitle(T("Budget global — ") + Fmt.month(ym)))
    g.addView(budgetRow(TOTAL_BUDGET, ym))
    root.addView(card(g))
    val box = vbox()
    box.addView(sectionTitle(T("Par catégorie (touchez pour modifier)")))
    Kind.DEPENSE.categories.forEach { box.addView(budgetRow(it, ym)) }
    root.addView(card(box))
    root.addView(bottomSpace())
    return scroll(root)
}

// ======================================================================= OBJECTIFS D'ÉPARGNE

fun MainActivity.goalsPage(): View {
    val root = vbox()
    if (Store.goals.isEmpty()) {
        root.addView(card(label(T("Mettez de l'argent de côté pour un projet : moto, frais de scolarité, mariage, voyage, fonds d'urgence…\n\nAppuyez sur « Objectif » pour en créer un. L'appli vous dira combien mettre chaque mois."), 14f, C.MUTED)))
    }
    Store.goals.forEach { g -> root.addView(card(goalView(g))) }
    root.addView(bottomSpace())
    return scroll(root)
}

fun MainActivity.goalView(g: Goal, compact: Boolean = false): View {
    val saved = Store.goalSaved(g)
    val ratio = if (g.target > 0) saved / g.target else 0.0
    val box = vbox()
    val head = hbox()
    head.addView(label("🎯 " + g.name, 16f, C.TEXT, true), lp(0, WRAP, 1f))
    head.addView(label("${(ratio * 100).roundToInt()} %", 14f, if (ratio >= 1) C.GREEN else C.GOLD, true))
    box.addView(head)
    box.addView(label(TF("{0} sur {1}", Fmt.money(saved), Fmt.money(g.target)), 13f, C.MUTED))
    box.addView(ShareBarView(this).apply { this.ratio = ratio.toFloat(); color = if (ratio >= 1) C.GREEN else C.BLUE },
        lp(MATCH, dp(9)).apply { topMargin = dp(6); bottomMargin = dp(6) })
    val rest = g.target - saved
    val advice = when {
        rest <= 0 -> T("🎉 Objectif atteint, bravo !")
        g.deadline != null && !g.deadline.isBefore(LocalDate.now()) -> {
            val months = ChronoUnit.MONTHS.between(YearMonth.now(), YearMonth.from(g.deadline)).toInt() + 1
            TF("Reste {0} → mettez {1} par mois jusqu'au {2}", Fmt.money(rest), Fmt.money(ceil(rest / months)), Fmt.shortDay(g.deadline))
        }
        g.deadline != null -> TF("⏰ Date dépassée — reste {0}", Fmt.money(rest))
        else -> TF("Reste {0}", Fmt.money(rest))
    }
    box.addView(label(advice, 13f, if (rest <= 0) C.GREEN else C.TEXT))
    if (!compact) {
        val row = hbox()
        row.addView(outlinedButton(T("+ Verser")) { Dialogs.transaction(this, null, Kind.EPARGNE, presetGoal = g) })
        row.addView(textButton(T("Modifier")) { Dialogs.goal(this, g) })
        box.addView(row)
    } else {
        box.setOnClickListener { openPage(MainActivity.M_GOALS) }
    }
    return box
}

// ======================================================================= DETTES ET PRÊTS

fun MainActivity.debtsPage(): View {
    val root = vbox()
    val open = Store.debts.filter { !it.settled }
    val owedToMe = open.filter { it.theyOweMe }.sumOf { it.amount }
    val iOwe = open.filter { !it.theyOweMe }.sumOf { it.amount }
    val head = vbox()
    head.addView(legendRow(C.GREEN, T("On me doit"), Fmt.money(owedToMe)))
    head.addView(legendRow(C.RED, T("Je dois"), Fmt.money(iOwe)))
    head.addView(label(T("Pour mémoire : ces montants ne changent pas votre solde. Notez le remboursement comme revenu ou dépense si vous voulez qu'il compte."), 11f, C.MUTED).apply { setPadding(0, dp(6), 0, 0) })
    root.addView(card(head))

    fun section(title: String, list: List<Debt>) {
        if (list.isEmpty()) return
        val box = vbox()
        box.addView(sectionTitle(title))
        list.sortedWith(compareBy<Debt> { it.due ?: LocalDate.MAX }.thenBy { it.date }).forEach { box.addView(debtRow(it)) }
        root.addView(card(box))
    }
    section(T("🟢 On me doit"), open.filter { it.theyOweMe })
    section(T("🔴 Je dois"), open.filter { !it.theyOweMe })
    section(T("✅ Remboursés"), Store.debts.filter { it.settled }.sortedByDescending { it.date }.take(15))
    if (Store.debts.isEmpty()) {
        root.addView(card(label(T("Notez l'argent prêté à un ami ou emprunté, avec une date de remboursement. Plus d'oubli ni de malaise !"), 14f, C.MUTED)))
    }
    root.addView(bottomSpace())
    return scroll(root)
}

private fun MainActivity.debtRow(d: Debt): View {
    val row = hbox()
    row.setPadding(0, dp(8), 0, dp(8))
    val mid = vbox()
    mid.addView(label(d.person, 15f, if (d.settled) C.MUTED else C.TEXT, true))
    val late = !d.settled && d.due != null && d.due.isBefore(LocalDate.now())
    val sub = listOfNotNull(
        T("le ") + Fmt.shortDay(d.date),
        d.due?.let { (if (late) T("⚠️ en retard depuis le ") else T("à rendre le ")) + Fmt.shortDay(it) },
        if (d.usd > 0) "💵 " + Fmt.usd(d.usd) else null,
        d.note.ifEmpty { null }
    ).joinToString(" · ")
    mid.addView(label(sub, 12f, if (late) C.RED else C.MUTED))
    row.addView(mid, lp(0, WRAP, 1f))
    row.addView(label(Fmt.money(d.amount), 15f, if (d.settled) C.MUTED else if (d.theyOweMe) C.GREEN else C.RED, true))
    if (!d.settled) row.addView(textButton("✅") {
        d.settled = true; Store.save(); refresh()
        snack(T("Marqué comme remboursé"), T("ANNULER")) { d.settled = false; Store.save(); refresh() }
    })
    row.setOnClickListener { Dialogs.debt(this, d) }
    return row
}

// ======================================================================= OPÉRATIONS AUTOMATIQUES

fun MainActivity.recurringPage(): View {
    val root = vbox()
    root.addView(card(label(T("Ces opérations s'ajoutent toutes seules chaque mois, au jour indiqué : loyer, forfait internet, salaire, aides, tontine… Vous pouvez aussi cocher « Répéter chaque mois » en ajoutant une opération."), 13f, C.MUTED)))
    if (Store.recurring.isNotEmpty()) {
        val box = vbox()
        var monthly = 0.0
        Store.recurring.sortedBy { it.day }.forEach { r ->
            monthly += r.kind.sign * r.amount
            val row = hbox()
            row.setPadding(0, dp(8), 0, dp(8))
            row.addView(label(emojiFor(Transaction(0, r.kind, r.category, 0.0, LocalDate.now(), ME, "")), 22f), lp(dp(40), WRAP))
            val mid = vbox()
            mid.addView(label(T(r.category), 15f, C.TEXT, true))
            mid.addView(label(listOfNotNull(TF("le {0} de chaque mois", r.day),
                if (r.person != ME) TF("pour {0}", r.person) else null, r.note.ifEmpty { null }).joinToString(" · "), 12f, C.MUTED))
            row.addView(mid, lp(0, WRAP, 1f))
            row.addView(label(Fmt.signed(r.kind.sign * r.amount), 15f, r.kind.color, true))
            row.setOnClickListener {
                MaterialAlertDialogBuilder(this)
                    .setTitle(T(r.category))
                    .setMessage(T("Arrêter cette opération automatique ? (les opérations déjà ajoutées restent)"))
                    .setPositiveButton(T("Arrêter")) { _, _ ->
                        Store.delete(r); refresh()
                        snack(T("Opération automatique arrêtée"), T("ANNULER")) { Store.upsert(r); refresh() }
                    }
                    .setNegativeButton(T("Garder"), null).show()
            }
            box.addView(row)
        }
        val tot = hbox()
        tot.addView(label(T("Effet chaque mois"), 14f, C.MUTED, true), lp(0, WRAP, 1f))
        tot.addView(label(Fmt.signed(monthly), 14f, if (monthly >= 0) C.GREEN else C.RED, true))
        box.addView(tot)
        root.addView(card(box))
    }
    root.addView(bottomSpace())
    return scroll(root)
}

// ======================================================================= RAPPELS

fun MainActivity.remindersPage(): View {
    val root = vbox()
    if (!NotificationManagerCompat.from(this).areNotificationsEnabled()) {
        val warn = vbox()
        warn.addView(label(T("⚠️ Les notifications sont désactivées pour HVN GESTION."), 14f, C.GOLD, true))
        warn.addView(outlinedButton(T("Les activer")) {
            startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName))
        })
        root.addView(card(warn))
    }
    val box = vbox()
    fun switch(text: String, sub: String, value: Boolean, onChange: (Boolean) -> Unit) {
        box.addView(MaterialSwitch(this).apply {
            this.text = text
            isChecked = value
            setTextColor(C.TEXT)
            textSize = 15f
            setOnCheckedChangeListener { _, ch -> onChange(ch); Store.save() }
        })
        box.addView(label(sub, 12f, C.MUTED).apply { setPadding(0, 0, 0, dp(10)) })
    }
    switch(T("💸 Rappel du soir"), T("Chaque jour : « As-tu noté tes dépenses ? » avec le total du jour."), Store.remindDaily) {
        Store.remindDaily = it
    }
    box.addView(outlinedButton(TF("🕒 Heure du rappel : {0}", Store.remindDailyTime)) { Dialogs.dailyTime(this) })
    box.addView(View(this), lp(MATCH, dp(10)))
    switch(T("🏡 Visites des amis"), T("La veille à 19 h, puis le jour même (1 h avant si l'heure est connue)."), Store.remindVisits) {
        Store.remindVisits = it
    }
    switch(T("⏰ Tâches du planning"), T("À l'heure prévue pour chaque tâche non faite."), Store.remindTasks) {
        Store.remindTasks = it
    }
    switch(T("💾 Sauvegarde mensuelle"), T("Le 1er de chaque mois, si vous n'avez pas sauvegardé depuis 20 jours."), Store.remindBackup) {
        Store.remindBackup = it
    }
    root.addView(card(box))
    root.addView(bottomSpace())
    return scroll(root)
}

// ======================================================================= SAUVEGARDE

fun MainActivity.backupPage(): View {
    val root = vbox()
    val info = vbox()
    info.addView(label(T("Vos données ne sont que dans ce téléphone. Faites une sauvegarde de temps en temps (sur Google Drive, WhatsApp à vous-même, carte SD…) pour ne rien perdre si vous changez de téléphone."), 13f, C.MUTED))
    info.addView(label(TF("{0} opérations · {1} tâches · {2} visites · {3} objectifs · {4} dettes", Store.transactions.size, Store.tasks.size, Store.visits.size, Store.goals.size, Store.debts.size),
        12f, C.TEXT).apply { setPadding(0, dp(8), 0, 0) })
    root.addView(card(info))

    val box = vbox()
    box.addView(outlinedButton(T("💾 Sauvegarder toutes mes données")) { launchExportJson() })
    box.addView(outlinedButton(T("📂 Restaurer une sauvegarde")) { launchImport() })
    box.addView(outlinedButton(T("📊 Exporter mes opérations pour Excel (CSV)")) { launchExportCsv() })
    root.addView(card(box))

    val last = vbox()
    val lb = Store.lastBackup
    last.addView(label(if (lb == null) T("⚠️ Aucune sauvegarde faite pour l'instant") else TF("✅ Dernière sauvegarde : {0}", Fmt.day(lb)),
        14f, if (lb == null) C.GOLD else C.GREEN, true))
    last.addView(MaterialSwitch(this).apply {
        text = T("Me rappeler chaque mois de sauvegarder")
        isChecked = Store.remindBackup
        setTextColor(C.TEXT)
        setOnCheckedChangeListener { _, ch -> Store.remindBackup = ch; Store.save() }
    })
    last.addView(label(T("Pour changer de téléphone : sauvegardez ici, envoyez le fichier sur le nouveau téléphone (WhatsApp, Drive…), installez HVN GESTION puis « Restaurer une sauvegarde ». Le code de verrouillage n'est pas inclus : remettez-le ensuite."), 12f, C.MUTED)
        .apply { setPadding(0, dp(6), 0, 0) })
    root.addView(card(last))
    root.addView(bottomSpace())
    return scroll(root)
}

// ======================================================================= CONVERTISSEUR $ ⇄ FC

fun MainActivity.converterPage(): View {
    val root = vbox()
    val cur = Store.currency

    // --- Taux du jour
    val top = vbox()
    top.addView(label(T("Taux utilisé"), 13f, C.MUTED))
    top.addView(label("1 $ = ${Fmt.number(Store.rate)} $cur", 26f, C.ACCENT, true))
    top.addView(label(Store.rateDate?.let { T("Mis à jour le ") + Fmt.day(it) } ?: T("Taux par défaut — modifiez-le selon le marché"), 12f, C.MUTED))
    top.addView(outlinedButton(T("✏️ Modifier le taux")) { Dialogs.rate(this) }, lp().apply { topMargin = dp(8) })
    top.addView(outlinedButton(T("🌐 Taux du jour sur internet")) {
        toast(T("Recherche du taux…"))
        RateFetcher.fetch { r ->
            if (r == null) snack(T("Pas de connexion internet"))
            else MaterialAlertDialogBuilder(this)
                .setTitle(T("🌐 Taux officiel trouvé"))
                .setMessage(TF("1 $ = {0} FC (taux officiel du jour). Le taux de la rue peut être différent. Utiliser ce taux ?", Fmt.number(Math.round(r * 100) / 100.0)))
                .setPositiveButton(T("Utiliser")) { _, _ ->
                    Store.rate = Math.round(r * 100) / 100.0; Store.rateDate = LocalDate.now(); Store.save(); refresh()
                }
                .setNegativeButton(T("Garder mon taux"), null).show()
        }
    })
    top.addView(MaterialSwitch(this).apply {
        text = T("Mettre à jour automatiquement chaque jour (internet)")
        isChecked = Store.rateAuto
        setTextColor(C.TEXT); textSize = 13f
        setOnCheckedChangeListener { _, ch -> Store.rateAuto = ch; Store.save() }
    })
    root.addView(card(top))

    // --- Calculatrice dans les deux sens
    val calc = vbox()
    calc.addView(sectionTitle(T("🧮 Convertir")))
    val usdField = EditText(this).apply {
        hint = T("Dollars ($)")
        inputType = android.text.InputType.TYPE_CLASS_NUMBER or android.text.InputType.TYPE_NUMBER_FLAG_DECIMAL
        textSize = 20f
    }
    val localField = EditText(this).apply {
        hint = TF("Francs congolais ({0})", cur)
        inputType = android.text.InputType.TYPE_CLASS_NUMBER or android.text.InputType.TYPE_NUMBER_FLAG_DECIMAL
        textSize = 20f
    }
    calc.addView(label(T("En dollars"), 12f, C.MUTED))
    calc.addView(usdField)
    calc.addView(label("⇅", 20f, C.ACCENT, true).apply { gravity = android.view.Gravity.CENTER })
    calc.addView(label(TF("En {0}", cur), 12f, C.MUTED))
    calc.addView(localField)
    var updating = false
    fun plain(v: Double) = Fmt.number(Math.round(v * 100) / 100.0).replace(" ", "").replace(',', '.')
    usdField.doAfterTextChanged {
        if (updating) return@doAfterTextChanged
        updating = true
        val v = Dialogs.parseAmount(usdField)
        localField.setText(if (v == null) "" else plain(v * Store.rate))
        updating = false
    }
    localField.doAfterTextChanged {
        if (updating) return@doAfterTextChanged
        updating = true
        val v = Dialogs.parseAmount(localField)
        usdField.setText(if (v == null) "" else plain(v / Store.rate))
        updating = false
    }
    root.addView(card(calc))

    // --- Tableau rapide
    val table = vbox()
    table.addView(sectionTitle(T("📋 Tableau rapide")))
    listOf(1.0, 5.0, 10.0, 20.0, 50.0, 100.0, 500.0, 1000.0).forEach { d ->
        val row = hbox()
        row.setPadding(0, dp(4), 0, dp(4))
        row.addView(label(Fmt.usd(d), 15f, C.TEXT, true), lp(0, WRAP, 1f))
        row.addView(label(Fmt.money(d * Store.rate), 15f, C.ACCENT))
        row.setOnClickListener { usdField.setText(plain(d)) }
        table.addView(row)
    }
    root.addView(card(table))

    // --- Mon argent en dollars
    val mine = vbox()
    mine.addView(sectionTitle(T("💵 Mon argent en dollars")))
    val today = LocalDate.now()
    val available = Store.balanceAt(today)
    val savings = Store.savingsAt(today)
    val month = Store.inMonth(YearMonth.now())
    val tot = Store.totals(month)
    mine.addView(legendRow(C.ACCENT, T("Argent disponible"), Fmt.toUsd(available)))
    mine.addView(legendRow(C.BLUE, T("Épargne accumulée"), Fmt.toUsd(savings)))
    mine.addView(legendRow(C.GREEN, T("Revenus ce mois"), Fmt.toUsd(tot[Kind.REVENU] ?: 0.0)))
    mine.addView(legendRow(C.RED, T("Dépenses ce mois"), Fmt.toUsd(tot[Kind.DEPENSE] ?: 0.0)))
    root.addView(card(mine))

    root.addView(bottomSpace())
    return scroll(root)
}

// ======================================================================= À PROPOS

fun MainActivity.aboutPage(): View {
    val root = vbox()
    val version = runCatching { packageManager.getPackageInfo(packageName, 0).versionName }.getOrNull() ?: ""
    val head = vbox()
    head.addView(label("HVN GESTION", 24f, C.ACCENT, true))
    head.addView(label(TF("Version {0}", version), 13f, C.MUTED))
    head.addView(label(T("Gérez vos revenus, dépenses, épargne, dons, comptes Mobile Money, dettes, planning et visites — en francs congolais et en dollars."), 14f)
        .apply { setPadding(0, dp(8), 0, 0) })
    root.addView(card(head))

    val priv = vbox()
    priv.addView(sectionTitle(T("🔒 Confidentialité")))
    priv.addView(label(T("• Vos données restent uniquement dans votre téléphone.\n") +
        T("• Internet sert seulement aux graphiques TradingView (Premium) et au taux du dollar si vous le demandez. Aucune donnée personnelle n'est envoyée : aucun compte, aucune publicité, aucun suivi.\n") +
        T("• Les SMS ne sont jamais lus automatiquement : vous choisissez le message à importer.\n") +
        T("• Les sauvegardes sont des fichiers que vous gardez vous-même.\n") +
        T("• Autorisations : notifications (rappels), redémarrage du téléphone (reprogrammer les rappels) et internet (graphiques, taux)."), 13f, C.TEXT))
    root.addView(card(priv))

    val tips = vbox()
    tips.addView(sectionTitle(T("💡 Astuces")))
    tips.addView(label(T("• Appui long sur une opération : la copier à aujourd'hui.\n") +
        T("• Partager un SMS M-Pesa / Orange Money / Airtel Money vers HVN GESTION pour l'importer.\n") +
        T("• Touchez une tuile de l'accueil pour ajouter vite un revenu, une dépense, de l'épargne ou un don.\n") +
        T("• Menu ⋮ : budgets, objectifs, dettes, comptes, convertisseur $ ⇄ FC, couleurs, langue, sauvegarde."), 13f, C.TEXT))
    root.addView(card(tips))

    root.addView(bottomSpace())
    return scroll(root)
}
