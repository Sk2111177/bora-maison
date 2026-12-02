package com.bora.budget

import android.app.DatePickerDialog
import android.app.TimePickerDialog
import android.content.DialogInterface
import android.text.InputType
import android.view.Gravity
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

    /** Liste déroulante : affiche les libellés traduits, mais garde la valeur d'origine (voir key()). */
    private fun MainActivity.spinner(items: List<String>, selected: String?, labels: List<String>? = null): Spinner =
        Spinner(this).apply {
            adapter = ArrayAdapter(this@spinner, android.R.layout.simple_spinner_dropdown_item, labels ?: items.map { L.t(it) })
            tag = items
            val i = items.indexOf(selected)
            if (i >= 0) setSelection(i)
        }

    @Suppress("UNCHECKED_CAST")
    private fun Spinner.key(): String = (tag as List<String>)[selectedItemPosition.coerceAtLeast(0)]

    private fun MainActivity.accountSpinner(selected: String?): Spinner =
        spinner(Store.accounts.map { it.id }, selected, Store.accounts.map { it.emoji + "  " + it.displayName })

    /** Valeurs proposées à l'ouverture d'une saisie (ex. après lecture d'un SMS). */
    data class Preset(
        val kind: Kind,
        val category: String? = null,
        val amount: Double? = null,
        val usd: Boolean = false,
        val account: String? = null,
        val note: String = "",
        val fee: Double? = null
    )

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
        val dollar = Chip(this).apply { id = View.generateViewId(); text = T("$ Dollar"); isCheckable = true; isChecked = usdMode }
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
            amount.hint = if (usdMode) T("Montant en dollars ($)") else TF("Montant ({0})", Store.currency)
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
        box.addView(label(TF("Combien de {0} pour 1 dollar ?", Store.currency), 14f))
        val f = amountField(T("Taux (ex. : 2400)"), Store.rate)
        box.addView(f)
        Store.rateDate?.let { box.addView(label(T("Dernière mise à jour : ") + Fmt.day(it), 12f, C.MUTED)) }
        box.addView(label(T("Les opérations déjà saisies en $ gardent le taux du jour où elles ont été notées."), 11f, C.MUTED)
            .apply { setPadding(0, dp(8), 0, 0) })
        val dlg = MaterialAlertDialogBuilder(this)
            .setTitle(T("💱 Taux du dollar"))
            .setView(box)
            .setPositiveButton(T("Enregistrer"), null)
            .setNegativeButton(T("Annuler"), null)
            .show()
        dlg.getButton(DialogInterface.BUTTON_POSITIVE).setOnClickListener {
            val v = parseAmount(f)
            if (v == null) { f.error = T("Entrez un taux"); return@setOnClickListener }
            Store.rate = v; Store.rateDate = LocalDate.now(); Store.save()
            dlg.dismiss()
            onDone?.invoke()
            refresh()
            snack(TF("💱 Nouveau taux : 1 $ = {0} {1}", Fmt.number(v), Store.currency))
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
            row.addView(label(T(p.name), 15f, C.TEXT, p.key == Store.theme).apply { setPadding(dp(8), 0, 0, 0) }, lp(0, WRAP, 1f))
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
            .setTitle(T("🎨 Couleurs de l'appli"))
            .setView(scroll(box))
            .setNegativeButton(T("Fermer"), null)
            .show()
    }

    // ------------------------------------------------------------------ Opération
    fun transaction(
        act: MainActivity, existing: Transaction?, presetKind: Kind = Kind.DEPENSE,
        repeat: Boolean = false, presetGoal: Goal? = null, preset: Preset? = null
    ): Unit = with(act) {
        var kind = existing?.kind ?: preset?.kind ?: presetKind
        var date = existing?.date ?: defaultDate()

        val box = vbox(20)
        box.addView(label(T("Type"), 12f, C.MUTED))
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

        val money = when {
            existing != null -> moneyInput(box, existing.amount, existing.usd)
            preset?.amount != null && preset.usd -> moneyInput(box, null, preset.amount)
            else -> moneyInput(box, preset?.amount, 0.0)
        }
        val amount = money.input

        box.addView(small(T("Catégorie")))
        var category = spinner(kind.categories, existing?.category ?: preset?.category ?: if (presetGoal != null) "Projet" else null)
        box.addView(category)

        // Compte utilisé : espèces, M-Pesa, Orange Money, Airtel Money…
        box.addView(small(T("Payé avec / reçu sur")))
        val account = accountSpinner(existing?.account ?: preset?.account ?: Store.lastAccount)
        box.addView(account)
        val feeLabel = small(T("Frais de l'opération (facultatif)"))
        val fee = amountField(T("Frais"), preset?.fee)
        box.addView(feeLabel); box.addView(fee)
        fun updateFee() {
            val mobile = Store.account(account.key()).type != "cash"
            val v = if (existing == null && (mobile || preset?.fee != null)) View.VISIBLE else View.GONE
            feeLabel.visibility = v; fee.visibility = v
            fee.hint = if (money.isUsd) T("Frais en dollars ($)") else TF("Frais ({0})", Store.currency)
        }
        account.onItemSelectedListener = object : android.widget.AdapterView.OnItemSelectedListener {
            override fun onItemSelected(p: android.widget.AdapterView<*>?, v: View?, pos: Int, id: Long) = updateFee()
            override fun onNothingSelected(p: android.widget.AdapterView<*>?) {}
        }
        updateFee()

        // Objectif d'épargne (visible seulement pour l'épargne)
        val goalLabel = small(T("Pour quel objectif ?"))
        val goalNames = listOf(T("Aucun")) + Store.goals.map { it.name }
        val preGoal = Store.goals.firstOrNull { it.id == (existing?.goalId ?: presetGoal?.id ?: 0L) }
        val goalSpin = spinner(goalNames, preGoal?.name ?: T("Aucun"))
        box.addView(goalLabel); box.addView(goalSpin)
        fun updateGoalVisibility() {
            val v = if (kind == Kind.EPARGNE && Store.goals.isNotEmpty()) View.VISIBLE else View.GONE
            goalLabel.visibility = v; goalSpin.visibility = v
        }
        updateGoalVisibility()

        box.addView(small(T("Pour qui ?")))
        val person = spinner(Store.allPeople, existing?.person ?: ME)
        box.addView(person)

        val dateBtn = outlinedButton("📅  " + Fmt.day(date)) {}
        dateBtn.setOnClickListener { pickDate(date) { date = it; dateBtn.text = "📅  " + Fmt.day(it) } }
        box.addView(dateBtn, lp().apply { topMargin = dp(10) })

        val note = field(T("Note (facultatif)"), existing?.note ?: preset?.note ?: "")
        box.addView(note)

        val repeatBox = MaterialCheckBox(this).apply {
            text = T("🔁 Répéter chaque mois (loyer, forfait, salaire…)")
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
            .setTitle(if (existing == null) (if (repeat) T("Opération automatique") else T("Nouvelle opération")) else T("Modifier l'opération"))
            .setView(scroll(box))
            .setPositiveButton(T("Enregistrer"), null)
            .setNegativeButton(T("Annuler"), null)
        if (existing != null) b.setNeutralButton(T("Supprimer"), null)
        val dlg = b.show()

        dlg.getButton(DialogInterface.BUTTON_POSITIVE).setOnClickListener {
            val v = money.local
            if (v == null) { amount.error = T("Entrez un montant"); return@setOnClickListener }
            val goalId = if (kind == Kind.EPARGNE && goalSpin.selectedItemPosition > 0)
                Store.goals[goalSpin.selectedItemPosition - 1].id else 0L
            val rawNote = note.text.toString().trim()
            val repeating = existing == null && repeatBox.isChecked
            val acc = account.key()
            Store.lastAccount = acc
            val t = Transaction(existing?.id ?: Store.newId(), kind, category.key(), v, date,
                person.key(), if (repeating) "$rawNote 🔁".trim() else rawNote, goalId, money.usd, acc)
            Store.upsert(t)
            // Frais Mobile Money : enregistrés comme une petite dépense séparée
            val f = if (fee.visibility == View.VISIBLE) parseAmount(fee) else null
            if (f != null) {
                Store.upsert(Transaction(Store.newId(), Kind.DEPENSE, "Frais Mobile Money",
                    if (money.isUsd) f * Store.rate else f, date, ME, t.category, usd = if (money.isUsd) f else 0.0, account = acc))
            }
            if (repeating) {
                Store.upsert(Recurring(Store.newId(), t.kind, t.category, t.amount, t.person, rawNote,
                    t.date.dayOfMonth, YearMonth.from(t.date), acc))
            }
            dlg.dismiss(); refresh()
            val warn = budgetWarning(t)
            if (warn != null) snack(warn)
            else if (repeating) snack(TF("🔁 Sera ajoutée automatiquement le {0} de chaque mois", t.date.dayOfMonth))
        }
        if (existing != null) dlg.getButton(DialogInterface.BUTTON_NEUTRAL).setOnClickListener {
            Store.delete(existing); dlg.dismiss(); refresh()
            snack(T("Opération supprimée"), T("ANNULER")) { Store.upsert(existing); refresh() }
        }
    }

    /** Message d'alerte si un budget approche ou dépasse sa limite. */
    fun budgetWarning(t: Transaction): String? {
        if (t.kind != Kind.DEPENSE) return null
        val ym = YearMonth.from(t.date)
        for (cat in listOf(t.category, TOTAL_BUDGET)) {
            val limit = Store.budgets[cat] ?: continue
            val spent = Store.spent(cat, ym)
            val name = if (cat == TOTAL_BUDGET) T("global") else T(cat)
            val pct = (spent / limit * 100).roundToInt()
            if (spent > limit) return TF("⚠️ Budget {0} dépassé : {1} / {2}", name, Fmt.money(spent), Fmt.money(limit))
            if (pct >= 80) return TF("⚠️ Budget {0} utilisé à {1} % (reste {2})", name, pct, Fmt.money(limit - spent))
        }
        return null
    }

    /** Appui long sur une opération : la dupliquer à la date d'aujourd'hui. */
    fun duplicate(act: MainActivity, t: Transaction) {
        val copy = t.copy(id = Store.newId(), date = LocalDate.now())
        Store.upsert(copy)
        act.refresh()
        act.snack(TF("📋 « {0} » copiée à aujourd'hui", t.category), T("ANNULER")) { Store.delete(copy); act.refresh() }
    }

    // ------------------------------------------------------------------ Transfert entre comptes
    fun transfer(act: MainActivity, preset: Preset? = null, from: String? = null, to: String? = null): Unit = with(act) {
        var date = LocalDate.now()
        val box = vbox(20)
        box.addView(small(T("De")))
        val fromSp = accountSpinner(from ?: Store.accounts.firstOrNull { it.type != "cash" }?.id ?: CASH)
        box.addView(fromSp)
        box.addView(small(T("Vers")))
        val toSp = accountSpinner(to ?: CASH)
        box.addView(toSp)
        val money = if (preset?.amount != null && preset.usd) moneyInput(box, null, preset.amount) else moneyInput(box, preset?.amount, 0.0)
        box.addView(small(T("Frais (facultatif, dans la même monnaie)")))
        val fee = amountField(T("Frais"), preset?.fee)
        box.addView(fee)
        val dateBtn = outlinedButton("📅  " + Fmt.day(date)) {}
        dateBtn.setOnClickListener { pickDate(date) { date = it; dateBtn.text = "📅  " + Fmt.day(it) } }
        box.addView(dateBtn, lp().apply { topMargin = dp(10) })
        val note = field(T("Note (facultatif)"), preset?.note ?: "")
        box.addView(note)
        box.addView(label(T("Exemple : retrait M-Pesa chez un agent → de « M-Pesa » vers « Espèces ». Le total de votre argent ne change pas, seuls les frais sont comptés comme dépense."), 11f, C.MUTED))

        val dlg = MaterialAlertDialogBuilder(this)
            .setTitle(T("⇄ Transfert entre comptes"))
            .setView(scroll(box))
            .setPositiveButton(T("Enregistrer"), null)
            .setNegativeButton(T("Annuler"), null)
            .show()
        dlg.getButton(DialogInterface.BUTTON_POSITIVE).setOnClickListener {
            val v = money.local
            val a = fromSp.key(); val b = toSp.key()
            if (v == null) { money.input.error = T("Entrez un montant"); return@setOnClickListener }
            if (a == b) { toast(T("Choisissez deux comptes différents")); return@setOnClickListener }
            val tr = Transfer(Store.newId(), a, b, v, date, note.text.toString().trim(), money.usd)
            Store.upsert(tr)
            parseAmount(fee)?.let { f ->
                Store.upsert(Transaction(Store.newId(), Kind.DEPENSE, "Frais Mobile Money",
                    if (money.isUsd) f * Store.rate else f, date, ME, T("Frais de transfert"),
                    usd = if (money.isUsd) f else 0.0, account = a))
            }
            dlg.dismiss(); refresh()
            snack(TF("⇄ {0} transféré", Fmt.money(v)), T("ANNULER")) { Store.delete(tr); refresh() }
        }
    }

    // ------------------------------------------------------------------ Compte (créer / modifier)
    fun account(act: MainActivity, existing: Account?): Unit = with(act) {
        var type = existing?.type ?: "mpesa"
        val box = vbox(20)
        val name = field(T("Nom du compte (ex. : M-Pesa USD, Banque, Coffre)"), existing?.displayName ?: "")
        box.addView(name)
        if (existing?.type != "cash") {
            box.addView(small(T("Type")))
            val chips = ChipGroup(this).apply { isSingleSelection = true; isSelectionRequired = true }
            val types = listOf("mpesa" to "M-Pesa", "orange" to "Orange Money", "airtel" to "Airtel Money",
                "bank" to T("Banque"), "other" to T("Autre"))
            val ids = mutableMapOf<Int, String>()
            types.forEach { (k, lbl) ->
                val c = Chip(this).apply { id = View.generateViewId(); text = lbl; isCheckable = true; isChecked = k == type }
                ids[c.id] = k; chips.addView(c)
            }
            chips.setOnCheckedStateChangeListener { _, sel -> sel.firstOrNull()?.let { ids[it] }?.let { type = it } }
            box.addView(chips)
        }
        box.addView(small(T("Solde de départ (ce qu'il y avait avant d'utiliser l'appli)")))
        val initial = amountField(TF("Solde de départ ({0})", Store.currency), existing?.initial?.takeIf { it > 0 })
        box.addView(initial)
        existing?.let {
            box.addView(label(TF("Solde actuel : {0}", Fmt.money(Store.accountBalance(it.id))), 13f, C.ACCENT, true)
                .apply { setPadding(0, dp(8), 0, 0) })
        }
        val b = MaterialAlertDialogBuilder(this)
            .setTitle(if (existing == null) T("Nouveau compte") else T("Modifier le compte"))
            .setView(scroll(box))
            .setPositiveButton(T("Enregistrer"), null)
            .setNegativeButton(T("Annuler"), null)
        if (existing != null && existing.type != "cash") b.setNeutralButton(T("Supprimer"), null)
        val dlg = b.show()
        dlg.getButton(DialogInterface.BUTTON_POSITIVE).setOnClickListener {
            val n = name.text.toString().trim()
            if (n.isEmpty()) { name.error = T("Donnez un nom"); return@setOnClickListener }
            val init = parseAmount(initial) ?: 0.0
            val keepName = if (existing?.type == "cash" && n == existing.displayName) existing.name else n
            Store.upsert(Account(existing?.id ?: ("acc" + Store.newId()), keepName, existing?.type?.takeIf { it == "cash" } ?: type, init))
            dlg.dismiss(); refresh()
        }
        if (existing != null && existing.type != "cash") dlg.getButton(DialogInterface.BUTTON_NEUTRAL).setOnClickListener {
            MaterialAlertDialogBuilder(this)
                .setMessage(TF("Supprimer le compte « {0} » ? Ses opérations passeront sur « Espèces ».", existing.displayName))
                .setPositiveButton(T("Supprimer")) { _, _ -> Store.delete(existing); dlg.dismiss(); refresh() }
                .setNegativeButton(T("Non"), null).show()
        }
    }

    // ------------------------------------------------------------------ Import d'un SMS Mobile Money
    fun smsImport(act: MainActivity, shared: String?): Unit = with(act) {
        val box = vbox(20)
        box.addView(label(T("Collez ici le SMS reçu de M-Pesa, Orange Money ou Airtel Money :"), 14f))
        val clip = runCatching {
            val cm = getSystemService(android.content.Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
            cm.primaryClip?.getItemAt(0)?.coerceToText(this)?.toString()
        }.getOrNull()?.takeIf { it.any(Char::isDigit) && it.length in 20..1000 }
        val text = EditText(this).apply {
            hint = T("Texte du SMS")
            setText(shared ?: clip ?: "")
            minLines = 4
            gravity = Gravity.TOP
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE
        }
        box.addView(text)
        box.addView(label(T("Astuce : dans vos messages, appuyez longuement sur le SMS → Partager → HVN GESTION."), 11f, C.MUTED))
        val dlg = MaterialAlertDialogBuilder(this)
            .setTitle(T("📩 Importer un SMS"))
            .setView(scroll(box))
            .setPositiveButton(T("Analyser"), null)
            .setNegativeButton(T("Annuler"), null)
            .show()
        dlg.getButton(DialogInterface.BUTTON_POSITIVE).setOnClickListener {
            val p = MobileMoney.parse(text.text.toString())
            if (p.amount == null) { text.error = T("Montant introuvable dans ce message"); return@setOnClickListener }
            dlg.dismiss()
            val acc = p.accountId
            when {
                p.withdraw -> transfer(this, Preset(Kind.DEPENSE, amount = p.amount, usd = p.usd, note = p.note(), fee = p.fee),
                    from = acc, to = CASH)
                p.deposit -> transfer(this, Preset(Kind.REVENU, amount = p.amount, usd = p.usd, note = p.note(), fee = p.fee),
                    from = CASH, to = acc)
                else -> transaction(this, null, preset = Preset(
                    kind = p.kind,
                    category = if (p.kind == Kind.REVENU) "Transfert reçu" else "Transfert envoyé",
                    amount = p.amount, usd = p.usd, account = acc, note = p.note(), fee = p.fee))
            }
            toast(T("Vérifiez les informations puis enregistrez"))
        }
    }

    // ------------------------------------------------------------------ Tâche
    fun task(act: MainActivity, day: LocalDate, existing: Task?): Unit = with(act) {
        var time = existing?.time ?: ""
        var date = existing?.date ?: day
        val box = vbox(20)
        val title = field(T("Que faut-il faire ?"), existing?.title ?: "")
        box.addView(title)
        val timeBtn = outlinedButton(if (time.isEmpty()) T("🕒  Sans heure") else "🕒  $time") {}
        timeBtn.setOnClickListener { pickTime(time) { time = it; timeBtn.text = "🕒  $it" } }
        box.addView(timeBtn, lp().apply { topMargin = dp(10) })
        box.addView(textButton(T("Retirer l'heure")) { time = ""; timeBtn.text = T("🕒  Sans heure") })
        val dateBtn = outlinedButton("📅  " + Fmt.day(date)) {}
        dateBtn.setOnClickListener { pickDate(date) { date = it; dateBtn.text = "📅  " + Fmt.day(it) } }
        box.addView(dateBtn)
        box.addView(label(T("Avec une heure, vous recevez une notification au bon moment."), 11f, C.MUTED))

        val b = MaterialAlertDialogBuilder(this)
            .setTitle(if (existing == null) T("Nouvelle tâche") else T("Modifier la tâche"))
            .setView(scroll(box))
            .setPositiveButton(T("Enregistrer"), null)
            .setNegativeButton(T("Annuler"), null)
        if (existing != null) b.setNeutralButton(T("Supprimer"), null)
        val dlg = b.show()
        dlg.getButton(DialogInterface.BUTTON_POSITIVE).setOnClickListener {
            val txt = title.text.toString().trim()
            if (txt.isEmpty()) { title.error = T("Écrivez la tâche"); return@setOnClickListener }
            Store.upsert(Task(existing?.id ?: Store.newId(), date, time, txt, existing?.done ?: false))
            dlg.dismiss(); refresh()
        }
        if (existing != null) dlg.getButton(DialogInterface.BUTTON_NEUTRAL).setOnClickListener {
            Store.delete(existing); dlg.dismiss(); refresh()
            snack(T("Tâche supprimée"), T("ANNULER")) { Store.upsert(existing); refresh() }
        }
    }

    // ------------------------------------------------------------------ Visite
    fun visit(act: MainActivity, day: LocalDate, existing: Visit?): Unit = with(act) {
        var time = existing?.time ?: ""
        var date = existing?.date ?: day
        val box = vbox(20)
        val friend = AutoCompleteTextView(this).apply {
            hint = T("Nom de l'ami(e)")
            setText(existing?.friend ?: "")
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_WORDS
            threshold = 1
            setAdapter(ArrayAdapter(this@with, android.R.layout.simple_dropdown_item_1line, Store.friendNames()))
        }
        box.addView(friend)
        val dateBtn = outlinedButton("📅  " + Fmt.day(date)) {}
        dateBtn.setOnClickListener { pickDate(date) { date = it; dateBtn.text = "📅  " + Fmt.day(it) } }
        box.addView(dateBtn, lp().apply { topMargin = dp(10) })
        val timeBtn = outlinedButton(if (time.isEmpty()) T("🕒  Heure (facultatif)") else "🕒  $time") {}
        timeBtn.setOnClickListener { pickTime(time) { time = it; timeBtn.text = "🕒  $it" } }
        box.addView(timeBtn)
        val note = field(T("Note : repas, motif, à préparer…"), existing?.note ?: "")
        box.addView(note)
        box.addView(label(T("Rappel la veille à 19 h et le jour même."), 11f, C.MUTED))

        val b = MaterialAlertDialogBuilder(this)
            .setTitle(if (existing == null) T("Nouvelle visite") else T("Modifier la visite"))
            .setView(scroll(box))
            .setPositiveButton(T("Enregistrer"), null)
            .setNegativeButton(T("Annuler"), null)
        if (existing != null) b.setNeutralButton(T("Supprimer"), null)
        val dlg = b.show()
        dlg.getButton(DialogInterface.BUTTON_POSITIVE).setOnClickListener {
            val name = friend.text.toString().trim()
            if (name.isEmpty()) { friend.error = T("Entrez le nom"); return@setOnClickListener }
            Store.upsert(Visit(existing?.id ?: Store.newId(), date, time, name, note.text.toString().trim()))
            selectedVisitDay = date
            dlg.dismiss(); refresh()
        }
        if (existing != null) dlg.getButton(DialogInterface.BUTTON_NEUTRAL).setOnClickListener {
            Store.delete(existing); dlg.dismiss(); refresh()
            snack(T("Visite supprimée"), T("ANNULER")) { Store.upsert(existing); refresh() }
        }
    }

    // ------------------------------------------------------------------ Budget d'une catégorie
    fun budget(act: MainActivity, category: String): Unit = with(act) {
        val box = vbox(20)
        val name = if (category == TOTAL_BUDGET) T("toutes les dépenses") else T(category)
        box.addView(label(TF("Combien au maximum par mois pour {0} ?", name), 14f))
        val amount = amountField(TF("Plafond ({0})", Store.currency), Store.budgets[category])
        box.addView(amount)
        box.addView(quickAmounts(amount))
        val last = Store.spent(category, YearMonth.now().minusMonths(1))
        if (last > 0) box.addView(label(TF("Le mois dernier : {0}", Fmt.money(last)), 12f, C.MUTED).apply { setPadding(0, dp(8), 0, 0) })
        val dlg = MaterialAlertDialogBuilder(this)
            .setTitle(T("🎯 Budget"))
            .setView(box)
            .setPositiveButton(T("Enregistrer"), null)
            .setNeutralButton(T("Retirer"), null)
            .setNegativeButton(T("Annuler"), null)
            .show()
        dlg.getButton(DialogInterface.BUTTON_POSITIVE).setOnClickListener {
            val v = parseAmount(amount)
            if (v == null) { amount.error = T("Entrez un montant"); return@setOnClickListener }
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
        val name = field(T("Nom de l'objectif (ex. : Moto, Frais de scolarité)"), existing?.name ?: "")
        box.addView(name)
        val target = amountField(TF("Montant à atteindre ({0})", Store.currency), existing?.target)
        box.addView(target)
        val dl = outlinedButton(deadline?.let { T("🏁  Pour le ") + Fmt.day(it) } ?: T("🏁  Date limite (facultatif)")) {}
        dl.setOnClickListener {
            pickDate(deadline ?: LocalDate.now().plusMonths(6)) { deadline = it; dl.text = T("🏁  Pour le ") + Fmt.day(it) }
        }
        box.addView(dl, lp().apply { topMargin = dp(10) })

        val b = MaterialAlertDialogBuilder(this)
            .setTitle(if (existing == null) T("Nouvel objectif") else T("Modifier l'objectif"))
            .setView(scroll(box))
            .setPositiveButton(T("Enregistrer"), null)
            .setNegativeButton(T("Annuler"), null)
        if (existing != null) b.setNeutralButton(T("Supprimer"), null)
        val dlg = b.show()
        dlg.getButton(DialogInterface.BUTTON_POSITIVE).setOnClickListener {
            val n = name.text.toString().trim()
            val v = parseAmount(target)
            if (n.isEmpty()) { name.error = T("Donnez un nom"); return@setOnClickListener }
            if (v == null) { target.error = T("Entrez un montant"); return@setOnClickListener }
            Store.upsert(Goal(existing?.id ?: Store.newId(), n, v, deadline))
            dlg.dismiss(); refresh()
        }
        if (existing != null) dlg.getButton(DialogInterface.BUTTON_NEUTRAL).setOnClickListener {
            MaterialAlertDialogBuilder(this).setMessage(TF("Supprimer l'objectif « {0} » ? (les versements restent dans l'épargne)", existing.name))
                .setPositiveButton(T("Supprimer")) { _, _ -> Store.delete(existing); dlg.dismiss(); refresh() }
                .setNegativeButton(T("Non"), null).show()
        }
    }

    // ------------------------------------------------------------------ Dette / prêt
    fun debt(act: MainActivity, existing: Debt?): Unit = with(act) {
        var date = existing?.date ?: LocalDate.now()
        var due = existing?.due
        var theyOweMe = existing?.theyOweMe ?: true
        val box = vbox(20)
        val chips = ChipGroup(this).apply { isSingleSelection = true; isSelectionRequired = true }
        val lent = Chip(this).apply { id = View.generateViewId(); text = T("J'ai prêté"); isCheckable = true; isChecked = theyOweMe }
        val borrowed = Chip(this).apply { id = View.generateViewId(); text = T("J'ai emprunté"); isCheckable = true; isChecked = !theyOweMe }
        chips.addView(lent); chips.addView(borrowed)
        chips.setOnCheckedStateChangeListener { _, ids -> theyOweMe = ids.firstOrNull() == lent.id }
        box.addView(chips)
        val person = AutoCompleteTextView(this).apply {
            hint = T("Avec qui ?")
            setText(existing?.person ?: "")
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_WORDS
            threshold = 1
            setAdapter(ArrayAdapter(this@with, android.R.layout.simple_dropdown_item_1line,
                (Store.people + Store.friendNames() + Store.debts.map { it.person }).distinct().sorted()))
        }
        box.addView(person)
        val money = moneyInput(box, existing?.amount, existing?.usd ?: 0.0)
        val amount = money.input
        val dateBtn = outlinedButton(T("📅  Le ") + Fmt.day(date)) {}
        dateBtn.setOnClickListener { pickDate(date) { date = it; dateBtn.text = T("📅  Le ") + Fmt.day(it) } }
        box.addView(dateBtn, lp().apply { topMargin = dp(10) })
        val dueBtn = outlinedButton(due?.let { T("⏳  À rendre le ") + Fmt.day(it) } ?: T("⏳  Date de remboursement (facultatif)")) {}
        dueBtn.setOnClickListener { pickDate(due ?: LocalDate.now().plusMonths(1)) { due = it; dueBtn.text = T("⏳  À rendre le ") + Fmt.day(it) } }
        box.addView(dueBtn)
        val note = field(T("Note (facultatif)"), existing?.note ?: "")
        box.addView(note)
        val settled = MaterialCheckBox(this).apply {
            text = T("✅ Remboursé"); isChecked = existing?.settled ?: false; setTextColor(C.TEXT)
        }
        if (existing != null) box.addView(settled)

        val b = MaterialAlertDialogBuilder(this)
            .setTitle(if (existing == null) T("Dette ou prêt") else T("Modifier"))
            .setView(scroll(box))
            .setPositiveButton(T("Enregistrer"), null)
            .setNegativeButton(T("Annuler"), null)
        if (existing != null) b.setNeutralButton(T("Supprimer"), null)
        val dlg = b.show()
        dlg.getButton(DialogInterface.BUTTON_POSITIVE).setOnClickListener {
            val p = person.text.toString().trim()
            val v = money.local
            if (p.isEmpty()) { person.error = T("Avec qui ?"); return@setOnClickListener }
            if (v == null) { amount.error = T("Entrez un montant"); return@setOnClickListener }
            Store.upsert(Debt(existing?.id ?: Store.newId(), p, v, theyOweMe, date, due, note.text.toString().trim(), settled.isChecked, money.usd))
            dlg.dismiss(); refresh()
        }
        if (existing != null) dlg.getButton(DialogInterface.BUTTON_NEUTRAL).setOnClickListener {
            Store.delete(existing); dlg.dismiss(); refresh()
            snack(T("Supprimé"), T("ANNULER")) { Store.upsert(existing); refresh() }
        }
    }

    // ------------------------------------------------------------------ Code de verrouillage
    fun pin(act: MainActivity): Unit = with(act) {
        val box = vbox(20)
        box.addView(label(if (Store.hasPin()) T("Nouveau code (laisser vide pour supprimer le code)") else T("Choisissez un code de 4 chiffres ou plus"), 14f))
        val p1 = field(T("Code"), "", InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD)
        val p2 = field(T("Confirmer le code"), "", InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_VARIATION_PASSWORD)
        box.addView(p1); box.addView(p2)
        val dlg = MaterialAlertDialogBuilder(this)
            .setTitle(T("🔒 Code de verrouillage"))
            .setView(box)
            .setPositiveButton(T("Enregistrer"), null)
            .setNegativeButton(T("Annuler"), null)
            .show()
        dlg.getButton(DialogInterface.BUTTON_POSITIVE).setOnClickListener {
            val a = p1.text.toString(); val c = p2.text.toString()
            when {
                a.isEmpty() && Store.hasPin() -> { Store.setPin(null); toast(T("Code supprimé")); dlg.dismiss() }
                a.length < 4 -> p1.error = T("4 chiffres minimum")
                a != c -> p2.error = T("Les codes ne correspondent pas")
                else -> { Store.setPin(a); toast(T("🔒 Code activé")); dlg.dismiss() }
            }
        }
    }

    // ------------------------------------------------------------------ Paramètres
    fun settings(act: MainActivity): Unit = with(act) {
        val box = vbox(20)
        box.addView(label(T("Monnaie"), 12f, C.MUTED))
        val cur = field(T("FC, FCFA, €…"), Store.currency)
        box.addView(cur)
        box.addView(outlinedButton(TF("💱 Taux du dollar : 1 $ = {0} {1}", Fmt.number(Store.rate), Store.currency)) { rate(this) })
        box.addView(outlinedButton(T("🌐 Langue / Language")) { language(this) })
        box.addView(small(T("Personnes à charge / pour qui je dépense")))
        box.addView(label(T("Une personne par ligne (ex. : Maman, Junior, Petit frère)"), 11f, C.MUTED))
        val people = EditText(this).apply {
            setText(Store.people.joinToString("\n"))
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE or InputType.TYPE_TEXT_FLAG_CAP_WORDS
            minLines = 3
        }
        box.addView(people)
        MaterialAlertDialogBuilder(this)
            .setTitle(T("Paramètres"))
            .setView(scroll(box))
            .setPositiveButton(T("Enregistrer")) { _, _ ->
                Store.currency = cur.text.toString().trim().ifEmpty { "FC" }
                Store.people.clear()
                Store.people.addAll(
                    people.text.toString().lines().map { it.trim() }
                        .filter { it.isNotEmpty() && !it.equals(ME, true) }.distinct()
                )
                Store.save(); refresh()
            }
            .setNegativeButton(T("Annuler"), null)
            .show()
    }

    // ------------------------------------------------------------------ Langue
    fun language(act: MainActivity, then: (() -> Unit)? = null): Unit = with(act) {
        val langs = listOf("fr" to T("🇫🇷  Français"), "en" to T("🇬🇧  English"))
        val names = langs.map { it.second }.toTypedArray()
        MaterialAlertDialogBuilder(this)
            .setTitle(T("🌐 Langue / Language"))
            .setSingleChoiceItems(names, langs.indexOfFirst { it.first == Store.lang }.coerceAtLeast(0)) { d, which ->
                d.dismiss()
                val chosen = langs[which].first
                val changed = chosen != Store.lang
                Store.lang = chosen; Store.save()
                if (then != null) then() else if (changed) recreate()
            }
            .setCancelable(then == null)
            .show()
    }

    // ------------------------------------------------------------------ Premier lancement
    fun welcome(act: MainActivity): Unit = with(act) {
        language(this) { setup(this) }
    }

    private fun setup(act: MainActivity): Unit = with(act) {
        val box = vbox(20)
        box.addView(label(T("Quelques réglages pour commencer. Vous pourrez tout changer plus tard dans le menu ⋮."), 13f, C.MUTED))
        box.addView(small(T("Monnaie principale")))
        val cur = field("FC", Store.currency)
        box.addView(cur)
        box.addView(small(T("Taux du dollar (combien de FC pour 1 $)")))
        val rateF = amountField("2400", Store.rate)
        box.addView(rateF)
        box.addView(small(T("Combien avez-vous aujourd'hui sur chaque compte ? (facultatif)")))
        val fields = Store.accounts.map { a ->
            val f = amountField(a.emoji + "  " + a.displayName, a.initial.takeIf { it > 0 })
            box.addView(f); a to f
        }
        val dlg = MaterialAlertDialogBuilder(this)
            .setTitle(T("👋 Bienvenue dans HVN GESTION"))
            .setView(scroll(box))
            .setCancelable(false)
            .setPositiveButton(T("Commencer"), null)
            .show()
        dlg.getButton(DialogInterface.BUTTON_POSITIVE).setOnClickListener {
            Store.currency = cur.text.toString().trim().ifEmpty { "FC" }
            parseAmount(rateF)?.let { Store.rate = it; Store.rateDate = LocalDate.now() }
            fields.forEach { (a, f) -> Store.upsert(a.copy(initial = parseAmount(f) ?: 0.0)) }
            Store.onboarded = true
            Store.save()
            dlg.dismiss()
            recreate()
        }
    }

    fun dailyTime(act: MainActivity) = with(act) {
        pickTime(Store.remindDailyTime) { Store.remindDailyTime = it; Store.save(); refresh() }
    }

    // ================================================================== TRADING (Premium)

    private fun MainActivity.priceField(hint: String, v: Double?, signed: Boolean = false) = EditText(this).apply {
        this.hint = hint
        setText(v?.let { java.math.BigDecimal(it).stripTrailingZeros().toPlainString() } ?: "")
        inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL or (if (signed) InputType.TYPE_NUMBER_FLAG_SIGNED else 0)
    }

    private fun num(e: EditText): Double? = e.text.toString().replace(" ", "").replace(',', '.').toDoubleOrNull()

    /** Estimation du résultat en $ d'après le prix d'entrée, de sortie et le lot (compte en dollars). */
    fun estimatePnl(pair: String, buy: Boolean, lot: Double, entry: Double, exit: Double): Double {
        val p = pair.uppercase().replace(" ", "")
        val diff = (exit - entry) * (if (buy) 1 else -1)
        val v = when {
            p.contains("XAU") || p.contains("GOLD") || p.startsWith("OR") -> diff * 100 * lot
            p.contains("JPY") -> diff / 0.01 * (1000.0 / exit) * lot
            p.startsWith("USD") -> diff / 0.0001 * (10.0 / exit) * lot
            p.contains("BTC") -> diff * lot
            else -> diff / 0.0001 * 10 * lot
        }
        return Math.round(v * 100) / 100.0
    }

    fun trade(act: MainActivity, existing: Trade?): Unit = with(act) {
        var date = existing?.date ?: LocalDate.now()
        var buy = existing?.buy ?: true
        var emotion = existing?.emotion ?: ""
        var image = existing?.image ?: ""
        val box = vbox(20)

        val preview = android.widget.ImageView(this).apply { adjustViewBounds = true; maxHeight = dp(220) }
        fun showImage() {
            preview.visibility = if (image.isEmpty()) View.GONE else View.VISIBLE
            if (image.isNotEmpty()) runCatching { preview.setImageURI(android.net.Uri.parse(image)) }
        }
        box.addView(preview); showImage()

        val pair = AutoCompleteTextView(this).apply {
            hint = T("Paire (ex. EUR/USD, XAU/USD)")
            setText(existing?.pair ?: "")
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS
            threshold = 1
            setAdapter(ArrayAdapter(this@with, android.R.layout.simple_dropdown_item_1line, pairNames()))
        }
        box.addView(pair)
        val sideChips = ChipGroup(this).apply { isSingleSelection = true; isSelectionRequired = true }
        val buyChip = Chip(this).apply { id = View.generateViewId(); text = T("📈 ACHAT"); isCheckable = true; isChecked = buy }
        val sellChip = Chip(this).apply { id = View.generateViewId(); text = T("📉 VENTE"); isCheckable = true; isChecked = !buy }
        sideChips.addView(buyChip); sideChips.addView(sellChip)
        sideChips.setOnCheckedStateChangeListener { _, ids -> buy = ids.firstOrNull() == buyChip.id }
        box.addView(sideChips)

        val lot = priceField(T("Taille du lot (ex. 0.10)"), existing?.lot)
        val entry = priceField(T("Prix d'entrée"), existing?.entry)
        val sl = priceField(T("Stop loss (prix)"), existing?.sl)
        val tp = priceField(T("Take profit / objectif (prix)"), existing?.tp)
        val exit = priceField(T("Prix de sortie (vide si en cours)"), existing?.exit)
        listOf(lot, entry, sl, tp, exit).forEach { box.addView(it) }

        box.addView(small(T("Résultat en dollars (négatif si perte, vide si le trade est encore ouvert)")))
        val pnlRow = hbox()
        val pnl = priceField(T("Résultat ($)"), existing?.pnl, signed = true)
        pnlRow.addView(pnl, lp(0, WRAP, 1f))
        pnlRow.addView(textButton(T("≈ Estimer")) {
            val l = num(lot); val e = num(entry); val x = num(exit)
            if (l == null || e == null || x == null) toast(T("Entrez le lot, le prix d'entrée et le prix de sortie"))
            else pnl.setText(estimatePnl(pair.text.toString(), buy, l, e, x).toString())
        })
        box.addView(pnlRow)

        val dateBtn = outlinedButton("📅  " + Fmt.day(date)) {}
        dateBtn.setOnClickListener { pickDate(date) { date = it; dateBtn.text = "📅  " + Fmt.day(it) } }
        box.addView(dateBtn, lp().apply { topMargin = dp(10) })

        val strategy = AutoCompleteTextView(this).apply {
            hint = T("Stratégie (ex. Cassure, Support/résistance)")
            setText(existing?.strategy ?: "")
            threshold = 1
            setAdapter(ArrayAdapter(this@with, android.R.layout.simple_dropdown_item_1line, strategyNames()))
        }
        box.addView(strategy)

        box.addView(small(T("Mon émotion")))
        val emoChips = ChipGroup(this).apply { isSingleSelection = true }
        val emoIds = mutableMapOf<Int, String>()
        EMOTION_LIST.forEach { e ->
            val c = Chip(this).apply { id = View.generateViewId(); text = T(e); isCheckable = true; isChecked = e == emotion }
            emoIds[c.id] = e; emoChips.addView(c)
        }
        emoChips.setOnCheckedStateChangeListener { _, ids -> emotion = ids.firstOrNull()?.let { emoIds[it] } ?: "" }
        box.addView(emoChips)

        box.addView(small(T("Mes règles (cochez celles respectées)")))
        val checks = ruleCheckboxes(box, existing?.rulesOk ?: false)

        val note = field(T("Note : pourquoi ce trade, ce que j'ai appris…"), existing?.note ?: "")
        box.addView(note)
        box.addView(outlinedButton(T("📷 Capture du graphique")) {
            pickImage { uri -> image = uri; showImage() }
        })

        val b = MaterialAlertDialogBuilder(this)
            .setTitle(if (existing == null) T("Nouveau trade") else T("Modifier le trade"))
            .setView(scroll(box))
            .setPositiveButton(T("Enregistrer"), null)
            .setNegativeButton(T("Annuler"), null)
        if (existing != null) b.setNeutralButton(T("Supprimer"), null)
        val dlg = b.show()
        dlg.getButton(DialogInterface.BUTTON_POSITIVE).setOnClickListener {
            val pr = pair.text.toString().trim().uppercase()
            if (pr.isEmpty()) { pair.error = T("Indiquez la paire"); return@setOnClickListener }
            val l = num(lot)
            if (l == null || l <= 0) { lot.error = T("Indiquez la taille du lot"); return@setOnClickListener }
            var result = num(pnl)
            val ex = num(exit); val en = num(entry)
            if (result == null && ex != null && en != null) result = estimatePnl(pr, buy, l, en, ex)
            Store.upsert(Trade(existing?.id ?: Store.newId(), date, pr, buy, l, en, num(sl), num(tp), ex, result,
                strategy.text.toString().trim(), emotion, note.text.toString().trim(),
                checks.isNotEmpty() && checks.all { it.isChecked }, image))
            dlg.dismiss(); refresh()
            if (checks.isNotEmpty() && !checks.all { it.isChecked }) snack(T("⚠️ Trade enregistré sans respecter toutes vos règles"))
        }
        if (existing != null) dlg.getButton(DialogInterface.BUTTON_NEUTRAL).setOnClickListener {
            Store.delete(existing); dlg.dismiss(); refresh()
            snack(T("Trade supprimé"), T("ANNULER")) { Store.upsert(existing); refresh() }
        }
    }

    fun tradingCapital(act: MainActivity): Unit = with(act) {
        val box = vbox(20)
        box.addView(label(T("Combien aviez-vous sur votre compte de trading au départ (en dollars) ?"), 14f))
        val f = priceField(T("Capital de départ ($)"), Store.tradingCapital.takeIf { it > 0 })
        box.addView(f)
        MaterialAlertDialogBuilder(this)
            .setTitle(T("💰 Capital de départ"))
            .setView(box)
            .setPositiveButton(T("Enregistrer")) { _, _ -> Store.tradingCapital = num(f) ?: 0.0; Store.save(); refresh() }
            .setNegativeButton(T("Annuler"), null)
            .show()
    }

    fun admin(act: MainActivity): Unit = with(act) {
        if (!Premium.configured) {
            MaterialAlertDialogBuilder(this)
                .setTitle(T("Administrateur"))
                .setMessage(T("Le Premium n'est pas encore configuré : ajoutez le secret HVN_PREMIUM_SECRET dans GitHub (voir PREMIUM.md), puis installez la nouvelle version."))
                .setPositiveButton(T("Fermer"), null).show()
            return@with
        }
        val box = vbox(20)
        val pass = field(T("Mot de passe administrateur"), "", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD)
        box.addView(pass)
        val dlg = MaterialAlertDialogBuilder(this)
            .setTitle(T("🔑 Administrateur"))
            .setView(box)
            .setPositiveButton(T("Valider"), null)
            .setNegativeButton(T("Annuler"), null)
            .show()
        dlg.getButton(DialogInterface.BUTTON_POSITIVE).setOnClickListener {
            if (Premium.enableAdmin(pass.text.toString())) { dlg.dismiss(); snack(T("✅ Mode administrateur activé")); refresh() }
            else pass.error = T("Mot de passe incorrect")
        }
    }

    fun makeCode(act: MainActivity): Unit = with(act) {
        val box = vbox(20)
        val dev = field(T("Code appareil du membre (ex. 7F3A-91C2)"), "", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS)
        box.addView(dev)
        box.addView(small(T("Durée")))
        val durations = listOf(1 to "1 mois", 3 to "3 mois", 6 to "6 mois", 12 to "1 an", 0 to "À vie")
        var months = 1
        val chips = ChipGroup(this).apply { isSingleSelection = true; isSelectionRequired = true }
        val ids = mutableMapOf<Int, Int>()
        durations.forEach { (m, l) ->
            val c = Chip(this).apply { id = View.generateViewId(); text = T(l); isCheckable = true; isChecked = m == 1 }
            ids[c.id] = m; chips.addView(c)
        }
        chips.setOnCheckedStateChangeListener { _, sel -> months = sel.firstOrNull()?.let { ids[it] } ?: 1 }
        box.addView(chips)
        val out = label("", 24f, C.ACCENT, true).apply { gravity = Gravity.CENTER; setPadding(0, dp(14), 0, dp(4)) }
        val outSub = label("", 12f, C.MUTED).apply { gravity = Gravity.CENTER }
        box.addView(out); box.addView(outSub)
        val dlg = MaterialAlertDialogBuilder(this)
            .setTitle(T("🔑 Créer un code d'activation"))
            .setView(scroll(box))
            .setPositiveButton(T("Créer"), null)
            .setNeutralButton(T("📤 Envoyer"), null)
            .setNegativeButton(T("Fermer"), null)
            .show()
        dlg.getButton(DialogInterface.BUTTON_POSITIVE).setOnClickListener {
            val d = dev.text.toString().uppercase().filter { it.isLetterOrDigit() }
            if (d.length != 8) { dev.error = T("Le code appareil a 8 caractères (ex. 7F3A-91C2)"); return@setOnClickListener }
            val until = if (months == 0) null else YearMonth.now().plusMonths(months.toLong())
            out.text = Premium.makeCode(d, until)
            outSub.text = if (until == null) T("Accès à vie") else TF("Valable jusqu'à fin {0}", Fmt.month(until))
        }
        dlg.getButton(DialogInterface.BUTTON_NEUTRAL).setOnClickListener {
            if (out.text.isEmpty()) { toast(T("Créez d'abord le code")); return@setOnClickListener }
            startActivity(android.content.Intent.createChooser(android.content.Intent(android.content.Intent.ACTION_SEND)
                .setType("text/plain").putExtra(android.content.Intent.EXTRA_TEXT,
                    TF("Ton code HVN GESTION Premium Trading : {0} ({1}). Menu ⋮ > Trading > « J'ai un code d'activation ».", out.text, outSub.text)), null))
        }
    }

    // ================================================================== MON ENTREPRISE (vente de gaz)

    private fun MainActivity.intField(hint: String, v: Int?) = EditText(this).apply {
        this.hint = hint; setText(v?.toString() ?: ""); inputType = InputType.TYPE_CLASS_NUMBER
    }

    private fun MainActivity.dateButton(start: LocalDate, onPick: (LocalDate) -> Unit): View {
        var d = start
        val b = outlinedButton("📅  " + Fmt.day(d)) {}
        b.setOnClickListener { pickDate(d) { d = it; b.text = "📅  " + Fmt.day(it); onPick(it) } }
        return b
    }

    /** Vente : quantité de chaque produit, mode de paiement, client. */
    fun sale(act: MainActivity, existing: Sale?): Unit = with(act) {
        var date = existing?.date ?: LocalDate.now()
        var payment = existing?.payment ?: CASH
        val qty = mutableMapOf<Long, Int>()
        existing?.items?.forEach { qty[it.productId] = (qty[it.productId] ?: 0) + it.qty }
        val box = vbox(20)
        val total = label("", 22f, C.ACCENT, true).apply { gravity = Gravity.CENTER }
        val totalSub = label("", 12f, C.MUTED).apply { gravity = Gravity.CENTER }
        fun price(p: Product) = existing?.items?.firstOrNull { it.productId == p.id }?.unitPrice ?: p.sellPrice
        fun cost(p: Product) = existing?.items?.firstOrNull { it.productId == p.id }?.unitCost ?: p.buyPrice
        fun update() {
            val t = Store.products.sumOf { (qty[it.id] ?: 0) * price(it) }
            val pr = Store.products.sumOf { (qty[it.id] ?: 0) * (price(it) - cost(it)) }
            total.text = TF("Total : {0}", Fmt.usd(t))
            totalSub.text = "≈ " + Fmt.money(t * Store.rate) + " · " + TF("bénéfice {0}", Fmt.usd(pr))
        }
        Store.products.forEach { p ->
            val row = hbox(); row.setPadding(0, dp(6), 0, dp(6))
            val mid = vbox()
            mid.addView(label(T(p.name), 15f, C.TEXT, true))
            val stockNow = Store.stock(p) + (existing?.items?.filter { it.productId == p.id }?.sumOf { it.qty } ?: 0)
            mid.addView(label(TF("{0} · stock : {1}", Fmt.usd(price(p)), stockNow), 12f, if (stockNow <= p.alertAt) C.RED else C.MUTED))
            row.addView(mid, lp(0, WRAP, 1f))
            val n = label((qty[p.id] ?: 0).toString(), 20f, C.ACCENT, true).apply { gravity = Gravity.CENTER }
            row.addView(textButton("−") { qty[p.id] = maxOf(0, (qty[p.id] ?: 0) - 1); n.text = (qty[p.id] ?: 0).toString(); update() }
                .apply { textSize = 22f }, lp(dp(52), WRAP))
            row.addView(n, lp(dp(40), WRAP))
            row.addView(textButton("+") {
                qty[p.id] = (qty[p.id] ?: 0) + 1; n.text = (qty[p.id] ?: 0).toString(); update()
                if ((qty[p.id] ?: 0) > stockNow) toast(TF("⚠️ Stock insuffisant : {0}", stockNow))
            }.apply { textSize = 22f }, lp(dp(52), WRAP))
            box.addView(row)
        }
        box.addView(total, lp().apply { topMargin = dp(8) }); box.addView(totalSub)

        box.addView(small(T("Paiement")))
        val payChips = ChipGroup(this).apply { isSingleSelection = true; isSelectionRequired = true }
        val payIds = mutableMapOf<Int, String>()
        listOf(CASH, "mpesa", "orange", "airtel").forEach { type ->
            val a = Store.accounts.firstOrNull { it.type == type }
            val c = Chip(this).apply {
                id = View.generateViewId(); isCheckable = true; isChecked = type == payment
                text = paymentEmoji(type) + " " + (a?.displayName ?: type)
            }
            payIds[c.id] = type; payChips.addView(c)
        }
        payChips.setOnCheckedStateChangeListener { _, ids -> payment = ids.firstOrNull()?.let { payIds[it] } ?: CASH }
        box.addView(payChips)

        val client = AutoCompleteTextView(this).apply {
            hint = T("Client (facultatif)")
            setText(existing?.client ?: "")
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_WORDS
            threshold = 1
            setAdapter(ArrayAdapter(this@with, android.R.layout.simple_dropdown_item_1line,
                Store.sales.map { it.client }.filter { it.isNotEmpty() }.distinct().sorted()))
        }
        box.addView(client)
        box.addView(dateButton(date) { date = it }, lp().apply { topMargin = dp(8) })
        val note = field(T("Note (facultatif)"), existing?.note ?: "")
        box.addView(note)
        update()

        val b = MaterialAlertDialogBuilder(this)
            .setTitle(if (existing == null) T("🧾 Nouvelle vente") else T("🧾 Modifier la vente"))
            .setView(scroll(box))
            .setPositiveButton(T("Enregistrer"), null)
            .setNegativeButton(T("Annuler"), null)
        if (existing != null) b.setNeutralButton(T("Supprimer"), null)
        val dlg = b.show()
        dlg.getButton(DialogInterface.BUTTON_POSITIVE).setOnClickListener {
            val items = Store.products.filter { (qty[it.id] ?: 0) > 0 }.map { SaleItem(it.id, qty[it.id] ?: 0, price(it), cost(it)) }
            if (items.isEmpty()) { toast(T("Choisissez au moins une bouteille")); return@setOnClickListener }
            val x = Sale(existing?.id ?: Store.newId(), date, items, payment, client.text.toString().trim(), note.text.toString().trim())
            Store.upsert(x)
            dlg.dismiss(); refresh()
            snack(TF("✅ Vente enregistrée : {0}", Fmt.usd(x.total)))
            Store.products.filter { p -> items.any { it.productId == p.id } && Store.stock(p) <= p.alertAt }.forEach {
                toast(TF("⚠️ Stock bas : {0} ({1})", T(it.name), Store.stock(it)))
            }
        }
        if (existing != null) dlg.getButton(DialogInterface.BUTTON_NEUTRAL).setOnClickListener {
            Store.delete(existing); dlg.dismiss(); refresh()
            snack(T("Vente supprimée"), T("ANNULER")) { Store.upsert(existing); refresh() }
        }
    }

    /** Approvisionnement : bouteilles achetées ou rechargées. */
    fun restock(act: MainActivity, existing: Restock?, preset: Product?): Unit = with(act) {
        if (Store.products.isEmpty()) { toast(T("Ajoutez d'abord un produit")); return@with }
        var date = existing?.date ?: LocalDate.now()
        val box = vbox(20)
        box.addView(small(T("Produit")))
        val ids = Store.products.map { it.id.toString() }
        val prod = spinner(ids, (existing?.productId ?: preset?.id ?: Store.products[0].id).toString(), Store.products.map { T(it.name) })
        box.addView(prod)
        val q = intField(T("Nombre de bouteilles"), existing?.qty)
        box.addView(q)
        val startProduct = Store.product(existing?.productId ?: preset?.id ?: Store.products[0].id)
        val cost = priceField(T("Prix d'achat par bouteille ($)"), existing?.unitCost ?: startProduct?.buyPrice?.takeIf { it > 0 })
        box.addView(cost)
        val updatePrice = com.google.android.material.checkbox.MaterialCheckBox(this).apply {
            text = T("Utiliser ce prix comme nouveau prix d'achat du produit"); isChecked = existing == null; setTextColor(C.TEXT)
        }
        box.addView(updatePrice)
        box.addView(dateButton(date) { date = it }, lp().apply { topMargin = dp(8) })
        val note = field(T("Note : fournisseur, transport…"), existing?.note ?: "")
        box.addView(note)
        box.addView(label(T("Le montant est retiré de la caisse et les bouteilles s'ajoutent au stock."), 11f, C.MUTED))

        val b = MaterialAlertDialogBuilder(this)
            .setTitle(if (existing == null) T("📦 Approvisionner") else T("📦 Modifier l'approvisionnement"))
            .setView(scroll(box))
            .setPositiveButton(T("Enregistrer"), null)
            .setNegativeButton(T("Annuler"), null)
        if (existing != null) b.setNeutralButton(T("Supprimer"), null)
        val dlg = b.show()
        dlg.getButton(DialogInterface.BUTTON_POSITIVE).setOnClickListener {
            val n = q.text.toString().toIntOrNull()
            if (n == null || n <= 0) { q.error = T("Entrez le nombre de bouteilles"); return@setOnClickListener }
            val c = num(cost) ?: 0.0
            val pid = prod.key().toLong()
            Store.upsert(Restock(existing?.id ?: Store.newId(), date, pid, n, c, note.text.toString().trim()))
            if (updatePrice.isChecked && c > 0) Store.product(pid)?.let { Store.upsert(it.copy(buyPrice = c)) }
            dlg.dismiss(); refresh()
            snack(TF("📦 +{0} en stock · −{1} de la caisse", n, Fmt.usd(n * c)))
        }
        if (existing != null) dlg.getButton(DialogInterface.BUTTON_NEUTRAL).setOnClickListener {
            Store.delete(existing); dlg.dismiss(); refresh()
            snack(T("Supprimé"), T("ANNULER")) { Store.upsert(existing); refresh() }
        }
    }

    /** Dépense de l'entreprise (transport, loyer du dépôt…). */
    fun bizExpense(act: MainActivity, existing: BizMove?): Unit = with(act) {
        var date = existing?.date ?: LocalDate.now()
        val box = vbox(20)
        val labels = listOf("Transport", "Loyer du dépôt", "Salaire", "Réparation", "Taxes", "Communication", "Autre")
        var lbl = existing?.label ?: "Transport"
        val chips = ChipGroup(this).apply { isSingleSelection = true; isSelectionRequired = true }
        val ids = mutableMapOf<Int, String>()
        labels.forEach { l ->
            val c = Chip(this).apply { id = View.generateViewId(); text = T(l); isCheckable = true; isChecked = l == lbl }
            ids[c.id] = l; chips.addView(c)
        }
        if (lbl !in labels) (chips.getChildAt(labels.size - 1) as Chip).isChecked = true
        chips.setOnCheckedStateChangeListener { _, sel -> lbl = sel.firstOrNull()?.let { ids[it] } ?: "Autre" }
        box.addView(chips)
        val amount = priceField(T("Montant ($)"), existing?.amount)
        box.addView(amount)
        box.addView(dateButton(date) { date = it }, lp().apply { topMargin = dp(8) })
        val note = field(T("Note (facultatif)"), existing?.note ?: "")
        box.addView(note)
        val b = MaterialAlertDialogBuilder(this)
            .setTitle(if (existing == null) T("💸 Dépense de l'entreprise") else T("💸 Modifier la dépense"))
            .setView(scroll(box))
            .setPositiveButton(T("Enregistrer"), null)
            .setNegativeButton(T("Annuler"), null)
        if (existing != null) b.setNeutralButton(T("Supprimer"), null)
        val dlg = b.show()
        dlg.getButton(DialogInterface.BUTTON_POSITIVE).setOnClickListener {
            val v = num(amount)
            if (v == null || v <= 0) { amount.error = T("Entrez un montant"); return@setOnClickListener }
            Store.upsert(BizMove(existing?.id ?: Store.newId(), date, lbl, v, note.text.toString().trim(), false))
            dlg.dismiss(); refresh()
        }
        if (existing != null) dlg.getButton(DialogInterface.BUTTON_NEUTRAL).setOnClickListener {
            Store.delete(existing); dlg.dismiss(); refresh()
            snack(T("Supprimé"), T("ANNULER")) { Store.upsert(existing); refresh() }
        }
    }

    /** Retrait pour moi : l'argent sort de la caisse et entre dans mon budget personnel. */
    fun withdrawal(act: MainActivity, existing: BizMove?): Unit = with(act) {
        var date = existing?.date ?: LocalDate.now()
        val box = vbox(20)
        box.addView(label(TF("Caisse actuelle : {0}", Fmt.usd(Store.bizCash() + (existing?.amount ?: 0.0))), 14f, C.ACCENT, true))
        val amount = priceField(T("Montant retiré ($)"), existing?.amount)
        box.addView(amount)
        box.addView(dateButton(date) { date = it }, lp().apply { topMargin = dp(8) })
        val note = field(T("Note (facultatif)"), existing?.note ?: "")
        box.addView(note)
        box.addView(label(T("Ce montant sort de la caisse de l'entreprise et s'ajoute comme revenu « Mon entreprise » dans votre budget personnel (compte Espèces)."), 11f, C.MUTED))
        val b = MaterialAlertDialogBuilder(this)
            .setTitle(T("👤 Retrait pour moi"))
            .setView(scroll(box))
            .setPositiveButton(T("Enregistrer"), null)
            .setNegativeButton(T("Annuler"), null)
        if (existing != null) b.setNeutralButton(T("Supprimer"), null)
        val dlg = b.show()
        dlg.getButton(DialogInterface.BUTTON_POSITIVE).setOnClickListener {
            val v = num(amount)
            if (v == null || v <= 0) { amount.error = T("Entrez un montant"); return@setOnClickListener }
            val txId = existing?.txId?.takeIf { it != 0L } ?: Store.newId()
            Store.upsert(Transaction(txId, Kind.REVENU, "Mon entreprise", v * Store.rate, date, ME,
                Store.bizName, usd = v, account = CASH))
            Store.upsert(BizMove(existing?.id ?: Store.newId(), date, "Retrait pour moi", v, note.text.toString().trim(), true, txId))
            dlg.dismiss(); refresh()
            snack(TF("👤 {0} ajouté à votre budget personnel", Fmt.usd(v)))
        }
        if (existing != null) dlg.getButton(DialogInterface.BUTTON_NEUTRAL).setOnClickListener {
            val tx = Store.transactions.firstOrNull { it.id == existing.txId }
            Store.delete(existing); dlg.dismiss(); refresh()
            snack(T("Supprimé"), T("ANNULER")) { tx?.let { Store.upsert(it) }; Store.upsert(existing); refresh() }
        }
    }

    /** Produit : nom, prix de vente, prix d'achat, stock de départ, seuil d'alerte. */
    fun product(act: MainActivity, existing: Product?): Unit = with(act) {
        val box = vbox(20)
        val name = field(T("Nom (ex. Bouteille de gaz 6 kg)"), existing?.let { T(it.name) } ?: "")
        box.addView(name)
        val sell = priceField(T("Prix de vente ($)"), existing?.sellPrice)
        val buy = priceField(T("Prix d'achat / de recharge ($)"), existing?.buyPrice?.takeIf { it > 0 })
        val init = intField(T("Stock de départ (bouteilles déjà là)"), existing?.initialStock)
        val alert = intField(T("Alerte quand il reste… (ex. 3)"), existing?.alertAt ?: 3)
        listOf(sell, buy, init, alert).forEach { box.addView(it) }
        existing?.let { box.addView(label(TF("Stock actuel : {0}", Store.stock(it)), 13f, C.ACCENT, true).apply { setPadding(0, dp(8), 0, 0) }) }
        val b = MaterialAlertDialogBuilder(this)
            .setTitle(if (existing == null) T("🛢️ Nouveau produit") else T("🛢️ Modifier le produit"))
            .setView(scroll(box))
            .setPositiveButton(T("Enregistrer"), null)
            .setNegativeButton(T("Annuler"), null)
        if (existing != null) b.setNeutralButton(T("Supprimer"), null)
        val dlg = b.show()
        dlg.getButton(DialogInterface.BUTTON_POSITIVE).setOnClickListener {
            val n = name.text.toString().trim()
            val sp = num(sell)
            if (n.isEmpty()) { name.error = T("Donnez un nom"); return@setOnClickListener }
            if (sp == null || sp <= 0) { sell.error = T("Entrez le prix de vente"); return@setOnClickListener }
            val keepName = if (existing != null && n == T(existing.name)) existing.name else n
            Store.upsert(Product(existing?.id ?: Store.newId(), keepName, sp, num(buy) ?: 0.0,
                init.text.toString().toIntOrNull() ?: 0, alert.text.toString().toIntOrNull() ?: 3))
            dlg.dismiss(); refresh()
        }
        if (existing != null) dlg.getButton(DialogInterface.BUTTON_NEUTRAL).setOnClickListener {
            MaterialAlertDialogBuilder(this).setMessage(TF("Supprimer « {0} » ? Les ventes déjà enregistrées restent.", T(existing.name)))
                .setPositiveButton(T("Supprimer")) { _, _ -> Store.delete(existing); dlg.dismiss(); refresh() }
                .setNegativeButton(T("Non"), null).show()
        }
    }

    fun bizSettings(act: MainActivity): Unit = with(act) {
        val box = vbox(20)
        val name = field(T("Nom de l'entreprise"), T(Store.bizName))
        box.addView(name)
        box.addView(small(T("Fonds de caisse au départ ($) — l'argent qu'il y avait déjà")))
        val cash = priceField(T("Fonds de caisse ($)"), Store.bizInitialCash.takeIf { it != 0.0 })
        box.addView(cash)
        MaterialAlertDialogBuilder(this)
            .setTitle(T("⚙ Mon entreprise"))
            .setView(box)
            .setPositiveButton(T("Enregistrer")) { _, _ ->
                val n = name.text.toString().trim()
                if (n.isNotEmpty() && n != T(Store.bizName)) Store.bizName = n
                Store.bizInitialCash = num(cash) ?: 0.0
                Store.save(); refresh()
            }
            .setNegativeButton(T("Annuler"), null)
            .show()
    }
}
