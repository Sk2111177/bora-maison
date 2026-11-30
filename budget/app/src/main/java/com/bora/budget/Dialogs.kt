package com.bora.budget

import android.app.DatePickerDialog
import android.app.TimePickerDialog
import android.content.DialogInterface
import android.text.InputType
import android.view.View
import android.widget.ArrayAdapter
import android.widget.AutoCompleteTextView
import android.widget.EditText
import android.widget.Spinner
import com.google.android.material.checkbox.MaterialCheckBox
import com.google.android.material.chip.Chip
import com.google.android.material.chip.ChipGroup
import androidx.core.widget.doAfterTextChanged
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import java.time.LocalDate
import java.time.YearMonth
import java.util.Locale
import kotlin.math.roundToInt

object Dialogs {

    private fun MainActivity.pickDate(start: LocalDate, onPick: (LocalDate) -> Unit) {
        DatePickerDialog(this, { _, y, m, d -> onPick(LocalDate.of(y, m + 1, d)) },
            start.year, start.monthValue - 1, start.dayOfMonth).show()
    }

    private fun MainActivity.pickTime(current: String, onPick: (String) -> Unit) {
        val parts = current.split(":")
        val h = parts.getOrNull(0)?.toIntOrNull() ?: 9
        val m = parts.getOrNull(1)?.toIntOrNull() ?: 0
        TimePickerDialog(this, { _, hh, mm -> onPick(String.format(Locale.FRENCH, "%02d:%02d", hh, mm)) }, h, m, true).show()
    }

    private fun MainActivity.spinner(items: List<String>, selected: String?): Spinner =
        Spinner(this).apply {
            adapter = ArrayAdapter(this@spinner, android.R.layout.simple_spinner_dropdown_item, items)
            val i = items.indexOf(selected)
            if (i >= 0) setSelection(i)
        }

    private fun MainActivity.field(hint: String, value: String = "", type: Int = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES) =
        EditText(this).apply {
            this.hint = hint
            setText(value)
            inputType = type
        }

    private fun MainActivity.amountField(hint: String, v: Double?) =
        field(hint, v?.let { Fmt.number(it).replace(" ", "").replace(',', '.') } ?: "",
            InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL)

    fun parseAmount(e: EditText): Double? =
        e.text.toString().replace(" ", "").replace(',', '.').toDoubleOrNull()?.takeIf { it > 0 }

    private fun MainActivity.small(text: String) = label(text, 12f, C.MUTED).apply { setPadding(0, dp(10), 0, 0) }

    /** Petits boutons de montants rapides (+1 000, +5 000…). */
    private val QUICK_LOCAL = listOf(1000.0, 5000.0, 10000.0, 20000.0, 50000.0, 100000.0)
    private val QUICK_USD = listOf(1.0, 5.0, 10.0, 20.0, 50.0, 100.0)

    private fun MainActivity.quickAmounts(target: EditText, values: List<Double> = QUICK_LOCAL): View {
        val g = ChipGroup(this).apply { isSingleLine = true }
        values.forEach { v ->
            g.addView(Chip(this).apply {
                text = "+" + Fmt.number(v)
                setOnClickListener {
                    val cur = parseAmount(target) ?: 0.0
                    target.setText(Fmt.number(cur + v).replace(" ", "").replace(',', '.'))
                    target.setSelection(target.text.length)
                }
            })
        }
        return android.widget.HorizontalScrollView(this).apply { isHorizontalScrollBarEnabled = false; addView(g) }
    }

    /** Champ montant avec choix de la monnaie (FC ou $) et conversion automatique au taux du jour. */
    private class MoneyInput(val input: EditText, private val usdMode: () -> Boolean, private val existingFc: Double?, private val existingUsd: Double) {
        val isUsd: Boolean get() = usdMode()
        /** Montant saisi, dans la monnaie choisie. */
        val typed: Double? get() = Dialogs.parseAmount(input)
        /** Montant en monnaie locale (converti si saisi en $). */
        val local: Double?
            get() {
                val v = typed ?: return null
                if (!isUsd) return v
                // Même montant en $ qu'avant : on garde la conversion d'origine (ancien taux)
                if (existingFc != null && existingUsd > 0 && v == existingUsd) return existingFc
                return v * Store.rate
            }
        val usd: Double get() = if (isUsd) typed ?: 0.0 else 0.0
    }

