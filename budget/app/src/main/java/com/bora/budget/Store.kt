package com.bora.budget

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject
import java.security.MessageDigest
import java.time.LocalDate
import java.time.YearMonth

/** Les 4 grands types d'opérations. sign = effet sur l'argent disponible. */
enum class Kind(private val fr: String, private val frPlural: String, val sign: Int, val color: Int) {
    REVENU("Revenu", "Revenus", +1, C.GREEN),
    DEPENSE("Dépense", "Dépenses", -1, C.RED),
    EPARGNE("Épargne", "Épargne", -1, C.BLUE),
    DON("Don", "Dons", -1, C.PURPLE);

    /** Nom affiché, traduit dans la langue choisie. */
    val label: String get() = L.t(fr)
    val plural: String get() = L.t(frPlural)

    val categories: List<String>
        get() = when (this) {
            REVENU -> listOf("Salaire", "Aides", "Bourse", "Vente / commerce", "Cadeau reçu", "Transfert reçu", "Mon entreprise", "Autre revenu")
            DEPENSE -> listOf(
                "Loyer", "Nourriture", "Carburant", "Études", "Forfait internet",
                "Transport", "Électricité / eau", "Santé", "Vêtements", "Loisirs",
                "Transfert envoyé", "Frais Mobile Money", "Autre dépense"
            )
            EPARGNE -> listOf("Épargne", "Tontine", "Projet")
            DON -> listOf("Don", "Famille", "Lieu de culte", "Association", "Aide à un proche")
        }
}

data class Transaction(
    val id: Long,
    val kind: Kind,
    val category: String,
    val amount: Double,
    val date: LocalDate,
    val person: String,
    val note: String,
    val goalId: Long = 0L,         // objectif d'épargne lié (0 = aucun)
    val usd: Double = 0.0,         // montant saisi en dollars (0 = saisi en monnaie locale)
    val account: String = CASH     // compte utilisé : espèces, M-Pesa, Orange Money, Airtel Money…
) {
    val signed: Double get() = kind.sign * amount
}

data class Task(val id: Long, val date: LocalDate, val time: String, val title: String, var done: Boolean)

data class Visit(val id: Long, val date: LocalDate, val time: String, val friend: String, val note: String)

data class Goal(val id: Long, val name: String, val target: Double, val deadline: LocalDate?)

data class Debt(
    val id: Long,
    val person: String,
    val amount: Double,
    val theyOweMe: Boolean,        // true = j'ai prêté ; false = j'ai emprunté
    val date: LocalDate,
    val due: LocalDate?,
    val note: String,
    var settled: Boolean,
    val usd: Double = 0.0
)

/** Opération répétée chaque mois (loyer, forfait, salaire…). */
data class Recurring(
    val id: Long,
    val kind: Kind,
    val category: String,
    val amount: Double,
    val person: String,
    val note: String,
    val day: Int,                  // jour du mois
    var last: YearMonth,           // dernier mois déjà ajouté
    val account: String = CASH
)

/** Un compte / porte-monnaie : espèces, M-Pesa, Orange Money, Airtel Money, banque… */
data class Account(
    val id: String,
    val name: String,
    val type: String,              // cash, mpesa, orange, airtel, bank, other
    val initial: Double            // solde de départ (monnaie locale)
) {
    val color: Int
        get() = when (type) {
            "cash" -> 0xFF66BB6A.toInt()
            "mpesa" -> 0xFF00A651.toInt()
            "orange" -> 0xFFFF7900.toInt()
            "airtel" -> 0xFFE40000.toInt()
            "bank" -> 0xFF42A5F5.toInt()
            else -> 0xFF9E9E9E.toInt()
        }
    val emoji: String
        get() = when (type) { "cash" -> "💵"; "bank" -> "🏦"; "other" -> "👛"; else -> "📱" }
    val displayName: String get() = if (type == "cash") L.t(name) else name
}

/** Transfert d'argent d'un compte à un autre (ex. retrait M-Pesa → espèces). Ne change pas le total. */
data class Transfer(
    val id: Long,
    val from: String,
    val to: String,
    val amount: Double,
    val date: LocalDate,
    val note: String,
    val usd: Double = 0.0
)

