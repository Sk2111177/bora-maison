package com.maison.lampes

import java.text.Normalizer
import java.util.Calendar

/** Ce que l'utilisateur veut faire avec les lampes. */
enum class Action { ON, OFF, LOWER, RAISE, SET }

/** Commandes comprises. lamps = indices 0..3 (Salon, Balcon, Cuisine, Chambre). */
sealed class VoiceCommand {
    data class On(val lamps: List<Int>) : VoiceCommand()
    data class Off(val lamps: List<Int>) : VoiceCommand()
    data class SetLevel(val lamps: List<Int>, val level: Int) : VoiceCommand()
    data class Change(val lamps: List<Int>, val delta: Int) : VoiceCommand()
    /** Pièce citée sans verbe (« le salon ») : on inverse, ou on répète l'ordre précédent si « aussi ». */
    data class Toggle(val lamps: List<Int>, val followUp: Boolean) : VoiceCommand()
    data class Alarm(val on: Boolean) : VoiceCommand()
    /** « Qu'est-ce qui est allumé ? » */
    data class Status(val lamps: List<Int>) : VoiceCommand()
    /** Ordre sans pièce (« allume la lumière ») : BORA demande « Dans quelle pièce ? ». */
    data class Ask(val action: Action, val level: Int?) : VoiceCommand()
    /** Simple réponse (bonjour, merci, l'heure…), éventuellement suivie d'une action. */
    data class Chat(val reply: String, val then: VoiceCommand? = null) : VoiceCommand()
}

/**
 * Compréhension des phrases en français, avec ou sans « BORA ». Exemples compris :
 *  allume le salon · mets la lumière au salon · allume la lampe du salon · allume au salon
 *  éclaire la cuisine · il fait noir dans la chambre · lumière au balcon · le salon
 *  éteins tout · coupe la lumière de la cuisine · je ne veux plus de lumière au salon
 *  allume tout sauf la chambre · baisse un peu le salon · c'est trop fort dans la cuisine
 *  plus de lumière au salon · il fait trop sombre · mets la chambre à 30 % · salon au max
 *  allume la lumière (-> « Dans quelle pièce ? ») · et la cuisine aussi
 *  qu'est-ce qui est allumé ? · bonne nuit · je pars · merci · bonjour · quelle heure est-il ?
 *  fais sonner l'alarme · arrête l'alarme
 */
object VoiceParser {

    /** Le nom de l'assistant et les façons dont Google peut l'écrire. */
    private val wakeRegex = Regex("\\b(bora|borah|borra|bohra|boras|borat|baura|bauras|bo ra|bora's|borrah|bowra|dora|laura|lora|bora bora)\\b")

    private val lampWords = listOf(
        listOf("salon", "sejour", "living"),                                       // 0
        listOf("balcon", "terrasse", "veranda", "dehors", "exterieur", "jardin"),  // 1
        listOf("cuisine"),                                                         // 2
        listOf("chambre"),                                                         // 3
    )
    private val ALL = listOf(0, 1, 2, 3)

    private val numberWords = listOf(
        "quatre-vingt-dix" to 90, "quatre vingt dix" to 90, "quatre-vingts" to 80, "quatre-vingt" to 80,
        "quatre vingt" to 80, "soixante-dix" to 70, "soixante dix" to 70, "soixante" to 60,
        "cinquante" to 50, "quarante" to 40, "trente" to 30, "vingt" to 20, "dix" to 10, "cent" to 100,
    )

    private fun normalize(s: String): String =
        Normalizer.normalize(s.lowercase(), Normalizer.Form.NFD)
            .replace(Regex("\\p{Mn}+"), "")     // enlève les accents
            .replace(Regex("[’'`-]"), " ")       // « l'alarme » -> « l alarme »
            .replace(Regex("[^a-z0-9% ]"), " ")  // ponctuation
            .replace(Regex("\\s+"), " ")

    private fun has(t: String, vararg words: String) = words.any { t.contains(it) }

    /** Phrase préparée : minuscules, sans accents, sans « BORA », entourée d'espaces. */
    private fun prepare(raw: String) = " " + normalize(raw).replace(wakeRegex, " ").replace(Regex("\\s+"), " ").trim() + " "