    private fun MainActivity.moneyInput(box: android.widget.LinearLayout, existingFc: Double?, existingUsd: Double): MoneyInput {
        var usdMode = existingUsd > 0
        val chips = ChipGroup(this).apply { isSingleSelection = true; isSelectionRequired = true }
        val local = Chip(this).apply { id = View.generateViewId(); text = Store.currency; isCheckable = true; isChecked = !usdMode }
        val dollar = Chip(this).apply { id = View.generateViewId(); text = "$ Dollar"; isCheckable = true; isChecked = usdMode }
        chips.addView(local); chips.addView(dollar)
        val head = hbox()
        head.addView(chips, lp(0, WRAP, 1f))
        val rateBtn = textButton("1 $ = ${Fmt.number(Store.rate)} ${Store.currency}") {}
        rateBtn.textSize = 12f
        head.addView(rateBtn)
        box.addView(head)

        val amount = amountField("", if (usdMode) existingUsd else existingFc)
        box.addView(amount)
        val conv = label("", 13f, C.ACCENT, true)
        box.addView(conv)
        val quick = android.widget.FrameLayout(this)
        box.addView(quick)

        fun update() {
            amount.hint = if (usdMode) "Montant en dollars ($)" else "Montant (${Store.currency})"
            rateBtn.text = "1 $ = ${Fmt.number(Store.rate)} ${Store.currency}"
            val v = parseAmount(amount)
            conv.text = when {
                v == null -> ""
                usdMode -> "= " + Fmt.money(v * Store.rate)
                else -> "≈ " + Fmt.toUsd(v)
            }
        }
        fun rebuildQuick() {
            quick.removeAllViews()
            quick.addView(quickAmounts(amount, if (usdMode) QUICK_USD else QUICK_LOCAL))
        }
        chips.setOnCheckedStateChangeListener { _, ids ->
            val nowUsd = ids.firstOrNull() == dollar.id
            if (nowUsd == usdMode) return@setOnCheckedStateChangeListener
            // On convertit le montant déjà tapé dans l'autre monnaie
            parseAmount(amount)?.let { v ->
                val c = if (nowUsd) v / Store.rate else v * Store.rate
                amount.setText(Fmt.number(Math.round(c * 100) / 100.0).replace(" ", "").replace(',', '.'))
            }
            usdMode = nowUsd
            rebuildQuick(); update()
        }
        rateBtn.setOnClickListener { rate(this) { update() } }
        amount.doAfterTextChanged { update() }
        rebuildQuick(); update()
        return MoneyInput(amount, { usdMode }, existingFc, existingUsd)
    }

    // ------------------------------------------------------------------ Taux du dollar
    fun rate(act: MainActivity, onDone: (() -> Unit)? = null): Unit = with(act) {
        val box = vbox(20)
        box.addView(label("Combien de ${Store.currency} pour 1 dollar ?", 14f))
        val f = amountField("Taux (ex. : 2400)", Store.rate)
        box.addView(f)
        Store.rateDate?.let { box.addView(label("Dernière mise à jour : " + Fmt.day(it), 12f, C.MUTED)) }
        box.addView(label("Les opérations déjà saisies en $ gardent le taux du jour où elles ont été notées.", 11f, C.MUTED)
            .apply { setPadding(0, dp(8), 0, 0) })
        val dlg = MaterialAlertDialogBuilder(this)
            .setTitle("💱 Taux du dollar")
            .setView(box)
            .setPositiveButton("Enregistrer", null)
            .setNegativeButton("Annuler", null)
            .show()
        dlg.getButton(DialogInterface.BUTTON_POSITIVE).setOnClickListener {
            val v = parseAmount(f)
            if (v == null) { f.error = "Entrez un taux"; return@setOnClickListener }
            Store.rate = v; Store.rateDate = LocalDate.now(); Store.save()
            dlg.dismiss()
            onDone?.invoke()
            refresh()
            snack("💱 Nouveau taux : 1 $ = ${Fmt.number(v)} ${Store.currency}")
        }
    }