/** Un trade du journal de trading (Premium). Montants en dollars. */
data class Trade(
    val id: Long,
    val date: LocalDate,
    val pair: String,
    val buy: Boolean,
    val lot: Double,
    val entry: Double?,
    val sl: Double?,
    val tp: Double?,
    val exit: Double?,
    val pnl: Double?,          // résultat en $ (null = trade encore ouvert)
    val strategy: String,
    val emotion: String,
    val note: String,
    val rulesOk: Boolean,
    val image: String          // capture du graphique (adresse du fichier), "" si aucune
) {
    val closed: Boolean get() = pnl != null
    /** Rapport gain/risque prévu (distance TP / distance SL). */
    val plannedRR: Double?
        get() = if (entry != null && sl != null && tp != null && entry != sl) kotlin.math.abs(tp - entry) / kotlin.math.abs(entry - sl) else null
}

// ---------------------------------------------------------------- Mon entreprise (vente de gaz…)
/** Produit vendu (ex. bouteille de gaz 6 kg). Prix en dollars. */
data class Product(
    val id: Long,
    val name: String,
    val sellPrice: Double,
    val buyPrice: Double,          // prix d'achat / de recharge (pour le bénéfice)
    val initialStock: Int,
    val alertAt: Int               // alerte quand le stock descend à ce niveau
)

data class SaleItem(val productId: Long, val qty: Int, val unitPrice: Double, val unitCost: Double) {
    val total: Double get() = qty * unitPrice
    val profit: Double get() = qty * (unitPrice - unitCost)
}

data class Sale(
    val id: Long,
    val date: LocalDate,
    val items: List<SaleItem>,
    val payment: String,           // cash, mpesa, orange, airtel
    val client: String,
    val note: String
) {
    val total: Double get() = items.sumOf { it.total }
    val profit: Double get() = items.sumOf { it.profit }
    val qty: Int get() = items.sumOf { it.qty }
}

/** Approvisionnement : bouteilles achetées ou rechargées (entrée en stock, sortie de caisse). */
data class Restock(val id: Long, val date: LocalDate, val productId: Long, val qty: Int, val unitCost: Double, val note: String) {
    val total: Double get() = qty * unitCost
}

/** Dépense de l'entreprise (transport, loyer du dépôt…) ou retrait pour moi (withdrawal = true). */
data class BizMove(
    val id: Long,
    val date: LocalDate,
    val label: String,
    val amount: Double,
    val note: String,
    val withdrawal: Boolean,
    val txId: Long = 0L            // opération créée dans le budget perso (retrait)
)

const val ME = "Moi"
const val CASH = "cash"
const val TOTAL_BUDGET = "*TOTAL*"

object Store {
    private lateinit var prefs: SharedPreferences
    private var counter = 0L

    val transactions = mutableListOf<Transaction>()
    val tasks = mutableListOf<Task>()
    val visits = mutableListOf<Visit>()
    val goals = mutableListOf<Goal>()
    val debts = mutableListOf<Debt>()
    val recurring = mutableListOf<Recurring>()
    val budgets = mutableMapOf<String, Double>()   // catégorie -> plafond mensuel
    val accounts = mutableListOf<Account>()
    val transfers = mutableListOf<Transfer>()
    val trades = mutableListOf<Trade>()

    // Mon entreprise
    var bizName = "Mon entreprise de gaz"
    var bizInitialCash = 0.0
    val products = mutableListOf<Product>()
    val sales = mutableListOf<Sale>()
    val restocks = mutableListOf<Restock>()
    val bizMoves = mutableListOf<BizMove>()

    // Compte utilisateur (sur le téléphone)
    var profileName = ""   // nom affiché (compte en ligne)
    var accLogin = ""      // e-mail ou numéro de téléphone
    var accName = ""
    var accSalt = ""
    var accHash = ""
    var accRecSalt = ""
    var accRecHash = ""
    val tradingRules = mutableListOf<String>()
    var tradingCapital = 0.0

    /** Taux du dollar mis à jour automatiquement par internet. */
    var rateAuto = false
    val people = mutableListOf<String>()
    var currency = "FC"

    /** Taux du dollar : 1 $ = rate (monnaie locale). */
    var rate = 2400.0
    var rateDate: LocalDate? = null

    /** Thème de couleurs (voir Palettes). */
    var theme = "or"

    /** Langue : "fr" ou "en". */
    var lang = if (java.util.Locale.getDefault().language == "en") "en" else "fr"

    /** Date de la dernière sauvegarde exportée. */
    var lastBackup: LocalDate? = null
    var remindBackup = true

    /** Dernier compte utilisé (proposé par défaut). */
    var lastAccount = CASH

    // Rappels
    var remindDaily = true
    var remindDailyTime = "20:00"
    var remindVisits = true
    var remindTasks = true

