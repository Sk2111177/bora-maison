package com.maison.lampes

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.media.AudioManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.text.InputType
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.SeekBar
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import com.google.android.material.card.MaterialCardView
import com.google.android.material.materialswitch.MaterialSwitch
import java.util.Locale

class MainActivity : AppCompatActivity() {

    private val names = arrayOf("Salon", "Balcon", "Cuisine", "Chambre")
    private val withArticle = arrayOf("le salon", "le balcon", "la cuisine", "la chambre")
    private val levels = IntArray(4)                 // 0..100 (0 = éteint)
    private val lastOnLevel = IntArray(4) { 100 }    // niveau rétabli par "allumer"
    private var alarmOn = false

    private lateinit var txtStatus: TextView
    private lateinit var txtHeard: TextView
    private lateinit var btnConnect: Button
    private lateinit var btnAlarm: Button
    private lateinit var switchHandsFree: MaterialSwitch
    private lateinit var switchOffline: MaterialSwitch
    private lateinit var plan: PlanView
    private val rows = mutableListOf<Row>()
    private val ui = Handler(Looper.getMainLooper())

    private class Row(val indicator: View, val seek: SeekBar, val percent: TextView, val on: Button, val off: Button)

    private val esp by lazy { EspLink(
        applicationContext,
        onOk = { addr -> txtStatus.text = "Connecté : $addr" },
        onError = { msg -> txtStatus.text = msg },
        onLine = ::onEspLine,
        onAddressFound = { addr ->
            getSharedPreferences("config", MODE_PRIVATE).edit().putString("adresse", addr).apply()
        },
    ) }

    // ---------- Apparence : couleurs et photo de fond ----------
    private class Palette(val name: String, val bg: Int, val card: Int)
    private val palettes = listOf(
        Palette("Bleu nuit", 0xFF0D1B2A.toInt(), 0xFF1B263B.toInt()),
        Palette("Bleu océan", 0xFF0A2540.toInt(), 0xFF13375E.toInt()),
        Palette("Noir", 0xFF000000.toInt(), 0xFF1C1C1E.toInt()),
        Palette("Violet", 0xFF1A1033.toInt(), 0xFF2A1B4D.toInt()),
        Palette("Vert forêt", 0xFF0B1F17.toInt(), 0xFF163828.toInt()),
        Palette("Bordeaux", 0xFF2A0E14.toInt(), 0xFF451A24.toInt()),
    )
    private val cards = mutableListOf<MaterialCardView>()