    // ------------------------------------------------------------------ Couleurs
    fun colors(act: MainActivity): Unit = with(act) {
        val box = vbox(16)
        var dlg: androidx.appcompat.app.AlertDialog? = null
        Palettes.all.forEach { p ->
            val row = hbox()
            row.setPadding(dp(8), dp(12), dp(8), dp(12))
            listOf(p.bg, p.card, p.accent, C.GREEN, C.RED).forEach { col ->
                row.addView(View(this).apply {
                    background = android.graphics.drawable.GradientDrawable().apply {
                        shape = android.graphics.drawable.GradientDrawable.OVAL
                        setColor(col); setStroke(dp(1), 0xFF555555.toInt())
                    }
                }, lp(dp(22), dp(22)).apply { rightMargin = dp(6) })
            }
            row.addView(label(p.name, 15f, C.TEXT, p.key == Store.theme).apply { setPadding(dp(8), 0, 0, 0) }, lp(0, WRAP, 1f))
            if (p.key == Store.theme) row.addView(label("✓", 18f, C.ACCENT, true))
            row.setOnClickListener {
                dlg?.dismiss()
                if (p.key != Store.theme) {
                    Store.theme = p.key; Store.save()
                    recreate()   // relance l'écran avec les nouvelles couleurs
                }
            }
            box.addView(row)
        }
        dlg = MaterialAlertDialogBuilder(this)
            .setTitle("🎨 Couleurs de l'appli")
            .setView(scroll(box))
            .setNegativeButton("Fermer", null)
            .show()
    }

    // ------------------------------------------------------------------ Opération
    fun transaction(
        act: MainActivity, existing: Transaction?, presetKind: Kind = Kind.DEPENSE,
        repeat: Boolean = false, presetGoal: Goal? = null
    ): Unit = with(act) {
        var kind = existing?.kind ?: presetKind
        var date = existing?.date ?: defaultDate()

        val box = vbox(20)
        box.addView(label("Type", 12f, C.MUTED))
        val chips = ChipGroup(this).apply { isSingleSelection = true; isSelectionRequired = true }
        val chipIds = mutableMapOf<Int, Kind>()
        Kind.values().forEach { k ->
            val chip = Chip(this).apply {
                id = View.generateViewId()
                text = k.label
                isCheckable = true
                isChecked = k == kind
            }
            chipIds[chip.id] = k
            chips.addView(chip)
        }
        box.addView(chips)

        val money = moneyInput(box, existing?.amount, existing?.usd ?: 0.0)
        val amount = money.input

        box.addView(small("Catégorie"))
        var category = spinner(kind.categories, existing?.category ?: if (presetGoal != null) "Projet" else null)
        box.addView(category)

        // Objectif d'épargne (visible seulement pour l'épargne)
        val goalLabel = small("Pour quel objectif ?")
        val goalNames = listOf("Aucun") + Store.goals.map { it.name }
        val preGoal = Store.goals.firstOrNull { it.id == (existing?.goalId ?: presetGoal?.id ?: 0L) }
        val goalSpin = spinner(goalNames, preGoal?.name ?: "Aucun")
        box.addView(goalLabel); box.addView(goalSpin)
        fun updateGoalVisibility() {
            val v = if (kind == Kind.EPARGNE && Store.goals.isNotEmpty()) View.VISIBLE else View.GONE
            goalLabel.visibility = v; goalSpin.visibility = v
        }
        updateGoalVisibility()

        box.addView(small("Pour qui ?"))
        val person = spinner(Store.allPeople, existing?.person ?: ME)
        box.addView(person)

        val dateBtn = outlinedButton("📅  " + Fmt.day(date)) {}
        dateBtn.setOnClickListener { pickDate(date) { date = it; dateBtn.text = "📅  " + Fmt.day(it) } }
        box.addView(dateBtn, lp().apply { topMargin = dp(10) })

        val note = field("Note (facultatif)", existing?.note ?: "")
        box.addView(note)

        val repeatBox = MaterialCheckBox(this).apply {
            text = "🔁 Répéter chaque mois (loyer, forfait, salaire…)"
            isChecked = repeat
            setTextColor(C.TEXT)
        }
        if (existing == null) box.addView(repeatBox)

        chips.setOnCheckedStateChangeListener { _, ids ->
            val k = ids.firstOrNull()?.let { chipIds[it] } ?: return@setOnCheckedStateChangeListener
            kind = k
            val idx = box.indexOfChild(category)
            box.removeView(category)
            category = spinner(k.categories, null)
            box.addView(category, idx)
            updateGoalVisibility()
        }

        val b = MaterialAlertDialogBuilder(this)
            .setTitle(if (existing == null) (if (repeat) "Opération automatique" else "Nouvelle opération") else "Modifier l'opération")
            .setView(scroll(box))
            .setPositiveButton("Enregistrer", null)
            .setNegativeButton("Annuler", null)
        if (existing != null) b.setNeutralButton("Supprimer", null)
        val dlg = b.show()

        dlg.getButton(DialogInterface.BUTTON_POSITIVE).setOnClickListener {
            val v = money.local
            if (v == null) { amount.error = "Entrez un montant"; return@setOnClickListener }
            val goalId = if (kind == Kind.EPARGNE && goalSpin.selectedItemPosition > 0)
                Store.goals[goalSpin.selectedItemPosition - 1].id else 0L
            val rawNote = note.text.toString().trim()
            val repeating = existing == null && repeatBox.isChecked
            val t = Transaction(existing?.id ?: Store.newId(), kind, category.selectedItem as String, v, date,
                person.selectedItem as String, if (repeating) "$rawNote 🔁".trim() else rawNote, goalId, money.usd)
            Store.upsert(t)
            if (repeating) {
                Store.upsert(Recurring(Store.newId(), t.kind, t.category, t.amount, t.person, rawNote,
                    t.date.dayOfMonth, YearMonth.from(t.date)))
            }
            dlg.dismiss(); refresh()
            val warn = budgetWarning(t)
            if (warn != null) snack(warn)
            else if (repeating) snack("🔁 Sera ajoutée automatiquement le ${t.date.dayOfMonth} de chaque mois")
        }
        if (existing != null) dlg.getButton(DialogInterface.BUTTON_NEUTRAL).setOnClickListener {
            Store.delete(existing); dlg.dismiss(); refresh()
            snack("Opération supprimée", "ANNULER") { Store.upsert(existing); refresh() }
        }
    }