    /** Mois affiché sur l'accueil et dans les opérations. */
    var month: YearMonth = YearMonth.now()

    private var appCtx: Context? = null

    fun init(ctx: Context) {
        if (appCtx != null) return
        appCtx = ctx.applicationContext
        prefs = ctx.getSharedPreferences("bora_budget", Context.MODE_PRIVATE)
        load()
    }

    fun newId(): Long = System.currentTimeMillis() * 100 + (counter++ % 100)

    val allPeople: List<String> get() = listOf(ME) + people

    // ---------- Opérations ----------
    fun upsert(t: Transaction) { transactions.removeAll { it.id == t.id }; transactions.add(t); save() }
    fun delete(t: Transaction) { transactions.removeAll { it.id == t.id }; save() }

    fun inMonth(ym: YearMonth): List<Transaction> =
        transactions.filter { YearMonth.from(it.date) == ym }
            .sortedWith(compareByDescending<Transaction> { it.date }.thenByDescending { it.id })

    fun totals(list: List<Transaction>): Map<Kind, Double> =
        Kind.values().associateWith { k -> list.filter { it.kind == k }.sumOf { it.amount } }

    fun balanceAt(d: LocalDate): Double =
        accounts.sumOf { it.initial } + transactions.filter { !it.date.isAfter(d) }.sumOf { it.signed }

    // ---------- Comptes et Mobile Money ----------
    fun defaultAccounts() = listOf(
        Account(CASH, "Espèces", "cash", 0.0),
        Account("mpesa", "M-Pesa", "mpesa", 0.0),
        Account("orange", "Orange Money", "orange", 0.0),
        Account("airtel", "Airtel Money", "airtel", 0.0)
    )

    fun account(id: String): Account = accounts.firstOrNull { it.id == id } ?: accounts.firstOrNull() ?: defaultAccounts()[0]

    fun accountBalance(id: String, upTo: LocalDate = LocalDate.MAX): Double {
        val a = accounts.firstOrNull { it.id == id } ?: return 0.0
        return a.initial +
            transactions.filter { it.account == id && !it.date.isAfter(upTo) }.sumOf { it.signed } +
            transfers.filter { it.to == id && !it.date.isAfter(upTo) }.sumOf { it.amount } -
            transfers.filter { it.from == id && !it.date.isAfter(upTo) }.sumOf { it.amount }
    }

    fun upsert(a: Account) {
        val i = accounts.indexOfFirst { it.id == a.id }
        if (i >= 0) accounts[i] = a else accounts.add(a)
        save()
    }

    /** Supprime un compte : ses opérations passent sur « Espèces ». */
    fun delete(a: Account) {
        if (a.id == CASH) return
        accounts.removeAll { it.id == a.id }
        transactions.replaceAll { if (it.account == a.id) it.copy(account = CASH) else it }
        transfers.removeAll { it.from == a.id || it.to == a.id }
        save()
    }

    fun upsert(t: Transfer) { transfers.removeAll { it.id == t.id }; transfers.add(t); save() }
    fun upsert(t: Trade) { trades.removeAll { it.id == t.id }; trades.add(t); save() }

    // ---------- Mon entreprise ----------
    fun defaultProducts() = listOf(
        Product(1L, "Bouteille de gaz 6 kg", 11.0, 0.0, 0, 3),
        Product(2L, "Bouteille de gaz 12 kg", 22.0, 0.0, 0, 3)
    )
    fun product(id: Long): Product? = products.firstOrNull { it.id == id }
    fun stock(p: Product, upTo: LocalDate = LocalDate.MAX): Int =
        p.initialStock + restocks.filter { it.productId == p.id && !it.date.isAfter(upTo) }.sumOf { it.qty } -
            sales.filter { !it.date.isAfter(upTo) }.sumOf { s -> s.items.filter { it.productId == p.id }.sumOf { it.qty } }
    /** Argent en caisse de l'entreprise (en $). */
    fun bizCash(upTo: LocalDate = LocalDate.MAX): Double =
        bizInitialCash + sales.filter { !it.date.isAfter(upTo) }.sumOf { it.total } -
            restocks.filter { !it.date.isAfter(upTo) }.sumOf { it.total } -
            bizMoves.filter { !it.date.isAfter(upTo) }.sumOf { it.amount }
    fun stockValue(): Double = products.sumOf { maxOf(0, stock(it)) * it.buyPrice }
    fun upsert(p: Product) { val i = products.indexOfFirst { it.id == p.id }; if (i >= 0) products[i] = p else products.add(p); save() }
    fun delete(p: Product) { products.removeAll { it.id == p.id }; save() }
    fun upsert(x: Sale) { sales.removeAll { it.id == x.id }; sales.add(x); save() }
    fun delete(x: Sale) { sales.removeAll { it.id == x.id }; save() }
    fun upsert(x: Restock) { restocks.removeAll { it.id == x.id }; restocks.add(x); save() }
    fun delete(x: Restock) { restocks.removeAll { it.id == x.id }; save() }
    fun upsert(x: BizMove) { bizMoves.removeAll { it.id == x.id }; bizMoves.add(x); save() }
    fun delete(x: BizMove) {
        bizMoves.removeAll { it.id == x.id }
        if (x.txId != 0L) transactions.removeAll { it.id == x.txId }
        save()
    }

