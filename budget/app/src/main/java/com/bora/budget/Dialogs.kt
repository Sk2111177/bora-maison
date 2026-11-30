package com.bora.budget

import android.app.DatePickerDialog
import android.app.TimePickerDialog
import android.content.DialogInterface
import android.text.InputType
import android.widget.ArrayAdapter
import android.widget.AutoCompleteTextView
import android.widget.EditText
import android.widget.Spinner
import android.widget.Toast
import com.google.android.material.chip.Chip
import com.google.android.material.chip.ChipGroup
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import java.time.LocalDate
import java.util.Locale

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

    // ------------------------------------------------------------------ Opération
    fun transaction(act: MainActivity, existing: Transaction?, presetKind: Kind = Kind.DEPENSE): Unit = with(act) {
        var kind = existing?.kind ?: presetKind
        var date = existing?.date ?: defaultDate()

        val box = vbox(20)
        box.addView(label("Type", 12f, C.MUTED))
        val chips = ChipGroup(this).apply { isSingleSelection = true; isSelectionRequired = true }
        val chipIds = mutableMapOf<Int, Kind>()
        Kind.values().forEach { k ->
            val chip = Chip(this).apply {
                id = android.view.View.generateViewId()
                text = k.label
                isCheckable = true
                isChecked = k == kind
            }
            chipIds[chip.id] = k
            chips.addView(chip)
        }
        box.addView(chips)

        val amount = field("Montant (${Store.currency})",
            existing?.amount?.let { Fmt.number(it).replace(" ", "").replace(',', '.') } ?: "",
            InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL)
        box.addView(amount)

        box.addView(label("Catégorie", 12f, C.MUTED).apply { setPadding(0, dp(10), 0, 0) })
        var category = spinner(kind.categories, existing?.category)
        box.addView(category)

        box.addView(label("Pour qui ?", 12f, C.MUTED).apply { setPadding(0, dp(10), 0, 0) })
        val person = spinner(Store.allPeople, existing?.person ?: ME)
        box.addView(person)

        val dateBtn = outlinedButton("📅  " + Fmt.day(date)) {}
        dateBtn.setOnClickListener { pickDate(date) { date = it; dateBtn.text = "📅  " + Fmt.day(it) } }
        box.addView(dateBtn, lp().apply { topMargin = dp(10) })

        val note = field("Note (facultatif)", existing?.note ?: "")
        box.addView(note)

        chips.setOnCheckedStateChangeListener { _, ids ->
            val k = ids.firstOrNull()?.let { chipIds[it] } ?: return@setOnCheckedStateChangeListener
            kind = k
            val idx = box.indexOfChild(category)
            box.removeView(category)
            category = spinner(k.categories, null)
            box.addView(category, idx)
        }

        val b = MaterialAlertDialogBuilder(this)
            .setTitle(if (existing == null) "Nouvelle opération" else "Modifier l'opération")
            .setView(scroll(box))
            .setPositiveButton("Enregistrer", null)
            .setNegativeButton("Annuler", null)
        if (existing != null) b.setNeutralButton("Supprimer", null)
        val dlg = b.show()

        dlg.getButton(DialogInterface.BUTTON_POSITIVE).setOnClickListener {
            val v = amount.text.toString().replace(" ", "").replace(',', '.').toDoubleOrNull()
            if (v == null || v <= 0) {
                Toast.makeText(this, "Entrez un montant valide", Toast.LENGTH_SHORT).show()
                return@setOnClickListener
            }
            Store.upsert(
                Transaction(existing?.id ?: Store.newId(), kind, category.selectedItem as String, v, date,
                    person.selectedItem as String, note.text.toString().trim())
            )
            dlg.dismiss(); refresh()
        }
        if (existing != null) dlg.getButton(DialogInterface.BUTTON_NEUTRAL).setOnClickListener {
            MaterialAlertDialogBuilder(this).setMessage("Supprimer cette opération ?")
                .setPositiveButton("Supprimer") { _, _ -> Store.delete(existing); dlg.dismiss(); refresh() }
                .setNegativeButton("Non", null).show()
        }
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

        val b = MaterialAlertDialogBuilder(this)
            .setTitle(if (existing == null) "Nouvelle tâche" else "Modifier la tâche")
            .setView(scroll(box))
            .setPositiveButton("Enregistrer", null)
            .setNegativeButton("Annuler", null)
        if (existing != null) b.setNeutralButton("Supprimer", null)
        val dlg = b.show()
        dlg.getButton(DialogInterface.BUTTON_POSITIVE).setOnClickListener {
            val txt = title.text.toString().trim()
            if (txt.isEmpty()) { Toast.makeText(this, "Écrivez la tâche", Toast.LENGTH_SHORT).show(); return@setOnClickListener }
            Store.upsert(Task(existing?.id ?: Store.newId(), date, time, txt, existing?.done ?: false))
            dlg.dismiss(); refresh()
        }
        if (existing != null) dlg.getButton(DialogInterface.BUTTON_NEUTRAL).setOnClickListener {
            Store.delete(existing); dlg.dismiss(); refresh()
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

        val b = MaterialAlertDialogBuilder(this)
            .setTitle(if (existing == null) "Nouvelle visite" else "Modifier la visite")
            .setView(scroll(box))
            .setPositiveButton("Enregistrer", null)
            .setNegativeButton("Annuler", null)
        if (existing != null) b.setNeutralButton("Supprimer", null)
        val dlg = b.show()
        dlg.getButton(DialogInterface.BUTTON_POSITIVE).setOnClickListener {
            val name = friend.text.toString().trim()
            if (name.isEmpty()) { Toast.makeText(this, "Entrez le nom", Toast.LENGTH_SHORT).show(); return@setOnClickListener }
            Store.upsert(Visit(existing?.id ?: Store.newId(), date, time, name, note.text.toString().trim()))
            selectedVisitDay = date
            dlg.dismiss(); refresh()
        }
        if (existing != null) dlg.getButton(DialogInterface.BUTTON_NEUTRAL).setOnClickListener {
            Store.delete(existing); dlg.dismiss(); refresh()
        }
    }

    // ------------------------------------------------------------------ Paramètres
    fun settings(act: MainActivity): Unit = with(act) {
        val box = vbox(20)
        box.addView(label("Monnaie", 12f, C.MUTED))
        val cur = field("FCFA, €, \$, GNF…", Store.currency)
        box.addView(cur)
        box.addView(label("Personnes à charge / pour qui je dépense", 12f, C.MUTED).apply { setPadding(0, dp(14), 0, 0) })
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
                Store.currency = cur.text.toString().trim().ifEmpty { "FCFA" }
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
}
