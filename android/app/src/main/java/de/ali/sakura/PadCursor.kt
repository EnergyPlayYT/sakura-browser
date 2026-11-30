package de.ali.sakura

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.os.SystemClock
import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.webkit.WebView
import android.widget.FrameLayout
import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow

/**
 * Mit Controller oder TV-Fernbedienung surfen (wie am PC): Zeiger über der Seite.
 * Linker Stick / Steuerkreuz / Pfeiltasten: Zeiger · A / OK: tippen · rechter Stick: scrollen.
 * Die übrigen Knöpfe (Tabs, Menü, Zurück) erledigt die Activity über [onAction].
 */
class PadCursor(ctx: Context, private val host: FrameLayout, private val web: () -> WebView?, private val onAction: (String) -> Boolean) {
    private val dp = ctx.resources.displayMetrics.density
    private var x = -1f
    private var y = -1f
    private var lx = 0f; private var ly = 0f; private var rx = 0f; private var ry = 0f
    private var lastInput = 0L
    var active = false; private set

    private val dot = object : View(ctx) {
        private val fill = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0x59F2B3C5 }
        private val ring = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xFFF2B3C5.toInt(); style = Paint.Style.STROKE; strokeWidth = 2.5f * dp }
        private val shadow = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0x991C1A33.toInt(); style = Paint.Style.STROKE; strokeWidth = 5f * dp }
        var down = false
        override fun onDraw(c: Canvas) {
            if (!active) return
            val r = (if (down) 8f else 11f) * dp
            c.drawCircle(x, y, r + 2 * dp, shadow); c.drawCircle(x, y, r, fill); c.drawCircle(x, y, r, ring)
        }
    }.apply { isClickable = false; isFocusable = false; importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO }

    init { host.addView(dot, FrameLayout.LayoutParams(-1, -1)) }
    /** Nach einem Tab-Wechsel (die Seite wird neu eingesetzt) wieder obenauf legen */
    fun reattach() { if (dot.parent == null) host.addView(dot, FrameLayout.LayoutParams(-1, -1)) else dot.bringToFront() }

    private fun show() {
        if (x < 0) { x = host.width / 2f; y = host.height / 2f }
        active = true; lastInput = SystemClock.uptimeMillis()
        dot.bringToFront(); dot.invalidate()
        host.removeCallbacks(hide); host.postDelayed(hide, 8000)
    }
    private val hide = Runnable { if (SystemClock.uptimeMillis() - lastInput >= 7900) { active = false; dot.invalidate() } }

    private fun move(dx: Float, dy: Float) {
        show()
        val nx = x + dx; val ny = y + dy
        // Am Rand weiter schieben = Seite scrollen
        val w = web()
        if (ny < 0 && dy < 0) w?.scrollBy(0, dy.toInt()) else if (ny > host.height - 1 && dy > 0) w?.scrollBy(0, dy.toInt())
        if (nx < 0 && dx < 0) w?.scrollBy(dx.toInt(), 0) else if (nx > host.width - 1 && dx > 0) w?.scrollBy(dx.toInt(), 0)
        x = min(max(nx, 0f), host.width - 1f); y = min(max(ny, 0f), host.height - 1f)
        dot.invalidate()
    }

    /** Oben am Rand und die Seite ganz oben? Dann darf die Adressleiste den Fokus bekommen */
    fun atTop(): Boolean = y <= 2 && (web()?.scrollY ?: 0) <= 0

    fun click() {
        val w = web() ?: return
        show()
        dot.down = true; dot.invalidate(); host.postDelayed({ dot.down = false; dot.invalidate() }, 140)
        val t = SystemClock.uptimeMillis()
        val props = arrayOf(MotionEvent.PointerProperties().apply { id = 0; toolType = MotionEvent.TOOL_TYPE_FINGER })
        val coords = arrayOf(MotionEvent.PointerCoords().apply { this.x = this@PadCursor.x; this.y = this@PadCursor.y; pressure = 1f; size = 1f })
        val down = MotionEvent.obtain(t, t, MotionEvent.ACTION_DOWN, 1, props, coords, 0, 0, 1f, 1f, 0, 0, InputDevice.SOURCE_TOUCHSCREEN, 0)
        val up = MotionEvent.obtain(t, t + 60, MotionEvent.ACTION_UP, 1, props, coords, 0, 0, 1f, 1f, 0, 0, InputDevice.SOURCE_TOUCHSCREEN, 0)
        w.requestFocus()
        w.dispatchTouchEvent(down); down.recycle()
        host.postDelayed({ w.dispatchTouchEvent(up); up.recycle() }, 60)
    }

    // ---------- Sticks: fortlaufend bewegen, solange ausgelenkt
    private val tick = object : Runnable {
        override fun run() {
            if (lx == 0f && ly == 0f && rx == 0f && ry == 0f) return
            if (lx != 0f || ly != 0f) {
                val m = max(abs(lx), abs(ly)); val len = hypot(lx, ly).takeIf { it > 0 } ?: 1f
                val speed = (14f * m.pow(1.6f) + 2f) * dp
                move(lx / len * speed, ly / len * speed)
            }
            if (rx != 0f || ry != 0f) web()?.scrollBy((rx * 30 * dp).toInt(), (ry * 40 * dp).toInt())
            host.postOnAnimation(this)
        }
    }
    private fun axis(v: Float) = if (abs(v) < 0.18f) 0f else (v - Math.signum(v) * 0.18f) / 0.82f

    /** Joystick-Bewegung – true, wenn verarbeitet */
    fun onMotion(e: MotionEvent): Boolean {
        if (e.source and InputDevice.SOURCE_JOYSTICK != InputDevice.SOURCE_JOYSTICK || e.action != MotionEvent.ACTION_MOVE) return false
        val before = lx != 0f || ly != 0f || rx != 0f || ry != 0f
        lx = axis(e.getAxisValue(MotionEvent.AXIS_X)) + e.getAxisValue(MotionEvent.AXIS_HAT_X) * 0.6f
        ly = axis(e.getAxisValue(MotionEvent.AXIS_Y)) + e.getAxisValue(MotionEvent.AXIS_HAT_Y) * 0.6f
        rx = axis(e.getAxisValue(MotionEvent.AXIS_Z)); ry = axis(e.getAxisValue(MotionEvent.AXIS_RZ))
        if (!before) host.postOnAnimation(tick)
        return true
    }

    /** Tasten von Controller und Fernbedienung – true, wenn verarbeitet */
    fun onKey(e: KeyEvent): Boolean {
        val step = (14f + min(e.repeatCount, 20) * 4f) * dp // gedrückt halten = schneller
        val down = e.action == KeyEvent.ACTION_DOWN
        when (e.keyCode) {
            KeyEvent.KEYCODE_DPAD_LEFT -> { if (down) move(-step, 0f); return true }
            KeyEvent.KEYCODE_DPAD_RIGHT -> { if (down) move(step, 0f); return true }
            KeyEvent.KEYCODE_DPAD_DOWN -> { if (down) move(0f, step); return true }
            KeyEvent.KEYCODE_DPAD_UP -> { if (down) { if (atTop() && active && onAction("top")) { active = false; dot.invalidate() } else move(0f, -step) }; return true }
            KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_BUTTON_A, KeyEvent.KEYCODE_NUMPAD_ENTER -> { if (!down && e.repeatCount == 0) { if (active) click() else show() }; return true }
            KeyEvent.KEYCODE_BUTTON_B -> { if (!down) onAction("back"); return true }
            KeyEvent.KEYCODE_BUTTON_X -> { if (!down) onAction("reload"); return true }
            KeyEvent.KEYCODE_BUTTON_Y -> { if (!down) onAction("address"); return true }
            KeyEvent.KEYCODE_BUTTON_L1 -> { if (!down) onAction("prevTab"); return true }
            KeyEvent.KEYCODE_BUTTON_R1 -> { if (!down) onAction("nextTab"); return true }
            KeyEvent.KEYCODE_BUTTON_L2 -> { if (!down) onAction("zoomOut"); return true }
            KeyEvent.KEYCODE_BUTTON_R2 -> { if (!down) onAction("zoomIn"); return true }
            KeyEvent.KEYCODE_BUTTON_START, KeyEvent.KEYCODE_MENU -> { if (!down) onAction("menu"); return true }
            KeyEvent.KEYCODE_BUTTON_SELECT -> { if (!down) onAction("tabs"); return true }
        }
        return false
    }
}
