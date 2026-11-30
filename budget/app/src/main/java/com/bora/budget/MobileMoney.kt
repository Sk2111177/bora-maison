package com.bora.budget

import android.view.Gravity
import android.view.View
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import java.time.LocalDate
import java.time.YearMonth

/**
 * Lecture d'un SMS M-Pesa / Orange Money / Airtel Money copié-collé (ou partagé vers l'appli).
 * Aucune permission SMS n'est demandée : l'utilisateur choisit le message à importer.
 * Les formats changent selon l'opérateur : le résultat est toujours proposé pour vérification.
 */
object MobileMoney {

    data class Parsed(
        val operator: String?,     // "mpesa", "orange", "airtel" ou null
        val kind: Kind,
        val withdraw: Boolean,     // retrait chez un agent : compte mobile -> espèces
        val deposit: Boolean,      // dépôt chez un agent : espèces -> compte mobile
        val amount: Double?,
        val usd: Boolean,
        val fee: Double?,
        val party: String?,
        val ref: String?
    ) {
        /** Compte de l'appli correspondant à l'opérateur détecté. */
        val accountId: String? get() = operator?.let { op -> Store.accounts.firstOrNull { it.type == op }?.id }

        fun note(): String = listOfNotNull(party, ref?.let { "réf. $it" }).joinToString(" · ")
    }

    private const val CUR = "(USD|US\\$|CDF|FCFA|FC|Fc|\\$)"
    private const val NUM = "([0-9]{1,3}(?:[ ., ][0-9]{3})+(?:[.,][0-9]{1,2})?|[0-9]+(?:[.,][0-9]{1,2})?)"
    private val curThenNum = Regex("(?i)$CUR\\s*$NUM")
    private val numThenCur = Regex("(?i)$NUM\\s*$CUR")
    private val phone = Regex("(?:\\+?243|0)[0-9]{8,9}")
    private val name = Regex("(?:\\bde|\\bfrom|\\bà|\\bto|\\bvers|\\bpar|\\bby)\\s+([A-Z][A-Za-zÀ-ÿ'.-]+(?:\\s+[A-Z][A-Za-zÀ-ÿ'.-]+){0,2})")
    private val ref = Regex("(?i)(?:r[ée]f(?:[ée]rence)?|trans(?:action)?\\s*id|txn\\s*id|\\bid)\\s*[:#.]?\\s*([A-Z0-9][A-Z0-9.]{5,})")

    /** "25,000.00" / "25.000,00" / "25 000" / "10.5" -> nombre */
    fun parseNumber(raw: String): Double? {
        var s = raw.replace(" ", "").replace(" ", "")
        val dot = s.lastIndexOf('.')
        val comma = s.lastIndexOf(',')
        s = when {
            dot >= 0 && comma >= 0 -> if (dot > comma) s.replace(",", "") else s.replace(".", "").replace(',', '.')
            comma >= 0 -> if (s.length - comma - 1 == 3) s.replace(",", "") else s.replace(',', '.')
            dot >= 0 -> if (s.length - dot - 1 == 3 && s.count { it == '.' } >= 1 && s.substringBefore('.').length <= 3) s.replace(".", "") else s
            else -> s
        }
        return s.toDoubleOrNull()
    }

    private data class Money(val start: Int, val value: Double, val usd: Boolean)

    fun parse(text: String): Parsed {
        val low = text.lowercase()
        val found = mutableListOf<Money>()
        curThenNum.findAll(text).forEach { m ->
            parseNumber(m.groupValues[2])?.let { found.add(Money(m.range.first, it, isUsd(m.groupValues[1]))) }
        }
        numThenCur.findAll(text).forEach { m ->
            if (found.none { kotlin.math.abs(it.start - m.range.first) < 6 }) {
                parseNumber(m.groupValues[1])?.let { found.add(Money(m.range.first, it, isUsd(m.groupValues[2]))) }
            }
        }
        found.sortBy { it.start }

        var amount: Money? = null
        var fee: Money? = null
        for (m in found) {
            val ctx = low.substring(maxOf(0, m.start - 28), m.start)
            when {
                ctx.contains("solde") || ctx.contains("balance") || ctx.contains("bal.") -> {}
                ctx.contains("frais") || ctx.contains("fee") || ctx.contains("commission") || ctx.contains("charge") ->
                    if (fee == null) fee = m
                else -> if (amount == null) amount = m
            }
        }

        val operator = when {
            low.contains("m-pesa") || low.contains("mpesa") || low.contains("vodacom") -> "mpesa"
            low.contains("orange") -> "orange"
            low.contains("airtel") -> "airtel"
            else -> null
        }
        val withdraw = listOf("retrait", "withdraw", "cash out", "cashout", "retiré").any { low.contains(it) }
        val deposit = !withdraw && listOf("dépôt", "depot", "deposit", "cash in", "cashin").any { low.contains(it) }
        val received = listOf("reçu", "recu ", "received", "crédité", "credite", "credited", "vous a envoyé",
            "vous a envoye", "sent you", "has sent").any { low.contains(it) }
        val kind = if (received || deposit) Kind.REVENU else Kind.DEPENSE

        val party = name.find(text)?.groupValues?.get(1)?.takeIf {
            !it.contains("M-PESA", true) && !it.contains("Orange", true) && !it.contains("Airtel", true)
        } ?: phone.find(text)?.value
        val reference = ref.find(text)?.groupValues?.get(1)

        val a = amount ?: found.firstOrNull()
        return Parsed(operator, kind, withdraw, deposit, a?.value, a?.usd ?: false,
            fee?.value?.takeIf { it > 0 }, party, reference)
    }