    /** Message d'alerte si un budget approche ou dépasse sa limite. */
    fun budgetWarning(t: Transaction): String? {
        if (t.kind != Kind.DEPENSE) return null
        val ym = YearMonth.from(t.date)
        for (cat in listOf(t.category, TOTAL_BUDGET)) {
            val limit = Store.budgets[cat] ?: continue
            val spent = Store.spent(cat, ym)
            val name = if (cat == TOTAL_BUDGET) "global" else cat
            val pct = (spent / limit * 100).roundToInt()
            if (spent > limit) return "⚠️ Budget $name dépassé : ${Fmt.money(spent)} / ${Fmt.money(limit)}"
            if (pct >= 80) return "⚠️ Budget $name utilisé à $pct % (reste ${Fmt.money(limit - spent)})"
        }
        return null
    }

    /** Appui long sur une opération : la dupliquer à la date d'aujourd'hui. */
    fun duplicate(act: MainActivity, t: Transaction) {
        val copy = t.copy(id = Store.newId(), date = LocalDate.now())
        Store.upsert(copy)
        act.refresh()
        act.snack("📋 « ${t.category} » copiée à aujourd'hui", "ANNULER") { Store.delete(copy); act.refresh() }
    }

    // ------------------------------------------------------------------ Tâche
    fun task(act: MainActivity, day: LocalDate, existing: Task?): Unit = with(act) {
        var time = existing?.time ?: ""
        var date = existing?.date ?: day
        val box = vbox(20)
        val title = field("Que faut-il faire ?", existing?.title ?: "")
        box.addView(title)
        val timeBtn = outlinedButton(if (time.isEmpty()) "🕒  Sans heure" else "🕒  $time") {}
        timeBtn.setOnClickListener { pickTime(time) { time = it; timeBtn.text = "🕒  $it" } }
        box.addView(timeBtn, lp().apply { topMargin = dp(10) })
        box.addView(textButton("Retirer l'heure") { time = ""; timeBtn.text = "🕒  Sans heure" })
        val dateBtn = outlinedButton("📅  " + Fmt.day(date)) {}
        dateBtn.setOnClickListener { pickDate(date) { date = it; dateBtn.text = "📅  " + Fmt.day(it) } }
        box.addView(dateBtn)
        box.addView(label("Avec une heure, vous recevez une notification au bon moment.", 11f, C.MUTED))

        val b = MaterialAlertDialogBuilder(this)
            .setTitle(if (existing == null) "Nouvelle tâche" else "Modifier la tâche")
            .setView(scroll(box))
            .setPositiveButton("Enregistrer", null)
            .setNegativeButton("Annuler", null)
        if (existing != null) b.setNeutralButton("Supprimer", null)
        val dlg = b.show()
        dlg.getButton(DialogInterface.BUTTON_POSITIVE).setOnClickListener {
            val txt = title.text.toString().trim()
            if (txt.isEmpty()) { title.error = "Écrivez la tâche"; return@setOnClickListener }
            Store.upsert(Task(existing?.id ?: Store.newId(), date, time, txt, existing?.done ?: false))
            dlg.dismiss(); refresh()
        }
        if (existing != null) dlg.getButton(DialogInterface.BUTTON_NEUTRAL).setOnClickListener {
            Store.delete(existing); dlg.dismiss(); refresh()
            snack("Tâche supprimée", "ANNULER") { Store.upsert(existing); refresh() }
        }
    }