    // ---------- Compte utilisateur ----------
    val hasAccount: Boolean get() = accHash.isNotEmpty()
    var loggedIn: Boolean
        get() = prefs.getBoolean("loggedIn", false)
        set(v) { prefs.edit().putBoolean("loggedIn", v).apply() }
    fun delete(t: Trade) { trades.removeAll { it.id == t.id }; save() }

    val defaultRules = listOf(
        "J'ai placé un stop loss", "Je risque 2 % du capital ou moins", "Le trade suit ma stratégie",
        "Je ne trade pas sous le coup de l'émotion", "Pas d'annonce économique importante dans l'heure"
    )

    /** Accès direct aux préférences (Premium, administrateur). */
    val sp: SharedPreferences get() = prefs
    fun delete(t: Transfer) { transfers.removeAll { it.id == t.id }; save() }

    fun savingsAt(d: LocalDate): Double =
        transactions.filter { it.kind == Kind.EPARGNE && !it.date.isAfter(d) }.sumOf { it.amount }

    fun firstMonth(): YearMonth = transactions.minOfOrNull { YearMonth.from(it.date) } ?: YearMonth.now()

    fun search(q: String): List<Transaction> {
        val s = q.trim().lowercase()
        if (s.isEmpty()) return emptyList()
        return transactions.filter {
            it.category.lowercase().contains(s) || L.t(it.category).lowercase().contains(s) ||
                it.note.lowercase().contains(s) || account(it.account).name.lowercase().contains(s) ||
                it.person.lowercase().contains(s) || it.kind.label.lowercase().contains(s) ||
                Fmt.number(it.amount).replace(" ", "").contains(s.replace(" ", ""))
        }.sortedWith(compareByDescending<Transaction> { it.date }.thenByDescending { it.id })
    }

    // ---------- Budgets ----------
    fun spent(category: String, ym: YearMonth): Double =
        transactions.filter { it.kind == Kind.DEPENSE && YearMonth.from(it.date) == ym &&
            (category == TOTAL_BUDGET || it.category == category) }.sumOf { it.amount }

    // ---------- Objectifs ----------
    fun goalSaved(g: Goal): Double = transactions.filter { it.goalId == g.id }.sumOf { it.signed * -1 }
    fun upsert(g: Goal) { goals.removeAll { it.id == g.id }; goals.add(g); save() }
    fun delete(g: Goal) { goals.removeAll { it.id == g.id }; save() }

    // ---------- Dettes ----------
    fun upsert(d: Debt) { debts.removeAll { it.id == d.id }; debts.add(d); save() }
    fun delete(d: Debt) { debts.removeAll { it.id == d.id }; save() }

    // ---------- Récurrentes ----------
    fun upsert(r: Recurring) { recurring.removeAll { it.id == r.id }; recurring.add(r); save() }
    fun delete(r: Recurring) { recurring.removeAll { it.id == r.id }; save() }

    /** Ajoute les opérations récurrentes arrivées à échéance. Renvoie celles qui ont été créées. */
    fun applyRecurring(today: LocalDate = LocalDate.now()): List<Transaction> {
        val created = mutableListOf<Transaction>()
        val now = YearMonth.from(today)
        recurring.forEach { r ->
            var m = r.last.plusMonths(1)
            while (!m.isAfter(now)) {
                val d = m.atDay(minOf(r.day, m.lengthOfMonth()))
                if (d.isAfter(today)) break
                val t = Transaction(newId(), r.kind, r.category, r.amount, d, r.person,
                    (r.note.ifEmpty { "" } + " 🔁").trim(), account = r.account)
                transactions.add(t); created.add(t)
                r.last = m
                m = m.plusMonths(1)
            }
        }
        if (created.isNotEmpty()) save()
        return created
    }

