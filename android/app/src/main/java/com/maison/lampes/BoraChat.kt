package com.maison.lampes

import java.util.Calendar
import kotlin.random.Random

/**
 * La « personnalité » de BORA : conversation hors ligne, refus des demandes dangereuses,
 * réponses aux questions hors sujet. Tout fonctionne sans Internet et sans l'ESP32.
 *
 * [guard] est appelé AVANT la compréhension des ordres (pour que « mets le feu à la cuisine »
 * n'allume pas la cuisine !) ; [talk] est appelé APRÈS, quand la phrase n'est pas un ordre.
 * Le texte reçu est déjà préparé : minuscules, sans accents, entouré d'espaces.
 */
object BoraChat {
    private val ALL = listOf(0, 1, 2, 3)
    private var last = ""

    /** Choisit une réponse au hasard, sans répéter la précédente (pour plus de naturel). */
    private fun pick(vararg r: String): String {
        val choices = r.filter { it != last }.ifEmpty { r.toList() }
        return choices[Random.nextInt(choices.size)].also { last = it }
    }

    private fun has(t: String, vararg w: String) = w.any { t.contains(it) }
    private fun chat(reply: String, then: VoiceCommand? = null) = VoiceCommand.Chat(reply, then)

    // ------------------------------------------------------------------ AVANT les ordres
    fun guard(t: String): VoiceCommand? {
        // 1. Demandes dangereuses ou malveillantes : BORA refuse, avec calme et humour
        if (has(t, "mets le feu", "met le feu", "mettre le feu", "metez le feu", "brule la", "brule le",
                "brule ma", "brule tout", "bruler", "brulez", "incendier", "incendie la", "fais exploser",
                "fait exploser", "faire exploser", "explose", "bombe", "detruis", "detruire", "detruit la",
                "casse la maison", "fais sauter", "fait sauter", "electrocute", "electrocuter", "tuer",
                " tue ", "tue moi", "empoisonne", "court circuit", "surcharge", "grille les", "griller",
                "fais tout peter", "fait tout peter")) {
            return chat(pick(
                "Ah non ! Mon travail, c'est de protéger la maison, pas de la détruire. Je peux plutôt allumer une lampe ?",
                "Certainement pas. Je suis là pour veiller sur vous et sur la maison. Demandez-moi plutôt de la lumière !",
                "Je refuse, et vous savez que vous avez tort de demander ça ! La sécurité d'abord.",
                "Désolé, je ne fais rien de dangereux. Par contre, je peux faire sonner l'alarme si quelque chose ne va pas.",
            ))
        }

        // 2. Vraie alerte : feu, fumée, voleur -> on fait sonner l'alarme
        if (has(t, "au feu", "il y a le feu", "y a le feu", "ya le feu", "ca brule", "ca sent le brule",
                "de la fumee", "il y a un incendie", "incendie ", "au secours", "a l aide", "il y a un voleur",
                "un voleur", "des voleurs", "quelqu un est entre", "on m attaque")) {
            return chat(
                "Je fais sonner l'alarme ! S'il y a un vrai danger, sortez de la maison et appelez les secours.",
                VoiceCommand.Alarm(true),
            )
        }

        // 3. Appareils que BORA ne commande pas encore (sinon « ouvre la porte » allumerait une lampe)
        val noLight = !has(t, "lumiere", "lampe", "ampoule", "eclairage")
        if (noLight && has(t, " porte", "portail", "fenetre", "rideau", "volet", "television", " tele ",
                " tv ", "ventilateur", "climatiseur", " clim", "frigo", "refrigerateur", "radio", "cafe",
                "four ", "machine a laver", "pompe", "chauffe eau", "camera")) {
            return chat(pick(
                "Je ne commande pas encore cet appareil. Pour l'instant, je m'occupe des lampes et de l'alarme.",
                "Ça, je ne sais pas encore le faire. Mais je peux gérer la lumière de toutes les pièces !",
            ))
        }

        // 4. Insultes : BORA reste poli
        if (has(t, "idiot", "imbecile", "stupide", " bete", " nul ", " nulle ", " con ", "connard",
                "abruti", "debile", "ferme ta gueule", "ta gueule", "je te deteste")) {
            return chat(pick(
                "Je fais de mon mieux ! Dites-moi plutôt : « allume le salon ».",
                "Ce n'est pas très gentil… Mais je reste à votre service.",
                "On se calme ! Je peux peut-être tamiser la lumière pour vous détendre ?",
            ))
        }
        if (!has(t, "alarme", "sirene") && has(t, "tais toi", "taisez vous", "silence", " chut", "arrete de parler"))
            return chat("D'accord.")
        return null
    }