    // ------------------------------------------------------------------ Visite
    fun visit(act: MainActivity, day: LocalDate, existing: Visit?): Unit = with(act) {
        var time = existing?.time ?: ""
        var date = existing?.date ?: day
        val box = vbox(20)
        val friend = AutoCompleteTextView(this).apply {
            hint = "Nom de l'ami(e)"
            setText(existing?.friend ?: "")
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_WORDS
            threshold = 1
            setAdapter(ArrayAdapter(this@with, android.R.layout.simple_dropdown_item_1line, Store.friendNames()))
        }
        box.addView(friend)
        val dateBtn = outlinedButton("📅  " + Fmt.day(date)) {}
        dateBtn.setOnClickListener { pickDate(date) { date = it; dateBtn.text = "📅  " + Fmt.day(it) } }
        box.addView(dateBtn, lp().apply { topMargin = dp(10) })
        val timeBtn = outlinedButton(if (time.isEmpty()) "🕒  Heure (facultatif)" else "🕒  $time") {}
        timeBtn.setOnClickListener { pickTime(time) { time = it; timeBtn.text = "🕒  $it" } }
        box.addView(timeBtn)
        val note = field("Note : repas, motif, à préparer…", existing?.note ?: "")
        box.addView(note)
        box.addView(label("Rappel la veille à 19 h et le jour même.", 11f, C.MUTED))

        val b = MaterialAlertDialogBuilder(this)
            .setTitle(if (existing == null) "Nouvelle visite" else "Modifier la visite")
            .setView(scroll(box))
            .setPositiveButton("Enregistrer", null)
            .setNegativeButton("Annuler", null)
        if (existing != null) b.setNeutralButton("Supprimer", null)
        val dlg = b.show()
        dlg.getButton(DialogInterface.BUTTON_POSITIVE).setOnClickListener {
            val name = friend.text.toString().trim()
            if (name.isEmpty()) { friend.error = "Entrez le nom"; return@setOnClickListener }
            Store.upsert(Visit(existing?.id ?: Store.newId(), date, time, name, note.text.toString().trim()))
            selectedVisitDay = date
            dlg.dismiss(); refresh()
        }
        if (existing != null) dlg.getButton(DialogInterface.BUTTON_NEUTRAL).setOnClickListener {
            Store.delete(existing); dlg.dismiss(); refresh()
            snack("Visite supprimée", "ANNULER") { Store.upsert(existing); refresh() }
        }
    }

    // ------------------------------------------------------------------ Budget d'une catégorie
    fun budget(act: MainActivity, category: String): Unit = with(act) {
        val box = vbox(20)
        val name = if (category == TOTAL_BUDGET) "toutes les dépenses" else category
        box.addView(label("Combien au maximum par mois pour $name ?", 14f))
        val amount = amountField("Plafond (${Store.currency})", Store.budgets[category])
        box.addView(amount)
        box.addView(quickAmounts(amount))
        val last = Store.spent(category, YearMonth.now().minusMonths(1))
        if (last > 0) box.addView(label("Le mois dernier : ${Fmt.money(last)}", 12f, C.MUTED).apply { setPadding(0, dp(8), 0, 0) })
        val dlg = MaterialAlertDialogBuilder(this)
            .setTitle("🎯 Budget")
            .setView(box)
            .setPositiveButton("Enregistrer", null)
            .setNeutralButton("Retirer", null)
            .setNegativeButton("Annuler", null)
            .show()
        dlg.getButton(DialogInterface.BUTTON_POSITIVE).setOnClickListener {
            val v = parseAmount(amount)
            if (v == null) { amount.error = "Entrez un montant"; return@setOnClickListener }
            Store.budgets[category] = v; Store.save(); dlg.dismiss(); refresh()
        }
        dlg.getButton(DialogInterface.BUTTON_NEUTRAL).setOnClickListener {
            Store.budgets.remove(category); Store.save(); dlg.dismiss(); refresh()
        }
    }