    fun hasWakeWord(raw: String): Boolean = wakeRegex.containsMatchIn(normalize(raw))

    /** La phrase n'est-elle QUE « BORA » (sans ordre) ? */
    fun isOnlyWakeWord(raw: String): Boolean {
        val t = normalize(raw)
        return wakeRegex.containsMatchIn(t) &&
            prepare(raw).replace(Regex("\\b(ok|okay|hey|he|eh|dis|salut|allo|oui)\\b"), "").isBlank()
    }

    /** Les pièces citées dans une phrase (gère « tout » et « tout sauf … »). */
    fun lampsIn(raw: String): List<Int> = lampsInPrepared(prepare(raw))

    private fun lampsInPrepared(t: String): List<Int> {
        val find = { s: String -> lampWords.indices.filter { i -> lampWords[i].any { s.contains(it) } } }
        val all = has(t, " tout ", " toutes ", " tous ", "partout", "toute la maison", " les lampes",
            " les lumieres", "la maison", "chaque piece", "toutes les pieces")
        val idx = t.indexOf(" sauf ").let { if (it < 0) t.indexOf(" excepte ") else it }
        if (idx >= 0) {
            val excluded = find(t.substring(idx))
            val base = if (all || find(t.substring(0, idx)).isEmpty()) ALL else find(t.substring(0, idx))
            return base - excluded.toSet()
        }
        return if (all) ALL else find(t)
    }

    private fun levelIn(t: String): Int? =
        Regex(" (\\d{1,3}) ?(%|pour ?cent|pourcent)?").find(t)?.groupValues?.get(1)?.toIntOrNull()?.coerceIn(0, 100)
            ?: when {
                has(t, "moitie", " demi") -> 50
                has(t, "maximum", " max ", "a fond", "plein pot", "pleine puissance", "au plus fort") -> 100
                has(t, "minimum", " min ", "veilleuse", "au plus bas", "tout doucement") -> 10
                else -> numberWords.firstOrNull { t.contains(" " + it.first + " ") || t.contains(" " + it.first + " pour") }?.second
            }

    /** Construit la commande à partir d'une action et des pièces. */
    fun build(action: Action, lamps: List<Int>, level: Int?): VoiceCommand = when (action) {
        Action.ON -> VoiceCommand.On(lamps)
        Action.OFF -> VoiceCommand.Off(lamps)
        Action.LOWER -> if (level != null) VoiceCommand.SetLevel(lamps, level) else VoiceCommand.Change(lamps, -25)
        Action.RAISE -> if (level != null) VoiceCommand.SetLevel(lamps, level) else VoiceCommand.Change(lamps, +25)
        Action.SET -> VoiceCommand.SetLevel(lamps, level ?: 100)
    }