    // ---------- Tâches ----------
    fun upsert(t: Task) { tasks.removeAll { it.id == t.id }; tasks.add(t); save() }
    fun delete(t: Task) { tasks.removeAll { it.id == t.id }; save() }
    fun tasksOn(d: LocalDate): List<Task> =
        tasks.filter { it.date == d }.sortedWith(compareBy<Task> { it.time.ifEmpty { "99" } }.thenBy { it.id })

    // ---------- Visites ----------
    fun upsert(v: Visit) { visits.removeAll { it.id == v.id }; visits.add(v); save() }
    fun delete(v: Visit) { visits.removeAll { it.id == v.id }; save() }
    fun visitsOn(d: LocalDate): List<Visit> = visits.filter { it.date == d }.sortedBy { it.time.ifEmpty { "99" } }
    fun upcomingVisits(from: LocalDate, max: Int): List<Visit> =
        visits.filter { !it.date.isBefore(from) }
            .sortedWith(compareBy<Visit> { it.date }.thenBy { it.time.ifEmpty { "99" } }).take(max)
    fun friendNames(): List<String> = visits.map { it.friend }.distinct().sorted()

    // ---------- Première ouverture ----------
    var onboarded: Boolean
        get() = prefs.getBoolean("onboarded", false)
        set(v) { prefs.edit().putBoolean("onboarded", v).apply() }

    // ---------- Code PIN ----------
    fun hasPin(): Boolean = prefs.getString("pin", "").orEmpty().isNotEmpty()
    fun checkPin(p: String): Boolean = hash(p) == prefs.getString("pin", "")
    fun setPin(p: String?) { prefs.edit().putString("pin", if (p.isNullOrEmpty()) "" else hash(p)).apply() }
    private fun hash(s: String): String =
        MessageDigest.getInstance("SHA-256").digest(("bora:$s").toByteArray()).joinToString("") { "%02x".format(it) }

    // ---------- Sauvegarde ----------
    fun save() {
        prefs.edit().putString("data", toJson().toString()).apply()
        appCtx?.let { Reminders.scheduleAll(it) }
        Sync.changed()
    }