    private val pickPhoto = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri == null) return@registerForActivityResult
        try {
            contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
        } catch (_: SecurityException) {}
        getSharedPreferences("config", MODE_PRIVATE).edit().putString("fond", uri.toString()).apply()
        applyAppearance()
    }

    // ---------- Voix de BORA (synthèse vocale) ----------
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var speaking = false

    // ---------- Mode mains libres ----------
    private var recognizer: SpeechRecognizer? = null
    private var handsFree = false
    private var listening = false

    // Coupe les bips du micro Google pendant l'écoute continue (mains libres)
    private val audio by lazy { getSystemService(AudioManager::class.java) }
    private var beepsMuted = false
    private val beepStreams = intArrayOf(AudioManager.STREAM_MUSIC, AudioManager.STREAM_NOTIFICATION, AudioManager.STREAM_SYSTEM)
    private fun muteBeeps(mute: Boolean) {
        if (mute == beepsMuted) return
        beepsMuted = mute
        for (st in beepStreams) try {
            audio?.adjustStreamVolume(st, if (mute) AudioManager.ADJUST_MUTE else AudioManager.ADJUST_UNMUTE, 0)
        } catch (_: Exception) {}
    }
    private var resumed = false

    // ---------- Voix sans Internet ----------
    /** Réglage « Voix sans Internet » (activé par défaut : réseau instable). */
    private var offlinePref = true
    /** Après une panne réseau de Google, on reste en hors-ligne pendant 10 minutes. */
    private var networkFailUntil = 0L
    /** La reconnaissance « sur l'appareil » (Android 12+) a échoué : on ne la réessaie plus. */
    private var onDeviceFailed = false
    private var recognizerOnDevice = false
    /** Erreurs de langue / de moteur d'affilée (remis à zéro dès qu'une phrase est reconnue). */
    private var langErrors = 0
    private var deviceErrors = 0
    private var languageHintShown = false

    private fun offlineVoice() = offlinePref || noInternet() || now() < networkFailUntil

    private fun isNetworkError(e: Int) = e == SpeechRecognizer.ERROR_NETWORK ||
        e == SpeechRecognizer.ERROR_NETWORK_TIMEOUT || e == SpeechRecognizer.ERROR_SERVER

    private fun isLanguageError(e: Int) = Build.VERSION.SDK_INT >= 31 &&
        (e == SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED || e == SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE)

    private fun recognizeIntent(popup: Boolean) = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
        putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        putExtra(RecognizerIntent.EXTRA_LANGUAGE, "fr-FR")
        putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 5)
        if (offlineVoice()) putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
        if (popup) putExtra(RecognizerIntent.EXTRA_PROMPT, "BORA vous écoute…")
        else putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, packageName)
    }

    private fun showLanguageHint() {
        txtHeard.text = "Voix hors ligne : le français n'est pas téléchargé sur ce téléphone.\n" +
            "Application Google > Paramètres > Voix > Reconnaissance vocale hors connexion > Français"
        if (!languageHintShown) {
            languageHintShown = true
            toast("Téléchargez le français hors connexion (voir le message à l'écran)")
        }
    }

    /** Après « BORA » tout seul, la phrase suivante est acceptée sans le nom, pendant 8 s. */
    private var awaitingUntil = 0L

    // ---------- Permissions ----------
    private var afterMicPermission: (() -> Unit)? = null
    private val micPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        if (ok) afterMicPermission?.invoke() else {
            toast("Permission micro refusée")
            switchHandsFree.isChecked = false
        }
    }

    // ---------- Bouton micro : fenêtre de reconnaissance Google ----------
    private val speech = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { res ->
        // Réseau instable : Google a échoué en ligne -> on relance aussitôt en hors-ligne
        if ((res.resultCode == RecognizerIntent.RESULT_NETWORK_ERROR ||
                res.resultCode == RecognizerIntent.RESULT_SERVER_ERROR) && !offlineVoice()) {
            networkFailUntil = now() + 10 * 60_000L
            toast("Réseau instable : BORA passe en écoute hors ligne")
            startVoicePopup()
            return@registerForActivityResult
        }
        val results = res.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS) ?: return@registerForActivityResult
        handleResults(results, requireWakeWord = false)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)
        txtStatus = findViewById(R.id.txtStatus)
        txtHeard = findViewById(R.id.txtHeard)
        btnConnect = findViewById(R.id.btnConnect)
        btnAlarm = findViewById(R.id.btnAlarm)
        switchHandsFree = findViewById(R.id.switchHandsFree)
        switchOffline = findViewById(R.id.switchOffline)

        // Android 15 : l'appli s'affiche sous la barre d'état -> on décale le contenu
        val content = findViewById<View>(R.id.content)
        val pad = (16 * resources.displayMetrics.density).toInt()
        ViewCompat.setOnApplyWindowInsetsListener(content) { v, insets ->
            val b = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            v.setPadding(pad + b.left, pad + b.top, pad + b.right, pad + b.bottom)
            insets
        }

        val container = findViewById<LinearLayout>(R.id.lampContainer)

        // Plan de la maison : les pièces s'éclairent, toucher une pièce = allumer / éteindre
        val dp = resources.displayMetrics.density
        plan = PlanView(this).apply {
            onRoomTap = { i -> toggleLamp(i) }
            contentDescription = "Plan de la maison"
        }
        val planCard = MaterialCardView(this).apply {
            radius = 18 * dp
            cardElevation = 6 * dp
            strokeWidth = 0
            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT).apply { bottomMargin = (4 * dp).toInt() }
            addView(plan)
        }
        container.addView(planCard)
        container.addView(TextView(this).apply {
            text = "Touchez une pièce pour l'allumer ou l'éteindre"
            textSize = 12f
            alpha = 0.7f
            gravity = android.view.Gravity.CENTER
            setPadding(0, 0, 0, (8 * dp).toInt())
        })
        names.forEachIndexed { i, name ->
            val v = layoutInflater.inflate(R.layout.item_lamp, container, false)
            v.findViewById<TextView>(R.id.txtName).text = name
            val row = Row(v.findViewById(R.id.indicator), v.findViewById(R.id.seekBrightness), v.findViewById(R.id.txtPercent),
                v.findViewById(R.id.btnOn), v.findViewById(R.id.btnOff))
            v.findViewById<Button>(R.id.btnOn).setOnClickListener { setLevel(i, lastOnLevel[i]) }
            v.findViewById<Button>(R.id.btnOff).setOnClickListener { setLevel(i, 0) }
            row.seek.setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(s: SeekBar, p: Int, fromUser: Boolean) {
                    if (fromUser) row.percent.text = "$p %"
                }
                override fun onStartTrackingTouch(s: SeekBar) {}
                override fun onStopTrackingTouch(s: SeekBar) = setLevel(i, s.progress)
            })
            rows += row
            cards += v as MaterialCardView
            container.addView(v)
            refresh(i)
        }

        val prefs = getSharedPreferences("config", MODE_PRIVATE)
        esp.address = prefs.getString("adresse", EspLink.AP_ADDRESS)!!
        esp.demo = prefs.getBoolean("demo", false)
        btnConnect.setOnClickListener { askAddress() }
        findViewById<View>(R.id.btnTheme).setOnClickListener { chooseAppearance() }
        applyAppearance()
        findViewById<Button>(R.id.btnAllOn).setOnClickListener { execute(VoiceCommand.On(listOf(0, 1, 2, 3))) }
        findViewById<Button>(R.id.btnAllOff).setOnClickListener { execute(VoiceCommand.Off(listOf(0, 1, 2, 3))) }
        btnAlarm.setOnClickListener { execute(VoiceCommand.Alarm(!alarmOn)) }
        findViewById<View>(R.id.btnMic).setOnClickListener { withMic { startVoicePopup() } }

        switchHandsFree.setOnCheckedChangeListener { _, checked ->
            if (checked) withMic { setHandsFree(true) } else setHandsFree(false)
        }

        offlinePref = getSharedPreferences("config", MODE_PRIVATE).getBoolean("horsligne", true)
        switchOffline.isChecked = offlinePref
        switchOffline.setOnCheckedChangeListener { _, checked ->
            offlinePref = checked
            getSharedPreferences("config", MODE_PRIVATE).edit().putBoolean("horsligne", checked).apply()
            toast(if (checked) "Voix sans Internet : la reconnaissance se fait sur le téléphone"
                  else "Voix avec Internet si disponible (plus précise, mais dépend du réseau)")
            if (handsFree) { stopListening(); restartSoon() }   // applique le changement tout de suite
        }

        tts = TextToSpeech(this) { status ->
            if (status == TextToSpeech.SUCCESS) {
                tts?.language = Locale.FRANCE
                tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                    override fun onStart(id: String?) {}
                    override fun onDone(id: String?) { ui.post { speaking = false; maybeRelaunchPopup(); listenIfNeeded() } }
                    @Deprecated("Deprecated in Java")
                    override fun onError(id: String?) { ui.post { speaking = false; listenIfNeeded() } }
                })
                ttsReady = true
            }
        }
    }

    private fun withMic(action: () -> Unit) {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) action()
        else { afterMicPermission = action; micPermission.launch(Manifest.permission.RECORD_AUDIO) }
    }

    private fun chooseAppearance() {
        val prefs = getSharedPreferences("config", MODE_PRIVATE)
        val items = palettes.map { "● " + it.name } + listOf("🖼️ Choisir une photo de fond…", "✖ Retirer la photo de fond")
        AlertDialog.Builder(this)
            .setTitle("Apparence")
            .setItems(items.toTypedArray()) { _, which ->
                when {
                    which < palettes.size -> prefs.edit().putInt("couleur", which).apply()
                    which == palettes.size -> { pickPhoto.launch(arrayOf("image/*")); return@setItems }
                    else -> prefs.edit().remove("fond").apply()
                }
                applyAppearance()
            }
            .show()
    }

    private fun applyAppearance() {
        val prefs = getSharedPreferences("config", MODE_PRIVATE)
        val p = palettes.getOrElse(prefs.getInt("couleur", 0)) { palettes[0] }
        val photo = prefs.getString("fond", null)?.let { loadBackground(Uri.parse(it)) }
        if (prefs.contains("fond") && photo == null) {
            prefs.edit().remove("fond").apply()
            toast("Photo de fond introuvable")
        }
        findViewById<View>(R.id.root).setBackgroundColor(p.bg)
        val img = findViewById<ImageView>(R.id.bgImage)
        img.setImageBitmap(photo)
        img.visibility = if (photo != null) View.VISIBLE else View.GONE
        findViewById<View>(R.id.bgOverlay).visibility = img.visibility
        // Cartes légèrement transparentes sur une photo
        val cardColor = if (photo != null) (p.card and 0x00FFFFFF) or (0xD9 shl 24) else p.card
        cards.forEach { it.setCardBackgroundColor(cardColor) }
        @Suppress("DEPRECATION")
        window.statusBarColor = p.bg
        @Suppress("DEPRECATION")
        window.navigationBarColor = p.bg
    }

    /** Charge la photo réduite à la taille de l'écran (évite de saturer la mémoire). */
    private fun loadBackground(uri: Uri): Bitmap? = try {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
        val target = maxOf(resources.displayMetrics.widthPixels, resources.displayMetrics.heightPixels)
        var sample = 1
        while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= target) sample *= 2
        val opts = BitmapFactory.Options().apply { inSampleSize = sample }
        contentResolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, opts) }
    } catch (e: Exception) {
        null
    }

    /** Pas d'Internet ? On demande à Google la reconnaissance vocale hors ligne. */
    private fun noInternet(): Boolean {
        val cm = getSystemService(ConnectivityManager::class.java) ?: return true
        val caps = cm.getNetworkCapabilities(cm.activeNetwork) ?: return true
        return !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
    }

    // ---------- Adresse de l'ESP32 ----------
    private fun askAddress() {
        val input = EditText(this).apply {
            setText(esp.address)
            hint = "192.168.4.1"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
        }
        AlertDialog.Builder(this)
            .setTitle("Adresse de l'ESP32")
            .setMessage("Sans box : connectez le téléphone au Wi-Fi « BORA-Maison », adresse 192.168.4.1.\n" +
                "Avec une box : l'adresse s'affiche dans le Moniteur série de l'ESP32.")
            .setView(input)
            .setPositiveButton("OK") { _, _ ->
                esp.address = input.text.toString().trim()
                esp.demo = false
                getSharedPreferences("config", MODE_PRIVATE).edit()
                    .putString("adresse", esp.address).putBoolean("demo", false).apply()
                txtStatus.text = "Connexion…"
                esp.refresh()
            }
            .setNeutralButton("Mode démo") { _, _ ->
                esp.demo = true
                getSharedPreferences("config", MODE_PRIVATE).edit().putBoolean("demo", true).apply()
                toast("Mode démo : l'appli simule l'ESP32. Pour le vrai : Adresse > OK")
                esp.refresh()
            }
            .setNegativeButton("Annuler", null)
            .show()
    }

    override fun onResume() {
        super.onResume()
        resumed = true
        esp.refresh()   // synchronise l'affichage avec l'état réel
        listenIfNeeded()
    }

    override fun onPause() {
        resumed = false
        stopListening()
        muteBeeps(false)
        super.onPause()
    }

    // ---------- Bouton micro ----------
    private fun startVoicePopup() {
        val intent = recognizeIntent(popup = true)
        try {
            speech.launch(intent)
        } catch (e: ActivityNotFoundException) {
            toast("Installez/activez l'application Google pour la reconnaissance vocale")
        }
    }

    // ---------- Mode mains libres : écoute continue, réagit à « BORA » ----------
    private fun setHandsFree(on: Boolean) {
        handsFree = on
        if (on) {
            if (!SpeechRecognizer.isRecognitionAvailable(this)) {
                toast("Reconnaissance vocale indisponible (installez l'application Google)")
                switchHandsFree.isChecked = false
                handsFree = false
                return
            }
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            txtHeard.text = "Mains libres : dites « BORA, allume le salon »"
            listenIfNeeded()
        } else {
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            stopListening()
            muteBeeps(false)
            recognizer?.destroy(); recognizer = null
            txtHeard.text = "Mains libres désactivé"
        }
    }

    private fun listenIfNeeded() {
        if (!handsFree || !resumed || speaking || listening) return
        // Hors ligne sur Android 12+ : reconnaissance « sur l'appareil » (n'utilise jamais Internet)
        val wantOnDevice = offlineVoice() && !onDeviceFailed && Build.VERSION.SDK_INT >= 31 &&
            SpeechRecognizer.isOnDeviceRecognitionAvailable(this)
        if (recognizer != null && recognizerOnDevice != wantOnDevice) {
            recognizer?.destroy(); recognizer = null
        }
        val r = recognizer ?: (if (wantOnDevice && Build.VERSION.SDK_INT >= 31)
                SpeechRecognizer.createOnDeviceSpeechRecognizer(this)
            else SpeechRecognizer.createSpeechRecognizer(this)).also {
            it.setRecognitionListener(listener)
            recognizer = it
            recognizerOnDevice = wantOnDevice
        }
        val intent = recognizeIntent(popup = false)
        listening = true
        muteBeeps(true)
        r.startListening(intent)
    }

    private fun stopListening() {
        listening = false
        recognizer?.cancel()
    }

    private fun restartSoon(delayMs: Long = 300) {
        listening = false
        ui.postDelayed({ listenIfNeeded() }, delayMs)
    }

    private val listener = object : RecognitionListener {
        override fun onResults(results: Bundle?) {
            listening = false
            langErrors = 0; deviceErrors = 0   // la reconnaissance marche : tout va bien
            val list = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION).orEmpty()
            if (list.isNotEmpty()) handleResults(list, requireWakeWord = true)
            restartSoon()
        }
        override fun onError(error: Int) {
            listening = false
            // Erreur reçue juste après la fermeture / mise en pause de l'appli : ce n'est pas une
            // vraie panne (le micro a été coupé exprès), on l'ignore.
            if (!handsFree || !resumed) return
            var delay = 300L   // silence / rien compris : on relance simplement l'écoute
            val disconnected = error == SpeechRecognizer.ERROR_CLIENT ||
                (Build.VERSION.SDK_INT >= 31 && error == SpeechRecognizer.ERROR_SERVER_DISCONNECTED)
            when {
                // Moteur de reconnaissance « décroché » (souvent au retour dans l'appli) :
                // on le recrée proprement, sans rien afficher.
                disconnected -> {
                    recognizer?.destroy(); recognizer = null
                    if (recognizerOnDevice && ++deviceErrors >= 3) onDeviceFailed = true
                    delay = 600L
                }
                // Google en ligne a échoué (réseau instable) -> hors-ligne pendant 10 min
                isNetworkError(error) && !offlineVoice() -> {
                    networkFailUntil = now() + 10 * 60_000L
                    txtHeard.text = "Réseau instable : BORA écoute maintenant sans Internet"
                }
                // Le moteur « sur l'appareil » n'a pas le français -> on prend celui de Google (hors ligne).
                // Rien n'est demandé à l'utilisateur.
                recognizerOnDevice && (isLanguageError(error) || isNetworkError(error)) -> {
                    if (++deviceErrors >= 2) onDeviceFailed = true
                    delay = 800L
                }
                // Hors ligne, le français semble manquer : on ne prévient qu'après 3 échecs d'affilée
                // (une erreur isolée arrive parfois au réveil du téléphone).
                isLanguageError(error) || (isNetworkError(error) && offlineVoice()) -> {
                    if (++langErrors >= 3) { showLanguageHint(); delay = 5000L } else delay = 1500L
                }
                error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> { recognizer?.cancel(); delay = 2000L }
            }
            restartSoon(delay)
        }
        override fun onReadyForSpeech(params: Bundle?) {}
        override fun onBeginningOfSpeech() {}
        override fun onRmsChanged(rmsdB: Float) {}
        override fun onBufferReceived(buffer: ByteArray?) {}
        override fun onEndOfSpeech() {}
        override fun onPartialResults(partialResults: Bundle?) {}
        override fun onEvent(eventType: Int, params: Bundle?) {}
    }

    // ---------- Traitement d'une phrase ----------
    /** Question en attente (« Dans quelle pièce ? ») et ses limites de temps. */
    private var pendingAsk: VoiceCommand.Ask? = null
    private var askUntil = 0L
    /** Pendant quelques secondes après un ordre, « et la cuisine aussi » est accepté sans « BORA ». */
    private var followUntil = 0L
    private var lastAction: Action? = null
    private var lastLevel: Int? = null
    /** En mode bouton : relancer l'écoute après la question de BORA. */
    private var relaunchPopup = false

    private fun now() = SystemClock.elapsedRealtime()

    private fun handleResults(results: List<String>, requireWakeWord: Boolean) {
        val first = results.first()
        val woken = results.any { VoiceParser.hasWakeWord(it) }
        val awaiting = now() < awaitingUntil
        val asking = pendingAsk != null && now() < askUntil
        val following = now() < followUntil

        // En mains libres, on ignore les conversations qui ne s'adressent pas à BORA
        if (requireWakeWord && !woken && !awaiting && !asking && !following) {
            txtHeard.text = "« $first » — ignoré : dites « BORA » avant l'ordre"
            return
        }

        // « BORA » tout seul -> BORA répond « Oui ? » et attend l'ordre
        if (results.any { VoiceParser.isOnlyWakeWord(it) }) {
            txtHeard.text = "« $first »"
            awaitingUntil = now() + 8000
            say("Oui ?")
            return
        }

        // Réponse à « Dans quelle pièce ? »
        if (asking) {
            val lamps = results.map { VoiceParser.lampsIn(it) }.firstOrNull { it.isNotEmpty() }
            if (lamps != null) {
                val ask = pendingAsk!!
                pendingAsk = null
                txtHeard.text = "« $first »"
                run(VoiceParser.build(ask.action, lamps, ask.level))
                return
            }
        }

        val match = results.asSequence().map { it to VoiceParser.parse(it) }.firstOrNull { it.second != null }
        val cmd = match?.second

        // Sans « BORA », dans les secondes qui suivent un ordre : seulement « et … aussi »
        val freeSpeech = requireWakeWord && !woken && !awaiting && !asking
        if (freeSpeech && !(cmd is VoiceCommand.Toggle && cmd.followUp)) {
            txtHeard.text = "« $first » — ignoré : dites « BORA » avant l'ordre"
            return
        }

        if (cmd == null) {
            txtHeard.text = "« $first » — je n'ai pas compris"
            say(if (asking) "Je n'ai pas compris la pièce. Dites par exemple : le salon, ou tout."
                else "Désolé, je n'ai pas compris. Dites par exemple : allume le salon.")
            if (asking) { askUntil = now() + 20000; relaunchPopup = !requireWakeWord }
            return
        }
        pendingAsk = null
        awaitingUntil = 0
        txtHeard.text = "« ${match.first} »"
        run(cmd, popupMode = !requireWakeWord)
    }

    /** Exécute une commande comprise et fait répondre BORA. */
    private fun run(cmd: VoiceCommand, popupMode: Boolean = false) {
        when (cmd) {
            is VoiceCommand.Ask -> {
                pendingAsk = cmd
                askUntil = now() + 20000
                relaunchPopup = popupMode
                say(when (cmd.action) {
                    Action.ON -> "Quelle lampe dois-je allumer ?"
                    Action.OFF -> "Quelle lampe dois-je éteindre ?"
                    Action.LOWER -> "Dans quelle pièce dois-je baisser la lumière ?"
                    Action.RAISE -> "Dans quelle pièce dois-je augmenter la lumière ?"
                    Action.SET -> "Pour quelle pièce ?"
                })
            }
            is VoiceCommand.Status -> say(statusText(cmd.lamps))
            is VoiceCommand.Chat -> {
                cmd.then?.let { execute(it); remember(it) }
                say(cmd.reply)
            }
            is VoiceCommand.Toggle -> {
                val resolved = if (cmd.followUp && lastAction != null) {
                    VoiceParser.build(lastAction!!, cmd.lamps, lastLevel)
                } else if (cmd.lamps.all { levels[it] > 0 }) {
                    VoiceCommand.Off(cmd.lamps)
                } else {
                    VoiceCommand.On(cmd.lamps)
                }
                run(resolved, popupMode)
            }
            else -> {
                execute(cmd)
                remember(cmd)
                followUntil = now() + 7000
                say(reply(cmd))
            }
        }
    }

    private fun remember(cmd: VoiceCommand) {
        when (cmd) {
            is VoiceCommand.On -> { lastAction = Action.ON; lastLevel = null }
            is VoiceCommand.Off -> { lastAction = Action.OFF; lastLevel = null }
            is VoiceCommand.SetLevel -> { lastAction = Action.SET; lastLevel = cmd.level }
            is VoiceCommand.Change -> { lastAction = if (cmd.delta < 0) Action.LOWER else Action.RAISE; lastLevel = null }
            else -> {}
        }
    }

    private fun statusText(lamps: List<Int>): String {
        val on = lamps.filter { levels[it] > 0 }
        val txt = when {
            lamps.size == 1 && on.isEmpty() ->
                withArticle[lamps[0]].replaceFirstChar { it.uppercase() } + (if (lamps[0] >= 2) " est éteinte." else " est éteint.")
            lamps.size == 1 ->
                withArticle[lamps[0]].replaceFirstChar { it.uppercase() } +
                    (if (lamps[0] >= 2) " est allumée" else " est allumé") + " à ${levels[lamps[0]]} pour cent."
            on.isEmpty() -> "Toutes les lampes sont éteintes."
            on.size == lamps.size && lamps.size == 4 -> "Toutes les lampes sont allumées."
            else -> "Allumé : " + on.joinToString(", ") { "${withArticle[it]} à ${levels[it]} pour cent" } +
                (if (on.size < lamps.size) ". Le reste est éteint." else ".")
        }
        return txt + if (alarmOn) " Attention, l'alarme sonne." else ""
    }

    private fun say(text: String) {
        if (!ttsReady) { maybeRelaunchPopup(); return }
        speaking = true
        stopListening()   // BORA ne doit pas s'écouter parler
        muteBeeps(false)  // sinon on n'entendrait pas BORA répondre
        tts?.speak(text, TextToSpeech.QUEUE_FLUSH, null, "bora")
    }

    /** Après « Dans quelle pièce ? » (mode bouton), on rouvre le micro automatiquement. */
    private fun maybeRelaunchPopup() {
        if (relaunchPopup && resumed) {
            relaunchPopup = false
            startVoicePopup()
        }
    }

    private fun lampsText(lamps: List<Int>): String = when {
        lamps.size == 4 -> "toutes les lampes"
        lamps.size == 1 -> withArticle[lamps[0]]
        else -> lamps.dropLast(1).joinToString(", ") { withArticle[it] } + " et " + withArticle[lamps.last()]
    }

    private fun reply(cmd: VoiceCommand): String = when (cmd) {
        is VoiceCommand.On -> "J'allume ${lampsText(cmd.lamps)}."
        is VoiceCommand.Off -> "J'éteins ${lampsText(cmd.lamps)}."
        is VoiceCommand.SetLevel -> "${lampsText(cmd.lamps).replaceFirstChar { it.uppercase() }} à ${cmd.level} pour cent."
        is VoiceCommand.Change ->
            (if (cmd.delta < 0) "Je baisse " else "J'augmente ") + "la lumière : ${lampsText(cmd.lamps)}."
        is VoiceCommand.Alarm -> if (cmd.on) "Alarme déclenchée !" else "Alarme arrêtée."
        else -> "D'accord."
    }

    // ---------- Logique des lampes et de l'alarme ----------
    private fun execute(cmd: VoiceCommand) {
        when (cmd) {
            is VoiceCommand.Alarm -> { esp.alarm(cmd.on); setAlarmUi(cmd.on) }
            is VoiceCommand.On -> cmd.lamps.forEach { setLevel(it, lastOnLevel[it]) }
            is VoiceCommand.Off -> cmd.lamps.forEach { setLevel(it, 0) }
            is VoiceCommand.SetLevel -> cmd.lamps.forEach { setLevel(it, cmd.level) }
            is VoiceCommand.Change -> cmd.lamps.forEach { i ->
                // en baissant, on ne descend pas sous 10 % (pour éteindre, dire « éteins »)
                val min = if (cmd.delta < 0 && levels[i] > 0) 10 else 0
                setLevel(i, (levels[i] + cmd.delta).coerceIn(min, 100))
            }
            else -> {}
        }
    }

    /** Toucher une pièce sur le plan : allume si elle est éteinte, éteint si elle est allumée. */
    private fun toggleLamp(i: Int) = setLevel(i, if (levels[i] > 0) 0 else lastOnLevel[i])

    private fun setLevel(i: Int, level: Int) {
        val l = level.coerceIn(0, 100)
        esp.setLevel(i + 1, l)
        levels[i] = l
        if (l > 0) lastOnLevel[i] = l
        refresh(i)
    }

    private fun setAlarmUi(on: Boolean) {
        alarmOn = on
        if (::plan.isInitialized) plan.showAlarm(on)
        btnAlarm.text = if (on) "🔕 Arrêter l'alarme" else "🔔 Faire sonner l'alarme"
    }

    /** Réponses de l'ESP32 : "L1:75" (lampe 1 à 75 %) et "A:1" (alarme en marche). */
    private fun onEspLine(line: String) {
        Regex("^A:([01])$").find(line)?.let { setAlarmUi(it.groupValues[1] == "1"); return }
        val m = Regex("^L([1-4]):(\\d{1,3})$").find(line) ?: return
        val i = m.groupValues[1].toInt() - 1
        val l = m.groupValues[2].toInt().coerceIn(0, 100)
        levels[i] = l
        if (l > 0) lastOnLevel[i] = l
        refresh(i)
    }

    private fun refresh(i: Int) {
        if (::plan.isInitialized) plan.showLevel(i, levels[i])
        val r = rows.getOrNull(i) ?: return
        r.seek.progress = levels[i]
        r.percent.text = "${levels[i]} %"
        val l = levels[i]
        // Le bouton qui correspond à l'état actuel est mis en valeur
        val isOn = l > 0
        styleButton(r.on, active = isOn, activeColor = Color.parseColor("#FFB300"), activeText = Color.parseColor("#2B1A00"))
        styleButton(r.off, active = !isOn, activeColor = Color.parseColor("#546E7A"), activeText = Color.WHITE)
        r.indicator.setBackgroundColor(
            if (l == 0) Color.parseColor("#9E9E9E")
            else Color.rgb(255, 160 + l * 95 / 200, (l * 1.2).toInt().coerceAtMost(120))
        )
    }

    private fun styleButton(b: Button, active: Boolean, activeColor: Int, activeText: Int) {
        b.backgroundTintList = android.content.res.ColorStateList.valueOf(
            if (active) activeColor else Color.argb(40, 255, 255, 255))
        b.setTextColor(if (active) activeText else Color.argb(170, 220, 230, 240))
    }

    private fun toast(s: String) = Toast.makeText(this, s, Toast.LENGTH_SHORT).show()

    override fun onDestroy() {
        muteBeeps(false)
        recognizer?.destroy()
        tts?.shutdown()
        esp.close()
        super.onDestroy()
    }
}
