package com.maison.lampes

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RadialGradient
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import android.os.SystemClock
import android.util.AttributeSet
import android.view.MotionEvent
import android.view.View

/**
 * Plan de la maison vu de haut : les pièces dont la lampe est allumée s'éclairent
 * (lumière chaude, plus ou moins forte selon le %), les autres restent dans la nuit.
 * Toucher une pièce allume / éteint sa lampe.
 */
class PlanView @JvmOverloads constructor(ctx: Context, attrs: AttributeSet? = null) : View(ctx, attrs) {

    /** Appelé quand on touche une pièce (0 = Salon, 1 = Balcon, 2 = Cuisine, 3 = Chambre). */
    var onRoomTap: ((Int) -> Unit)? = null

    private val levels = IntArray(4)
    private var alarm = false

    private val plan: Bitmap = BitmapFactory.decodeResource(resources, R.drawable.plan_maison)

    // Position des pièces sur l'image (fractions de la largeur / hauteur), même ordre que les lampes
    private val rooms = arrayOf(
        RectF(0.044f, 0.148f, 0.511f, 0.614f),   // Salon
        RectF(0.028f, 0.010f, 0.961f, 0.113f),   // Balcon
        RectF(0.531f, 0.184f, 0.950f, 0.614f),   // Cuisine
        RectF(0.531f, 0.640f, 0.950f, 0.952f),   // Chambre
    )

    // Où placer l'étiquette de chaque pièce (sans cacher les noms écrits sur le plan)
    private val labelAt = arrayOf(
        floatArrayOf(0.28f, 0.215f),   // Salon
        floatArrayOf(0.84f, 0.062f),   // Balcon
        floatArrayOf(0.69f, 0.255f),   // Cuisine
        floatArrayOf(0.74f, 0.915f),   // Chambre
    )

    private val dst = RectF()
    private val src = Rect(0, 0, plan.width, plan.height)
    private val bmpPaint = Paint(Paint.FILTER_BITMAP_FLAG)
    private val night = Paint().apply { color = Color.argb(150, 5, 12, 25) }
    private val glow = Paint(Paint.ANTI_ALIAS_FLAG)
    private val pill = Paint(Paint.ANTI_ALIAS_FLAG)
    private val text = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.WHITE
        textAlign = Paint.Align.CENTER
        typeface = Typeface.DEFAULT_BOLD
    }
    private val alarmPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
    private val tmp = RectF()

    fun showLevel(i: Int, level: Int) {
        if (i in 0..3 && levels[i] != level) { levels[i] = level; invalidate() }
    }

    fun showAlarm(on: Boolean) {
        if (alarm != on) { alarm = on; invalidate() }
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val w = MeasureSpec.getSize(widthMeasureSpec)
        setMeasuredDimension(w, w * plan.height / plan.width)
    }

    private fun room(i: Int, out: RectF) = out.set(
        dst.left + rooms[i].left * dst.width(), dst.top + rooms[i].top * dst.height(),
        dst.left + rooms[i].right * dst.width(), dst.top + rooms[i].bottom * dst.height(),
    )

    override fun onDraw(canvas: Canvas) {
        dst.set(0f, 0f, width.toFloat(), height.toFloat())
        val density = resources.displayMetrics.density

        // 1. Le plan, plongé dans la nuit
        canvas.drawBitmap(plan, src, dst, bmpPaint)
        canvas.drawRect(dst, night)

        for (i in 0..3) {
            room(i, tmp)
            val l = levels[i]
            if (l > 0) {
                // 2. Pièce allumée : on redessine le plan en clair dans la pièce…
                canvas.save()
                canvas.clipRect(tmp)
                bmpPaint.alpha = (110 + 145 * l / 100)
                canvas.drawBitmap(plan, src, dst, bmpPaint)
                bmpPaint.alpha = 255
                // … et on ajoute une lumière chaude qui part du centre
                val r = maxOf(tmp.width(), tmp.height()) * 0.75f
                glow.shader = RadialGradient(
                    tmp.centerX(), tmp.centerY(), r,
                    Color.argb(40 + 90 * l / 100, 255, 210, 120), Color.argb(0, 255, 210, 120),
                    Shader.TileMode.CLAMP,
                )
                canvas.drawRect(tmp, glow)
                canvas.restore()
            }

            // 3. Étiquette « 💡 75 % » / « éteint »
            val label = if (l > 0) "💡 $l %" else "éteint"
            text.textSize = 13f * density
            val tw = text.measureText(label) + 16f * density
            val th = 24f * density
            val cx = dst.left + labelAt[i][0] * dst.width()
            val cy = dst.top + labelAt[i][1] * dst.height()
            pill.color = if (l > 0) Color.argb(220, 255, 179, 0) else Color.argb(190, 30, 40, 55)
            canvas.drawRoundRect(cx - tw / 2, cy - th / 2, cx + tw / 2, cy + th / 2, th / 2, th / 2, pill)
            text.color = if (l > 0) Color.rgb(40, 25, 0) else Color.rgb(200, 210, 225)
            canvas.drawText(label, cx, cy - (text.descent() + text.ascent()) / 2, text)
        }

        // 4. Alarme : cadre rouge qui clignote
        if (alarm) {
            val on = (SystemClock.uptimeMillis() / 400) % 2 == 0L
            alarmPaint.strokeWidth = 6f * density
            alarmPaint.color = if (on) Color.rgb(229, 57, 53) else Color.argb(90, 229, 57, 53)
            val h = alarmPaint.strokeWidth / 2
            canvas.drawRect(h, h, width - h, height - h, alarmPaint)
            postInvalidateDelayed(400)
        }
    }

    override fun onTouchEvent(e: MotionEvent): Boolean {
        when (e.action) {
            MotionEvent.ACTION_DOWN -> return true
            MotionEvent.ACTION_UP -> {
                for (i in 0..3) {
                    room(i, tmp)
                    if (tmp.contains(e.x, e.y)) {
                        performClick()
                        onRoomTap?.invoke(i)
                        return true
                    }
                }
            }
        }
        return super.onTouchEvent(e)
    }

    override fun performClick(): Boolean = super.performClick()
}