    fun parse(raw: String): VoiceCommand? {
        val t = prepare(raw)
        if (t.isBlank()) return null

        // ---- Alarme ----
        if (has(t, "alarme", "sirene", "alerte")) {
            val stop = has(t, "arret", "stop", "coupe", "eteins", "eteint", "eteindre", "desactiv",
                "silence", "tais", "ne sonne plus", "annule", "fin de", "assez", "calme")
            return VoiceCommand.Alarm(on = !stop)
        }

        val lamps = lampsInPrepared(t)

        // ---- Questions sur l'état ----
        if (has(t, "qu est ce qui est", "quelles lampes", "quelle lampe", " etat ", "est ce que", "est allume",
                "sont allume", "est eteint", "sont eteint", "c est allume", "reste allume", "y a t il")) {
            if (!has(t, " allume ", " allumes ", " allumez ", " eteins ") || has(t, "est ce que", "qu est ce", "quelle")) {
                return VoiceCommand.Status(lamps.ifEmpty { ALL })
            }
        }

        // ---- Ambiances ----
        if (has(t, "bonne nuit", "je vais dormir", "je vais me coucher", "au lit", "dodo"))
            return VoiceCommand.Chat("Bonne nuit ! J'éteins toutes les lampes.", VoiceCommand.Off(ALL))
        if (has(t, "je pars", "je sors", "je m en vais", "au revoir", "a plus tard", "je quitte la maison"))
            return VoiceCommand.Chat("À bientôt ! J'éteins toutes les lampes.", VoiceCommand.Off(ALL))
        if (has(t, "je suis rentre", "je suis la", "je rentre", "me revoila", "je suis de retour"))
            return VoiceCommand.Chat("Bon retour à la maison ! J'allume le salon.", VoiceCommand.On(listOf(0)))

        // ---- Que veut-on faire ? (l'ordre des tests compte) ----
        val level = levelIn(t)
        val negation = has(t, " ne veux plus", " veux plus", " n ai plus besoin", " plus besoin", " pas de lumiere",
            " ne plus ", " sans lumiere")
        val off = negation || has(t, "eteins", "eteint", "eteindre", "eteignez", " coupe", "couper", " ferme",
            "fermer", "desactive", " off ", "arrete la lumiere", "arrete la lampe", "stop la lumiere", "noir complet",
            "fais le noir", "fait le noir", "mets le noir")
        val lower = has(t, "baisse", "diminue", "reduis", "reduire", "tamise", "attenue", "moins fort",
            "moins de lumiere", "moins lumineux", "moins clair", "plus faible", "plus doux", "trop fort",
            "trop lumineux", "trop clair", "trop de lumiere", "ca eblouit", "eblouit", "un peu moins", "descend")
        val raise = has(t, "augmente", " monte", "remonte", "plus fort", "plus de lumiere", "plus lumineux",
            "plus clair", "trop sombre", "trop faible", "pas assez", "un peu plus", "davantage")
        val on = has(t, "allume", " mets ", " met ", " mettre", " mettez", "eclaire", "lumiere", "lampe",
            "il fait noir", "il fait sombre", "on n y voit rien", "on voit rien", " ouvre", " active", " donne",
            " on ", "besoin de lumiere", "fais de la lumiere", "fait de la lumiere")

        val action: Action? = when {
            off -> Action.OFF
            level != null -> Action.SET
            lower -> Action.LOWER
            raise -> Action.RAISE
            on -> Action.ON
            else -> null
        }

        if (action != null && lamps.isNotEmpty()) return build(action, lamps, level)
        if (action != null) {
            // « il fait trop sombre / c'est trop fort » sans pièce : on demande aussi la pièce
            return VoiceCommand.Ask(action, level)
        }
        if (lamps.isNotEmpty()) {
            val followUp = has(t, " aussi ", " egalement ", " pareil ", " meme chose") || t.startsWith(" et ")
            return VoiceCommand.Toggle(lamps, followUp)
        }

        // ---- Petite conversation ----
        return when {
            has(t, "merci") -> VoiceCommand.Chat("Avec plaisir !")
            has(t, "quelle heure", "l heure") -> {
                val c = Calendar.getInstance()
                val m = c.get(Calendar.MINUTE)
                VoiceCommand.Chat("Il est ${c.get(Calendar.HOUR_OF_DAY)} heures" + if (m > 0) " $m." else ".")
            }
            has(t, "comment ca va", " ca va ", "tu vas bien", "comment vas tu", "comment allez vous") ->
                VoiceCommand.Chat("Très bien, merci ! Que puis-je faire pour vous ?")
            has(t, "qui es tu", "comment tu t appelles", "ton nom", "tu es qui", "presente toi") ->
                VoiceCommand.Chat("Je m'appelle BORA. Je m'occupe des lampes et de l'alarme de la maison.")
            has(t, "que sais tu faire", "qu est ce que tu sais faire", "aide", "tu peux faire quoi", "que peux tu faire") ->
                VoiceCommand.Chat("Je peux allumer, éteindre ou baisser la lumière du salon, du balcon, " +
                    "de la cuisine et de la chambre, faire sonner l'alarme, et vous dire ce qui est allumé.")
            has(t, "bonjour", "salut", "bonsoir", "coucou", "hello") ->
                VoiceCommand.Chat("Bonjour ! Que puis-je faire pour vous ?")
            has(t, "tu es la", "tu m entends", "tu m ecoutes") -> VoiceCommand.Chat("Oui, je vous écoute.")
            else -> null
        }
    }
}