    // ------------------------------------------------------------------ Objectif d'épargne
    fun goal(act: MainActivity, existing: Goal?): Unit = with(act) {
        var deadline = existing?.deadline
        val box = vbox(20)
        val name = field("Nom de l'objectif (ex. : Moto, Frais de scolarité)", existing?.name ?: "")
        box.addView(name)
        val target = amountField("Montant à atteindre (${Store.currency})", existing?.target)
        box.addView(target)
        val dl = outlinedButton(deadline?.let { "🏁  Pour le " + Fmt.day(it) } ?: "🏁  Date limite (facultatif)") {}
        dl.setOnClickListener {
            pickDate(deadline ?: LocalDate.now().plusMonths(6)) { deadline = it; dl.text = "🏁  Pour le " + Fmt.day(it) }
        }
        box.addView(dl, lp().apply { topMargin = dp(10) })

        val b = MaterialAlertDialogBuilder(this)
            .setTitle(if (existing == null) "Nouvel objectif" else "Modifier l'objectif")
            .setView(scroll(box))
            .setPositiveButton("Enregistrer", null)
            .setNegativeButton("Annuler", null)
        if (existing != null) b.setNeutralButton("Supprimer", null)
        val dlg = b.show()
        dlg.getButton(DialogInterface.BUTTON_POSITIVE).setOnClickListener {
            val n = name.text.toString().trim()
            val v = parseAmount(target)
            if (n.isEmpty()) { name.error = "Donnez un nom"; return@setOnClickListener }
            if (v == null) { target.error = "Entrez un montant"; return@setOnClickListener }
            Store.upsert(Goal(existing?.id ?: Store.newId(), n, v, deadline))
            dlg.dismiss(); refresh()
        }
        if (existing != null) dlg.getButton(DialogInterface.BUTTON_NEUTRAL).setOnClickListener {
            MaterialAlertDialogBuilder(this).setMessage("Supprimer l'objectif « ${existing.name} » ? (les versements restent dans l'épargne)")
                .setPositiveButton("Supprimer") { _, _ -> Store.delete(existing); dlg.dismiss(); refresh() }
                .setNegativeButton("Non", null).show()
        }
    }

    // ------------------------------------------------------------------ Dette / prêt
    fun debt(act: MainActivity, existing: Debt?): Unit = with(act) {
        var date = existing?.date ?: LocalDate.now()
        var due = existing?.due
        var theyOweMe = existing?.theyOweMe ?: true
        val box = vbox(20)
        val chips = ChipGroup(this).apply { isSingleSelection = true; isSelectionRequired = true }
        val lent = Chip(this).apply { id = View.generateViewId(); text = "J'ai prêté"; isCheckable = true; isChecked = theyOweMe }
        val borrowed = Chip(this).apply { id = View.generateViewId(); text = "J'ai emprunté"; isCheckable = true; isChecked = !theyOweMe }
        chips.addView(lent); chips.addView(borrowed)
        chips.setOnCheckedStateChangeListener { _, ids -> theyOweMe = ids.firstOrNull() == lent.id }
        box.addView(chips)
        val person = AutoCompleteTextView(this).apply {
            hint = "Avec qui ?"
            setText(existing?.person ?: "")
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_WORDS
            threshold = 1
            setAdapter(ArrayAdapter(this@with, android.R.layout.simple_dropdown_item_1line,
                (Store.people + Store.friendNames() + Store.debts.map { it.person }).distinct().sorted()))
        }
        box.addView(person)
        val money = moneyInput(box, existing?.amount, existing?.usd ?: 0.0)
        val amount = money.input
        val dateBtn = outlinedButton("📅  Le " + Fmt.day(date)) {}
        dateBtn.setOnClickListener { pickDate(date) { date = it; dateBtn.text = "📅  Le " + Fmt.day(it) } }
        box.addView(dateBtn, lp().apply { topMargin = dp(10) })
        val dueBtn = outlinedButton(due?.let { "⏳  À rendre le " + Fmt.day(it) } ?: "⏳  Date de remboursement (facultatif)") {}
        dueBtn.setOnClickListener { pickDate(due ?: LocalDate.now().plusMonths(1)) { due = it; dueBtn.text = "⏳  À rendre le " + Fmt.day(it) } }
        box.addView(dueBtn)
        val note = field("Note (facultatif)", existing?.note ?: "")
        box.addView(note)
        val settled = MaterialCheckBox(this).apply {
            text = "✅ Remboursé"; isChecked = existing?.settled ?: false; setTextColor(C.TEXT)
        }
        if (existing != null) box.addView(settled)

        val b = MaterialAlertDialogBuilder(this)
            .setTitle(if (existing == null) "Dette ou prêt" else "Modifier")
            .setView(scroll(box))
            .setPositiveButton("Enregistrer", null)
            .setNegativeButton("Annuler", null)
        if (existing != null) b.setNeutralButton("Supprimer", null)
        val dlg = b.show()
        dlg.getButton(DialogInterface.BUTTON_POSITIVE).setOnClickListener {
            val p = person.text.toString().trim()
            val v = money.local
            if (p.isEmpty()) { person.error = "Avec qui ?"; return@setOnClickListener }
            if (v == null) { amount.error = "Entrez un montant"; return@setOnClickListener }
            Store.upsert(Debt(existing?.id ?: Store.newId(), p, v, theyOweMe, date, due, note.text.toString().trim(), settled.isChecked, money.usd))
            dlg.dismiss(); refresh()
        }
        if (existing != null) dlg.getButton(DialogInterface.BUTTON_NEUTRAL).setOnClickListener {
            Store.delete(existing); dlg.dismiss(); refresh()
            snack("Supprimé", "ANNULER") { Store.upsert(existing); refresh() }
        }
    }

