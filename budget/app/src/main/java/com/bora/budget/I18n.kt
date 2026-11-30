package com.bora.budget

import java.util.Locale

/**
 * Traductions. Le texte français sert de clé : T("Enregistrer") renvoie "Save" en anglais.
 * Les valeurs variables s'écrivent {0}, {1}… : TF("Reste {0}", montant).
 */
object L {
    val isEn: Boolean get() = Store.lang == "en"
    val locale: Locale get() = if (isEn) Locale.ENGLISH else Locale.FRENCH
    fun t(fr: String): String = if (isEn) EN[fr] ?: fr else fr
}

fun T(fr: String): String = L.t(fr)

fun TF(fr: String, vararg args: Any?): String {
    var s = L.t(fr)
    args.forEachIndexed { i, a -> s = s.replace("{$i}", a.toString()) }
    return s
}
