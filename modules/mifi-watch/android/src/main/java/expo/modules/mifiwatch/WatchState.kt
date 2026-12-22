package expo.modules.mifiwatch

import android.content.Context
import android.content.SharedPreferences
import androidx.core.content.edit
import kotlin.math.abs

internal data class SmsCounts(val unread: Int, val inbox: Int)

internal enum class Run { FULL, BATTERY }

private const val FULL_MS = 60 * 60_000L
private const val BATTERY_MS = 15 * 60_000L
private const val RETRY_MS = 5 * 60_000L

/** Saved on disk: each check may run in a new process. */
internal class WatchState(context: Context) {
  private val prefs = context.getSharedPreferences("mifi-watch", Context.MODE_PRIVATE)

  /** Null while the watch is off. */
  val baseUrl: String?
    get() = prefs.getString("baseUrl", null)

  val minutes: Int
    get() = prefs.getInt("minutes", 1)

  fun start(baseUrl: String, minutes: Int) = prefs.edit {
    putString("baseUrl", baseUrl)
    putInt("minutes", minutes)
  }

  fun stop() = prefs.edit { remove("baseUrl") }

  /** Whether the battery could run low before the next full run. */
  var watchBattery: Boolean
    get() = prefs.getBoolean("watchBattery", true)
    set(value) = prefs.edit { putBoolean("watchBattery", value) }

  /** False once checks stop reaching the MiFi, so the slower task takes over. */
  fun isActive(): Boolean = !elapsed("checkedAt", BATTERY_MS)

  fun markChecked() = prefs.edit { putLong("checkedAt", System.currentTimeMillis()) }

  fun markLaunched(counts: SmsCounts) = prefs.edit {
    putLong("launchedAt", System.currentTimeMillis())
    putCounts("launched", counts)
  }

  fun confirm(counts: SmsCounts) = prefs.edit {
    putLong("confirmedAt", System.currentTimeMillis())
    putCounts("handled", counts)
  }

  /** What to start the app for, if anything. An unconfirmed full run is repeated. */
  fun nextRun(counts: SmsCounts): Run? {
    val handled = readCounts("handled")
    val arrived = counts.unread > handled.unread || counts.inbox > handled.inbox
    if (!arrived && counts != handled) prefs.edit { putCounts("handled", counts) }

    val full = arrived || elapsed("confirmedAt", FULL_MS)
    val due = if (arrived && counts != readCounts("launched")) {
      true
    } else {
      elapsed("launchedAt", if (arrived) RETRY_MS else BATTERY_MS)
    }
    return when {
      !due -> null
      full -> Run.FULL
      watchBattery -> Run.BATTERY
      else -> null
    }
  }

  // abs: the wall clock can be set back.
  private fun elapsed(key: String, ms: Long): Boolean =
    abs(System.currentTimeMillis() - prefs.getLong(key, 0)) >= ms

  private fun readCounts(key: String) =
    SmsCounts(prefs.getInt("$key.unread", -1), prefs.getInt("$key.inbox", -1))

  private fun SharedPreferences.Editor.putCounts(key: String, counts: SmsCounts) {
    putInt("$key.unread", counts.unread)
    putInt("$key.inbox", counts.inbox)
  }
}