    fun toJson(): JSONObject {
        val o = JSONObject()
        o.put("version", 4)
        o.put("currency", currency)
        o.put("rate", rate)
        o.put("rateDate", rateDate?.toEpochDay() ?: -1L)
        o.put("theme", theme)
        o.put("lang", lang)
        if (profileName.isNotEmpty()) o.put("profile", JSONObject().put("name", profileName))
        if (hasAccount) o.put("account", JSONObject().put("login", accLogin).put("name", accName).put("salt", accSalt)
            .put("hash", accHash).put("rsalt", accRecSalt).put("rhash", accRecHash))
        o.put("biz", JSONObject().put("name", bizName).put("cash", bizInitialCash)
            .put("products", JSONArray().apply {
                products.forEach { put(JSONObject().put("id", it.id).put("name", it.name).put("sell", it.sellPrice)
                    .put("buy", it.buyPrice).put("stock", it.initialStock).put("alert", it.alertAt)) }
            })
            .put("sales", JSONArray().apply {
                sales.forEach { x ->
                    put(JSONObject().put("id", x.id).put("d", x.date.toEpochDay()).put("pay", x.payment).put("client", x.client)
                        .put("n", x.note).put("items", JSONArray().apply {
                            x.items.forEach { put(JSONObject().put("p", it.productId).put("q", it.qty).put("pr", it.unitPrice).put("c", it.unitCost)) }
                        }))
                }
            })
            .put("restocks", JSONArray().apply {
                restocks.forEach { put(JSONObject().put("id", it.id).put("d", it.date.toEpochDay()).put("p", it.productId)
                    .put("q", it.qty).put("c", it.unitCost).put("n", it.note)) }
            })
            .put("moves", JSONArray().apply {
                bizMoves.forEach { put(JSONObject().put("id", it.id).put("d", it.date.toEpochDay()).put("l", it.label)
                    .put("a", it.amount).put("n", it.note).put("w", it.withdrawal).put("tx", it.txId)) }
            }))
        o.put("rateAuto", rateAuto)
        o.put("tradingCapital", tradingCapital)
        o.put("tradingRules", JSONArray(tradingRules))
        o.put("trades", JSONArray().apply {
            trades.forEach {
                put(JSONObject().put("id", it.id).put("d", it.date.toEpochDay()).put("pair", it.pair).put("buy", it.buy)
                    .put("lot", it.lot).put("en", it.entry ?: JSONObject.NULL).put("sl", it.sl ?: JSONObject.NULL)
                    .put("tp", it.tp ?: JSONObject.NULL).put("ex", it.exit ?: JSONObject.NULL).put("pnl", it.pnl ?: JSONObject.NULL)
                    .put("st", it.strategy).put("emo", it.emotion).put("n", it.note).put("ok", it.rulesOk).put("img", it.image))
            }
        })
        o.put("lastBackup", lastBackup?.toEpochDay() ?: -1L)
        o.put("lastAccount", lastAccount)
        o.put("accounts", JSONArray().apply {
            accounts.forEach { put(JSONObject().put("id", it.id).put("name", it.name).put("type", it.type).put("init", it.initial)) }
        })
        o.put("transfers", JSONArray().apply {
            transfers.forEach {
                put(JSONObject().put("id", it.id).put("from", it.from).put("to", it.to).put("a", it.amount)
                    .put("d", it.date.toEpochDay()).put("n", it.note).put("u", it.usd))
            }
        })
        o.put("people", JSONArray(people))
        o.put("transactions", JSONArray().apply {
            transactions.forEach {
                put(JSONObject().put("id", it.id).put("k", it.kind.name).put("c", it.category).put("a", it.amount)
                    .put("d", it.date.toEpochDay()).put("p", it.person).put("n", it.note).put("g", it.goalId).put("u", it.usd).put("acc", it.account))
            }
        })
        o.put("tasks", JSONArray().apply {
            tasks.forEach {
                put(JSONObject().put("id", it.id).put("d", it.date.toEpochDay()).put("h", it.time)
                    .put("t", it.title).put("ok", it.done))
            }
        })
        o.put("visits", JSONArray().apply {
            visits.forEach {
                put(JSONObject().put("id", it.id).put("d", it.date.toEpochDay()).put("h", it.time)
                    .put("f", it.friend).put("n", it.note))
            }
        })
        o.put("goals", JSONArray().apply {
            goals.forEach {
                put(JSONObject().put("id", it.id).put("name", it.name).put("target", it.target)
                    .put("dl", it.deadline?.toEpochDay() ?: -1L))
            }
        })
        o.put("debts", JSONArray().apply {
            debts.forEach {
                put(JSONObject().put("id", it.id).put("p", it.person).put("a", it.amount).put("me", it.theyOweMe)
                    .put("d", it.date.toEpochDay()).put("due", it.due?.toEpochDay() ?: -1L).put("n", it.note)
                    .put("ok", it.settled).put("u", it.usd))
            }
        })
        o.put("recurring", JSONArray().apply {
            recurring.forEach {
                put(JSONObject().put("id", it.id).put("k", it.kind.name).put("c", it.category).put("a", it.amount)
                    .put("p", it.person).put("n", it.note).put("day", it.day).put("last", it.last.toString())
                    .put("acc", it.account))
            }
        })
        o.put("budgets", JSONObject().apply { budgets.forEach { (k, v) -> put(k, v) } })
        o.put("reminders", JSONObject().put("daily", remindDaily).put("dailyTime", remindDailyTime)
            .put("visits", remindVisits).put("tasks", remindTasks).put("backup", remindBackup))
        return o
    }

