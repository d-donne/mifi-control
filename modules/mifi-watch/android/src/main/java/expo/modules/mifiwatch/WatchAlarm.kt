package expo.modules.mifiwatch

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.PowerManager
import android.os.SystemClock

private const val MINUTE_MS = 60_000L
/** Must match `FASTEST_CHECK` in src/notifications/prefs.ts. */
private const val FASTEST = 0
private const val FASTEST_MS = 10_000L
private const val SCREEN_OFF_MIN = 3
private const val AWAY_MIN = 5

internal object WatchAlarm {
  fun schedule(context: Context, minutes: Int) {
    val screenOn = context.getSystemService(PowerManager::class.java).isInteractive
    val delay = when {
      !screenOn -> maxOf(minutes, SCREEN_OFF_MIN) * MINUTE_MS
      minutes == FASTEST -> FASTEST_MS
      else -> minutes * MINUTE_MS
    }
    val alarms = context.getSystemService(AlarmManager::class.java)
    val at = SystemClock.elapsedRealtime() + delay
    val type = AlarmManager.ELAPSED_REALTIME_WAKEUP
    // Android's Doze quota for these alarms doesn't apply to apps exempt from battery optimisation.
    if (delay == FASTEST_MS && canBeExact(alarms)) {
      alarms.setExactAndAllowWhileIdle(type, at, operation(context))
    } else {
      alarms.setAndAllowWhileIdle(type, at, operation(context))
    }
  }

  /** The battery exemption allows it, so there's no permission to ask for. */
  private fun canBeExact(alarms: AlarmManager): Boolean =
    Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms.canScheduleExactAlarms()

  /** Off the MiFi's Wi-Fi. Not a wakeup alarm: it waits until the phone is awake anyway. */
  fun scheduleAway(context: Context) {
    context.getSystemService(AlarmManager::class.java).set(
      AlarmManager.ELAPSED_REALTIME,
      SystemClock.elapsedRealtime() + AWAY_MIN * MINUTE_MS,
      operation(context)
    )
  }

  fun cancel(context: Context) {
    context.getSystemService(AlarmManager::class.java).cancel(operation(context))
  }

  private fun operation(context: Context): PendingIntent = PendingIntent.getBroadcast(
    context,
    0,
    Intent(context, WatchReceiver::class.java),
    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
  )
}

internal fun isUnrestricted(context: Context): Boolean =
  context.getSystemService(PowerManager::class.java)
    .isIgnoringBatteryOptimizations(context.packageName)