    // ------------------------------------------------------------------ Code de verrouillage
    fun pin(act: MainActivity): Unit = with(act) {
        val box = vbox(20)
        box.addView(label(if (Store.hasPin()) "Nouveau code (laisser vide pour supprimer le code)" else "Choisissez un code de 4 chiffres ou plus", 14f))
        val p1 = field("Code", "", InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD)
        val p2 = field("Confirmer le code", "", InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD)
        box.addView(p1); box.addView(p2)
        val dlg = MaterialAlertDialogBuilder(this)
            .setTitle("🔒 Code de verrouillage")
            .setView(box)
            .setPositiveButton("Enregistrer", null)
            .setNegativeButton("Annuler", null)
            .show()
        dlg.getButton(DialogInterface.BUTTON_POSITIVE).setOnClickListener {
            val a = p1.text.toString(); val c = p2.text.toString()
            when {
                a.isEmpty() && Store.hasPin() -> { Store.setPin(null); toast("Code supprimé"); dlg.dismiss() }
                a.length < 4 -> p1.error = "4 chiffres minimum"
                a != c -> p2.error = "Les codes ne correspondent pas"
                else -> { Store.setPin(a); toast("🔒 Code activé"); dlg.dismiss() }
            }
        }
    }

    // ------------------------------------------------------------------ Paramètres
    fun settings(act: MainActivity): Unit = with(act) {
        val box = vbox(20)
        box.addView(label("Monnaie", 12f, C.MUTED))
        val cur = field("FC, FCFA, €…", Store.currency)
        box.addView(cur)
        box.addView(outlinedButton("💱 Taux du dollar : 1 $ = ${Fmt.number(Store.rate)} ${Store.currency}") { rate(this) })
        box.addView(small("Personnes à charge / pour qui je dépense"))
        box.addView(label("Une personne par ligne (ex. : Maman, Junior, Petit frère)", 11f, C.MUTED))
        val people = EditText(this).apply {
            setText(Store.people.joinToString("\n"))
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_CAP_WORDS
            minLines = 3
        }
        box.addView(people)
        MaterialAlertDialogBuilder(this)
            .setTitle("Paramètres")
            .setView(scroll(box))
            .setPositiveButton("Enregistrer") { _, _ ->
                Store.currency = cur.text.toString().trim().ifEmpty { "FC" }
                Store.people.clear()
                Store.people.addAll(
                    people.text.toString().lines().map { it.trim() }
                        .filter { it.isNotEmpty() && !it.equals(ME, true) }.distinct()
                )
                Store.save(); refresh()
            }
            .setNegativeButton("Annuler", null)
            .show()
    }

    fun dailyTime(act: MainActivity) = with(act) {
        pickTime(Store.remindDailyTime) { Store.remindDailyTime = it; Store.save(); refresh() }
    }
}
