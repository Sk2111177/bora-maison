package com.maison.lampes

import android.os.Handler
import android.os.Looper
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * Communication Wi-Fi avec l'ESP32 (requêtes HTTP sur le réseau local).
 * Les commandes partent dans l'ordre, une par une, sur un thread de fond.
 * La réponse de l'ESP32 (lignes "L1:75") est renvoyée sur le thread UI.
 */
class EspLink(
    private val onOk: (String) -> Unit,
    private val onError: (String) -> Unit,
    private val onLine: (String) -> Unit,
) {
    var address: String = "192.168.1.50"
    private val ui = Handler(Looper.getMainLooper())
    private val worker = Executors.newSingleThreadExecutor()

    fun refresh() = request("/etat")

    fun setLevel(lamp: Int, level: Int) = request("/set?l=$lamp&v=$level")

    fun alarm(on: Boolean) = request("/alarme?on=${if (on) 1 else 0}")

    private fun request(path: String) {
        val base = address.trim().removePrefix("http://").trimEnd('/')
        worker.execute {
            try {
                val c = URL("http://$base$path").openConnection() as HttpURLConnection
                c.connectTimeout = 3000
                c.readTimeout = 3000
                val body = c.inputStream.bufferedReader().use { it.readText() }
                c.disconnect()
                ui.post {
                    onOk(base)
                    body.lines().map { it.trim() }.filter { it.isNotEmpty() }.forEach(onLine)
                }
            } catch (e: Exception) {
                ui.post { onError("ESP32 injoignable ($base)") }
            }
        }
    }

    fun close() = worker.shutdownNow()
}