    private fun isUsd(c: String) = c.equals("USD", true) || c.equals("US$", true) || c == "$"
}

// ======================================================================= PAGE « MES COMPTES »

fun MainActivity.accountsPage(): View {
    val root = vbox()
    val today = LocalDate.now()
    val total = Store.accounts.sumOf { Store.accountBalance(it.id) }

    val head = vbox()
    head.addView(label(T("Total de tous mes comptes"), 13f, C.MUTED))
    head.addView(label(Fmt.money(total), 26f, if (total >= 0) C.ACCENT else C.RED, true))
    head.addView(label("≈ " + Fmt.toUsd(total), 13f, C.MUTED))
    val actions = hbox()
    actions.addView(outlinedButton(T("⇄ Transfert")) { Dialogs.transfer(this, null) }, lp(0, WRAP, 1f).apply { rightMargin = dp(6) })
    actions.addView(outlinedButton(T("📩 Coller un SMS")) { Dialogs.smsImport(this, null) }, lp(0, WRAP, 1f))
    head.addView(actions, lp().apply { topMargin = dp(8) })
    root.addView(card(head))

    val ym = YearMonth.now()
    Store.accounts.forEach { a ->
        val box = hbox()
        val dot = label(a.emoji, 22f).apply {
            gravity = Gravity.CENTER
            background = android.graphics.drawable.GradientDrawable().apply {
                shape = android.graphics.drawable.GradientDrawable.OVAL
                setColor((a.color and 0x00FFFFFF) or 0x40000000)
                setStroke(dp(2), a.color)
            }
        }
        box.addView(dot, lp(dp(48), dp(48)).apply { rightMargin = dp(12) })
        val mid = vbox()
        mid.addView(label(a.displayName, 16f, C.TEXT, true))
        val month = Store.transactions.filter { it.account == a.id && YearMonth.from(it.date) == ym }
        val inM = month.filter { it.signed > 0 }.sumOf { it.signed }
        val outM = -month.filter { it.signed < 0 }.sumOf { it.signed }
        mid.addView(label(TF("Ce mois : +{0} / −{1}", Fmt.compact(inM), Fmt.compact(outM)), 12f, C.MUTED))
        box.addView(mid, lp(0, WRAP, 1f))
        val bal = Store.accountBalance(a.id, today)
        val right = vbox()
        right.gravity = Gravity.END
        right.addView(label(Fmt.money(bal), 15f, if (bal >= 0) C.TEXT else C.RED, true).apply { gravity = Gravity.END })
        right.addView(label("≈ " + Fmt.toUsd(bal), 11f, C.MUTED).apply { gravity = Gravity.END })
        box.addView(right)
        val c = card(box, 12)
        c.setOnClickListener { Dialogs.account(this, a) }
        root.addView(c)
    }

    val recent = Store.transfers.sortedByDescending { it.date }.take(10)
    if (recent.isNotEmpty()) {
        val box = vbox()
        box.addView(sectionTitle(T("⇄ Derniers transferts")))
        recent.forEach { tr ->
            val row = hbox()
            row.setPadding(0, dp(6), 0, dp(6))
            val mid = vbox()
            mid.addView(label("${Store.account(tr.from).displayName} → ${Store.account(tr.to).displayName}", 14f, C.TEXT, true))
            mid.addView(label(listOfNotNull(Fmt.shortDay(tr.date), if (tr.usd > 0) "💵 " + Fmt.usd(tr.usd) else null,
                tr.note.ifEmpty { null }).joinToString(" · "), 12f, C.MUTED))
            row.addView(mid, lp(0, WRAP, 1f))
            row.addView(label(Fmt.money(tr.amount), 14f, C.ACCENT, true))
            row.setOnClickListener {
                MaterialAlertDialogBuilder(this)
                    .setMessage(T("Supprimer ce transfert ?"))
                    .setPositiveButton(T("Supprimer")) { _, _ ->
                        Store.delete(tr); refresh()
                        snack(T("Transfert supprimé"), T("ANNULER")) { Store.upsert(tr); refresh() }
                    }
                    .setNegativeButton(T("Non"), null).show()
            }
            box.addView(row)
        }
        root.addView(card(box))
    }

    val help = vbox()
    help.addView(sectionTitle(T("📩 Importer un SMS Mobile Money")))
    help.addView(label(T("1. Dans vos messages, appuyez longuement sur le SMS de M-Pesa, Orange Money ou Airtel Money.\n") +
        T("2. Choisissez « Partager » puis HVN GESTION — ou « Copier » puis « Coller un SMS » ici.\n") +
        T("3. Vérifiez le montant, les frais et le compte, puis enregistrez.\n\n") +
        T("L'appli ne lit jamais vos SMS d'elle-même : vous choisissez ce que vous importez."), 13f, C.MUTED))
    root.addView(card(help))

    root.addView(bottomSpace())
    return scroll(root)
}
