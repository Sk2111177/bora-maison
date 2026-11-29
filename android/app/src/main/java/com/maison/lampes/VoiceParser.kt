package com.maison.lampes

import java.text.Normalizer

/** Commandes comprises. lamps = indices 0..3 (Salon, Balcon, Cuisine, Chambre). */
sealed class VoiceCommand {
    data class On(val lamps: List<Int>) : VoiceCommand()
    data class Off(val lamps: List<Int>) : VoiceCommand()
    data class SetLevel(val lamps: List<Int>, val level: Int) : VoiceCommand()
    data class Change(val lamps: List<Int>, val delta: Int) : VoiceCommand()
    data class Alarm(val on: Boolean) : VoiceCommand()
}

/**
 * Analyse des phrases en français, avec ou sans le nom de l'assistant « BORA » :
 *  "BORA allume toutes les lampes", "allume la lampe du salon", "éteins la cuisine",
 *  "baisse la luminosité du salon", "mets la chambre à 30 %", "salon au maximum",
 *  "BORA fais sonner l'alarme", "arrête l'alarme".
 */
object VoiceParser {

    /** Le nom de l'assistant et les façons dont Google peut l'écrire. */
    private val wakeRegex = Regex("\\b(bora|borah|borra|bohra|boras|borat|baura|bauras|bo ra|bora's)\\b")

    private val lampWords = listOf(
        listOf("salon", "sejour"),          // 0
        listOf("balcon", "terrasse"),       // 1
        listOf("cuisine"),                  // 2
        listOf("chambre"),                  // 3
    )

    private val numberWords = mapOf(
        "dix" to 10, "vingt" to 20, "trente" to 30, "quarante" to 40,
        "cinquante" to 50, "soixante" to 60, "soixante-dix" to 70, "soixante dix" to 70,
        "quatre-vingt" to 80, "quatre vingt" to 80, "quatre-vingts" to 80,
        "quatre-vingt-dix" to 90, "quatre vingt dix" to 90, "cent" to 100,
    )

    private fun normalize(s: String): String =
        Normalizer.normalize(s.lowercase(), Normalizer.Form.NFD)
            .replace(Regex("\\p{Mn}+"), "")   // enlève les accents
            .replace("’", "'")

    private fun has(text: String, vararg words: String) = words.any { text.contains(it) }

    /** La phrase contient-elle « BORA » ? */
    fun hasWakeWord(raw: String): Boolean = wakeRegex.containsMatchIn(normalize(raw))

    /** La phrase n'est-elle QUE « BORA » (sans ordre) ? */
    fun isOnlyWakeWord(raw: String): Boolean {
        val t = normalize(raw)
        return wakeRegex.containsMatchIn(t) &&
            t.replace(wakeRegex, "").replace(Regex("[^a-z]|\\b(ok|hey|he|eh|dis|salut)\\b"), "").isBlank()
    }

    fun parse(raw: String): VoiceCommand? {
        val t = " " + normalize(raw).replace(wakeRegex, " ") + " "

        // 0) Alarme
        if (has(t, "alarme", "sirene", "alerte")) {
            val stop = has(t, "arret", "stop", "coupe", "eteins", "eteint", "eteindre", "desactiv",
                "silence", "tais", "ne sonne plus", "annule", "fin de")
            return VoiceCommand.Alarm(on = !stop)
        }

        // 1) Quelles lampes ?
        val lamps = if (has(t, "tout", "toutes", "partout", "toute la maison", "les lampes", "les lumieres")) {
            listOf(0, 1, 2, 3)
        } else {
            lampWords.indices.filter { i -> lampWords[i].any { t.contains(it) } }
        }
        if (lamps.isEmpty()) return null

        // 2) Un niveau précis ?
        val level: Int? = Regex("(\\d{1,3})\\s*(%|pour ?cent|pourcent)?").find(t)
            ?.groupValues?.get(1)?.toIntOrNull()?.coerceIn(0, 100)
            ?: when {
                has(t, "moitie", "demi") -> 50
                has(t, "maximum", "au max", "a fond", "plein") -> 100
                has(t, "minimum", "au min") -> 10
                else -> numberWords.entries.sortedByDescending { it.key.length }
                    .firstOrNull { t.contains(it.key) }?.value
            }

        val lower = has(t, "baisse", "diminue", "reduis", "reduire", "tamise", "moins fort", "attenue", "plus faible", "baisser", "diminuer")
        val raise = has(t, "augmente", "monte", "plus fort", "plus de lumiere", "augmenter", "monter")
        val off = has(t, "eteins", "eteint", "eteindre", "coupe", "couper", "ferme", "fermer", " off ")
        val on = has(t, "allume", "allumer", "ouvre", "allumez", " on ")

        return when {
            level != null && !off -> VoiceCommand.SetLevel(lamps, level)
            lower -> VoiceCommand.Change(lamps, -25)
            raise -> VoiceCommand.Change(lamps, +25)
            off -> VoiceCommand.Off(lamps)
            on -> VoiceCommand.On(lamps)
            else -> null
        }
    }
}