    /** Remplace toutes les données par celles du JSON (restauration). */
    fun fromJson(o: JSONObject) {
        transactions.clear(); tasks.clear(); visits.clear(); people.clear()
        goals.clear(); debts.clear(); recurring.clear(); budgets.clear(); accounts.clear(); transfers.clear()
        currency = o.optString("currency", "FC").ifEmpty { "FC" }
        // Version 3 : passage au franc congolais par défaut
        if (o.optInt("version", 1) < 3 && currency == "FCFA") currency = "FC"
        rate = o.optDouble("rate", 2400.0).takeIf { it > 0 } ?: 2400.0
        rateDate = o.optLong("rateDate", -1L).takeIf { it >= 0 }?.let { LocalDate.ofEpochDay(it) }
        theme = o.optString("theme", "or")
        lang = o.optString("lang", lang)
        profileName = o.optJSONObject("profile")?.optString("name", "") ?: ""
        o.optJSONObject("account")?.let { a ->
            accLogin = a.optString("login"); accName = a.optString("name"); accSalt = a.optString("salt")
            accHash = a.optString("hash"); accRecSalt = a.optString("rsalt"); accRecHash = a.optString("rhash")
        }
        products.clear(); sales.clear(); restocks.clear(); bizMoves.clear()
        o.optJSONObject("biz")?.let { b ->
            bizName = b.optString("name", bizName)
            bizInitialCash = b.optDouble("cash", 0.0)
            b.optJSONArray("products")?.let { a ->
                for (i in 0 until a.length()) runCatching {
                    val x = a.getJSONObject(i)
                    products.add(Product(x.getLong("id"), x.getString("name"), x.optDouble("sell", 0.0), x.optDouble("buy", 0.0),
                        x.optInt("stock", 0), x.optInt("alert", 3)))
                }
            }
            b.optJSONArray("sales")?.let { a ->
                for (i in 0 until a.length()) runCatching {
                    val x = a.getJSONObject(i)
                    val its = x.getJSONArray("items")
                    val items = (0 until its.length()).map { j ->
                        val y = its.getJSONObject(j)
                        SaleItem(y.getLong("p"), y.getInt("q"), y.getDouble("pr"), y.optDouble("c", 0.0))
                    }
                    sales.add(Sale(x.getLong("id"), LocalDate.ofEpochDay(x.getLong("d")), items, x.optString("pay", CASH),
                        x.optString("client", ""), x.optString("n", "")))
                }
            }
            b.optJSONArray("restocks")?.let { a ->
                for (i in 0 until a.length()) runCatching {
                    val x = a.getJSONObject(i)
                    restocks.add(Restock(x.getLong("id"), LocalDate.ofEpochDay(x.getLong("d")), x.getLong("p"), x.getInt("q"),
                        x.optDouble("c", 0.0), x.optString("n", "")))
                }
            }
            b.optJSONArray("moves")?.let { a ->
                for (i in 0 until a.length()) runCatching {
                    val x = a.getJSONObject(i)
                    bizMoves.add(BizMove(x.getLong("id"), LocalDate.ofEpochDay(x.getLong("d")), x.getString("l"), x.getDouble("a"),
                        x.optString("n", ""), x.optBoolean("w", false), x.optLong("tx", 0L)))
                }
            }
        }
        if (products.isEmpty()) products.addAll(defaultProducts())
        rateAuto = o.optBoolean("rateAuto", false)
        tradingCapital = o.optDouble("tradingCapital", 0.0)
        trades.clear(); tradingRules.clear()
        o.optJSONArray("tradingRules")?.let { a -> for (i in 0 until a.length()) tradingRules.add(a.getString(i)) }
        if (tradingRules.isEmpty()) tradingRules.addAll(defaultRules)
        fun JSONObject.dbl(k: String): Double? = if (isNull(k) || !has(k)) null else optDouble(k)
        o.optJSONArray("trades")?.let { a ->
            for (i in 0 until a.length()) runCatching {
                val x = a.getJSONObject(i)
                trades.add(Trade(x.getLong("id"), LocalDate.ofEpochDay(x.getLong("d")), x.getString("pair"), x.optBoolean("buy", true),
                    x.optDouble("lot", 0.0), x.dbl("en"), x.dbl("sl"), x.dbl("tp"), x.dbl("ex"), x.dbl("pnl"),
                    x.optString("st", ""), x.optString("emo", ""), x.optString("n", ""), x.optBoolean("ok", false), x.optString("img", "")))
            }
        }
        lastBackup = o.optLong("lastBackup", -1L).takeIf { it >= 0 }?.let { LocalDate.ofEpochDay(it) }
        lastAccount = o.optString("lastAccount", CASH)
        o.optJSONArray("accounts")?.let { a ->
            for (i in 0 until a.length()) runCatching {
                val x = a.getJSONObject(i)
                accounts.add(Account(x.getString("id"), x.getString("name"), x.optString("type", "other"), x.optDouble("init", 0.0)))
            }
        }
        if (accounts.isEmpty()) accounts.addAll(defaultAccounts())
        o.optJSONArray("transfers")?.let { a ->
            for (i in 0 until a.length()) runCatching {
                val x = a.getJSONObject(i)
                transfers.add(Transfer(x.getLong("id"), x.getString("from"), x.getString("to"), x.getDouble("a"),
                    LocalDate.ofEpochDay(x.getLong("d")), x.optString("n", ""), x.optDouble("u", 0.0)))
            }
        }
        o.optJSONArray("people")?.let { a -> for (i in 0 until a.length()) people.add(a.getString(i)) }
        o.optJSONArray("transactions")?.let { a ->
            for (i in 0 until a.length()) runCatching {
                val x = a.getJSONObject(i)
                transactions.add(Transaction(x.getLong("id"), Kind.valueOf(x.getString("k")), x.getString("c"),
                    x.getDouble("a"), LocalDate.ofEpochDay(x.getLong("d")), x.optString("p", ME),
                    x.optString("n", ""), x.optLong("g", 0L), x.optDouble("u", 0.0), x.optString("acc", CASH)))
            }
        }
        o.optJSONArray("tasks")?.let { a ->
            for (i in 0 until a.length()) runCatching {
                val x = a.getJSONObject(i)
                tasks.add(Task(x.getLong("id"), LocalDate.ofEpochDay(x.getLong("d")), x.optString("h", ""),
                    x.getString("t"), x.optBoolean("ok", false)))
            }
        }
        o.optJSONArray("visits")?.let { a ->
            for (i in 0 until a.length()) runCatching {
                val x = a.getJSONObject(i)
                visits.add(Visit(x.getLong("id"), LocalDate.ofEpochDay(x.getLong("d")), x.optString("h", ""),
                    x.getString("f"), x.optString("n", "")))
            }
        }
        o.optJSONArray("goals")?.let { a ->
            for (i in 0 until a.length()) runCatching {
                val x = a.getJSONObject(i)
                val dl = x.optLong("dl", -1L)
                goals.add(Goal(x.getLong("id"), x.getString("name"), x.getDouble("target"),
                    if (dl < 0) null else LocalDate.ofEpochDay(dl)))
            }
        }
        o.optJSONArray("debts")?.let { a ->
            for (i in 0 until a.length()) runCatching {
                val x = a.getJSONObject(i)
                val due = x.optLong("due", -1L)
                debts.add(Debt(x.getLong("id"), x.getString("p"), x.getDouble("a"), x.optBoolean("me", true),
                    LocalDate.ofEpochDay(x.getLong("d")), if (due < 0) null else LocalDate.ofEpochDay(due),
                    x.optString("n", ""), x.optBoolean("ok", false), x.optDouble("u", 0.0)))
            }
        }
        o.optJSONArray("recurring")?.let { a ->
            for (i in 0 until a.length()) runCatching {
                val x = a.getJSONObject(i)
                recurring.add(Recurring(x.getLong("id"), Kind.valueOf(x.getString("k")), x.getString("c"),
                    x.getDouble("a"), x.optString("p", ME), x.optString("n", ""), x.getInt("day"),
                    YearMonth.parse(x.getString("last")), x.optString("acc", CASH)))
            }
        }
        o.optJSONObject("budgets")?.let { b -> b.keys().forEach { k -> budgets[k] = b.getDouble(k) } }
        o.optJSONObject("reminders")?.let { r ->
            remindDaily = r.optBoolean("daily", true)
            remindDailyTime = r.optString("dailyTime", "20:00")
            remindVisits = r.optBoolean("visits", true)
            remindTasks = r.optBoolean("tasks", true)
            remindBackup = r.optBoolean("backup", true)
        }
    }