    // ------------------------------------------------------------------ APRÈS les ordres
    fun talk(t: String): VoiceCommand? = when {
        has(t, "merci") -> chat(pick("Avec plaisir !", "Je vous en prie.", "C'est normal, je suis là pour ça !"))

        has(t, "quelle heure", "l heure") -> {
            val c = Calendar.getInstance()
            val m = c.get(Calendar.MINUTE)
            chat("Il est ${c.get(Calendar.HOUR_OF_DAY)} heures" + if (m > 0) " $m." else ".")
        }
        has(t, "quel jour", "quelle date", "on est quel", "la date", "on est le combien") -> {
            val c = Calendar.getInstance()
            val jours = arrayOf("dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi")
            val mois = arrayOf("janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août",
                "septembre", "octobre", "novembre", "décembre")
            chat("Nous sommes le ${jours[c.get(Calendar.DAY_OF_WEEK) - 1]} ${c.get(Calendar.DAY_OF_MONTH)} " +
                "${mois[c.get(Calendar.MONTH)]} ${c.get(Calendar.YEAR)}.")
        }

        has(t, "comment ca va", " ca va ", "tu vas bien", "comment vas tu", "comment allez vous", "la forme") ->
            chat(pick("Très bien, merci ! Et vous ?", "Toujours en forme pour veiller sur la maison !",
                "Ça va bien. Que puis-je faire pour vous ?"))

        has(t, "qui es tu", "comment tu t appelles", "ton nom", "tu es qui", "presente toi", "tu t appelles comment") ->
            chat("Je suis BORA, une application créée au sein du Complexe Scolaire ELIMU BORA pour interagir " +
                "directement avec une installation électrique. Je m'occupe des lampes et de l'alarme, même sans Internet.")
        has(t, "qui t a cree", "qui t a fait", "qui t a fabrique", "qui t a programme", "qui t a developpe",
                "ton createur", "ton papa", "d ou viens tu", "tu viens d ou", "elimu") ->
            chat("J'ai été créée au sein du Complexe Scolaire ELIMU BORA, à Goma, pour interagir directement " +
                "avec une installation électrique.")
        has(t, "tu es un robot", "tu es humain", "tu es une personne", "tu es vivant", "tu es reel") ->
            chat("Je suis une assistante électronique. Pas de cœur, mais beaucoup de lumière !")
        has(t, "quel age", "ton age") -> chat("Je suis toute jeune ! Mais j'apprends vite.")

        has(t, "que sais tu faire", "qu est ce que tu sais faire", " aide", "tu peux faire quoi", "que peux tu faire",
                "comment ca marche", "tu sers a quoi") ->
            chat("Je peux allumer, éteindre ou régler la lumière du salon, du balcon, de la cuisine et de la chambre, " +
                "faire sonner l'alarme, et vous dire ce qui est allumé. Essayez : « baisse la chambre à 30 pour cent ».")

        has(t, "blague", "fais moi rire", "raconte moi", "une histoire", "drole") -> chat(pick(
            "Pourquoi les lampes ne se disputent jamais ? Parce qu'elles sont toujours sur la même longueur d'onde !",
            "Que dit une ampoule à une autre ampoule ? On se voit ce soir, je t'éclairerai !",
            "Pourquoi l'ampoule a-t-elle de bonnes notes ? Parce qu'elle est très brillante !",
            "Mon plat préféré ? Les watts au four !",
        ))

        has(t, "j ai peur", "je suis effraye", "ca me fait peur") ->
            chat("N'ayez pas peur, je suis là. J'allume toutes les lampes.", VoiceCommand.On(ALL))
        has(t, "je suis triste", "ca ne va pas", "je suis malade", "j ai mal") ->
            chat(pick("Je suis désolée. Prenez soin de vous. Voulez-vous une lumière plus douce ?",
                "Courage ! Je reste à côté de vous. Dites-moi si vous voulez que je tamise la lumière."))
        has(t, "je suis fatigue", "je suis epuise") ->
            chat("Reposez-vous bien. Je baisse un peu la lumière du salon.", VoiceCommand.Change(listOf(0), -30))
        has(t, "je m ennuie") -> chat(pick("Voulez-vous une blague ? Dites : « raconte une blague ».",
            "Et si on changeait l'ambiance ? Dites : « mets le salon à 40 pour cent »."))

        has(t, "tu es gentil", "tu es gentille", "tu es intelligent", "tu es intelligente", "bravo", "super",
                "genial", "je t aime", "t es la meilleure", "tu es la meilleure", "bien joue") ->
            chat(pick("Merci, ça me fait plaisir !", "Oh, vous allez me faire rougir… comme une ampoule !",
                "Merci ! Je fais de mon mieux pour cette maison."))

        has(t, "meteo", "il va pleuvoir", "temperature", "il fait chaud", "il fait froid", "la pluie") ->
            chat("Je n'ai pas Internet pour la météo. Mais je peux éclairer la maison, quel que soit le temps !")
        has(t, "musique", "chante", "chanson", "joue moi") ->
            chat(pick("Je chante faux, je préfère m'occuper de la lumière !",
                "Pas de musique pour moi, mais je peux créer une ambiance : « mets le salon à 30 pour cent »."))
        has(t, "appelle", "telephone a", "envoie un message", "sms", "whatsapp") ->
            chat("Je ne peux pas encore appeler ni envoyer de messages. Je m'occupe de la maison.")
        has(t, "a manger", "faim", "cuisiner", "prepare le repas", "fais la cuisine") ->
            chat("Je ne sais pas cuisiner… mais je peux allumer la cuisine pour vous !", VoiceCommand.On(listOf(2)))
        has(t, "argent", "dollar", "francs", "prete moi") ->
            chat("Je n'ai pas de porte-monnaie, seulement des lampes !")

        has(t, "bonjour", "salut", "bonsoir", "coucou", "hello", "jambo", "mbote") ->
            chat(pick("Bonjour ! Que puis-je faire pour vous ?", "Bonjour ! Je vous écoute.",
                "Salut ! Une lampe à allumer ?"))
        has(t, "tu es la", "tu m entends", "tu m ecoutes", "tu dors") -> chat("Oui, je vous écoute.")
        has(t, " oui ", " d accord ", " ok ") -> chat(pick("Très bien.", "Parfait."))
        has(t, " non ") -> chat("D'accord, comme vous voulez.")
        else -> null
    }

    /** Quand BORA ne comprend pas : des réponses variées qui rappellent ce qu'elle sait faire. */
    fun notUnderstood(asking: Boolean): String =
        if (asking) "Je n'ai pas compris la pièce. Dites par exemple : le salon, ou tout."
        else pick(
            "Désolée, je n'ai pas compris. Dites par exemple : allume le salon.",
            "Je ne suis pas sûre d'avoir compris. Je m'occupe des lumières et de l'alarme.",
            "Pouvez-vous répéter autrement ? Par exemple : éteins la cuisine.",
            "Ça, je ne sais pas encore le faire. Demandez-moi « que sais-tu faire » pour découvrir mes talents.",
        )
}