    private fun load() {
        val data = prefs.getString("data", null)
        if (data != null) {
            runCatching { fromJson(JSONObject(data)) }
            if (accounts.isEmpty()) accounts.addAll(defaultAccounts())
            return
        }
        // Migration depuis la version 1 (une clé par liste)
        val o = JSONObject()
        o.put("currency", prefs.getString("currency", "FC"))
        listOf("transactions", "tasks", "visits", "people").forEach { k ->
            runCatching { o.put(k, JSONArray(prefs.getString(k, "[]"))) }
        }
        runCatching { fromJson(o) }
        if (accounts.isEmpty()) accounts.addAll(defaultAccounts())
    }

    // ---------- Export tableur ----------
    fun toCsv(): String {
        val sb = StringBuilder("﻿Date;Type;Catégorie;Montant (${currency});Montant ($);Compte;Pour qui;Note\n")
        transactions.sortedBy { it.date }.forEach {
            fun q(s: String) = "\"" + s.replace("\"", "\"\"") + "\""
            sb.append(it.date).append(';').append(it.kind.label).append(';').append(q(it.category)).append(';')
                .append(String.format(java.util.Locale.FRENCH, "%.2f", it.signed)).append(';')
                .append(String.format(java.util.Locale.FRENCH, "%.2f", it.kind.sign * (if (it.usd > 0) it.usd else it.amount / rate))).append(';')
                .append(q(account(it.account).name)).append(';')
                .append(q(it.person)).append(';').append(q(it.note)).append('\n')
        }
        return sb.toString()
    }
}
